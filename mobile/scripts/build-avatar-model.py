import argparse
import copy
import io
import json
import pathlib
import struct
import sys

from PIL import Image


JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942
DEFAULT_SOURCE = pathlib.Path(__file__).resolve().parents[1] / (
    "Meshy_AI_RiggedGameCharacter_20261203_animated_mixamo"
)
DEFAULT_OUTPUT = pathlib.Path(__file__).resolve().parents[1] / "assets" / "avatars" / "companion.glb"
# Raw `.bin` PNG sidecars: Android release builds would turn `.jpg`/`.png` assets into
# drawables that expo-asset cannot read back as files (see src/avatar-textures.ts).
TEXTURE_FILES = (
    "companion-normal-png.bin",
    "companion-albedo-png.bin",
    "companion-metallic-roughness-png.bin",
)


def read_glb(path):
    with path.open("rb") as source:
        header = source.read(12)
        if len(header) != 12:
            raise ValueError(f"{path.name} is not a valid GLB file.")
        magic, version, total_length = struct.unpack("<4sII", header)
        if magic != b"glTF" or version != 2 or total_length != path.stat().st_size:
            raise ValueError(f"{path.name} has an unsupported or invalid GLB header.")

        document = None
        binary = None
        while chunk_header := source.read(8):
            if len(chunk_header) != 8:
                raise ValueError(f"{path.name} has a truncated GLB chunk.")
            chunk_length, chunk_type = struct.unpack("<II", chunk_header)
            chunk = source.read(chunk_length)
            if len(chunk) != chunk_length:
                raise ValueError(f"{path.name} has a truncated GLB chunk.")
            if chunk_type == JSON_CHUNK:
                document = json.loads(chunk.decode("utf-8").rstrip(" \t\r\n\0"))
            elif chunk_type == BIN_CHUNK:
                binary = chunk

    if document is None or binary is None or len(document.get("buffers", [])) != 1:
        raise ValueError(f"{path.name} must contain one JSON and one binary GLB chunk.")
    if document["buffers"][0]["byteLength"] > len(binary):
        raise ValueError(f"{path.name} has an incomplete binary buffer.")
    return document, binary


def view_bytes(document, binary, view_index):
    view = document["bufferViews"][view_index]
    if view.get("buffer", 0) != 0:
        raise ValueError("External GLB buffers are not supported.")
    offset = view.get("byteOffset", 0)
    return binary[offset : offset + view["byteLength"]]


def encode_texture(raw, index):
    with Image.open(io.BytesIO(raw)) as image:
        image = image.convert("RGB")
        # Albedo keeps 2048 px for the face; normal and metal/roughness maps use 1024 px.
        # PNG decodes about twice as fast as JPEG in Hermes, which has no JIT.
        limit = 2048 if index == 1 else 1024
        image.thumbnail((limit, limit), Image.Resampling.LANCZOS)
        target = io.BytesIO()
        image.save(target, format="PNG", optimize=True, compress_level=9)
        return target.getvalue(), "image/png"


def append_view(document, binary, view_index, output_binary, output_views, replacement=None):
    view = copy.deepcopy(document["bufferViews"][view_index])
    raw = replacement if replacement is not None else view_bytes(document, binary, view_index)
    while len(output_binary) % 4:
        output_binary.append(0)
    view.pop("buffer", None)
    view["buffer"] = 0
    view["byteOffset"] = len(output_binary)
    view["byteLength"] = len(raw)
    output_binary.extend(raw)
    new_index = len(output_views)
    output_views.append(view)
    return new_index


def remap_accessor_views(accessor, view_map):
    if "bufferView" in accessor:
        accessor["bufferView"] = view_map[accessor["bufferView"]]
    sparse = accessor.get("sparse")
    if sparse:
        sparse["indices"]["bufferView"] = view_map[sparse["indices"]["bufferView"]]
        sparse["values"]["bufferView"] = view_map[sparse["values"]["bufferView"]]
    return accessor


def animation_accessor_ids(animation):
    ids = set()
    for sampler in animation["samplers"]:
        ids.add(sampler["input"])
        ids.add(sampler["output"])
    return ids


def referenced_views(accessor):
    result = set()
    if "bufferView" in accessor:
        result.add(accessor["bufferView"])
    sparse = accessor.get("sparse")
    if sparse:
        result.add(sparse["indices"]["bufferView"])
        result.add(sparse["values"]["bufferView"])
    return result


def build_model(source_dir, output_path):
    files = sorted(source_dir.glob("*.glb"))
    if not files:
        raise ValueError(f"No GLB files found in {source_dir}.")

    loaded = [(path, *read_glb(path)) for path in files]
    base_index = next(
        (index for index, (path, _, _) in enumerate(loaded) if "Idle_9" in path.stem),
        None,
    )
    if base_index is None:
        raise ValueError("The source folder must include the Idle_9 base character GLB.")

    base_path, base_document, base_binary = loaded[base_index]
    shared_sections = ("nodes", "meshes", "skins", "materials", "textures", "images", "samplers")
    for path, document, _ in loaded:
        for section in shared_sections:
            if document.get(section) != base_document.get(section):
                raise ValueError(f"{path.name} does not share the base character's {section}.")
        if len(document.get("animations", [])) != 1:
            raise ValueError(f"{path.name} must contain exactly one animation clip.")

    model = copy.deepcopy(base_document)
    output_binary = bytearray()
    output_views = []
    image_views = {image["bufferView"] for image in model.get("images", [])}
    optimized_images = {}
    for image_index, image in enumerate(model.get("images", [])):
        texture_bytes, _ = encode_texture(
            view_bytes(model, base_binary, image["bufferView"]),
            image_index,
        )
        texture_path = output_path.parent / TEXTURE_FILES[image_index]
        texture_path.write_bytes(texture_bytes)
        optimized_images[image["bufferView"]] = texture_path
        image.pop("bufferView")
        image.pop("mimeType", None)
        image["uri"] = texture_path.name

    base_view_map = {}
    for index in range(len(model["bufferViews"])):
        if index in image_views:
            continue
        base_view_map[index] = append_view(
            model,
            base_binary,
            index,
            output_binary,
            output_views,
        )
    model["bufferViews"] = output_views
    model["accessors"] = [
        remap_accessor_views(accessor, base_view_map)
        for accessor in model["accessors"]
    ]

    animations = [copy.deepcopy(model["animations"][0])]
    names = {animations[0]["name"]}
    for path, document, binary in loaded:
        if path == base_path:
            continue
        animation = copy.deepcopy(document["animations"][0])
        if animation["name"] in names:
            raise ValueError(f"Duplicate animation name: {animation['name']}.")

        accessor_map = {}
        view_map = {}
        for accessor_index in sorted(animation_accessor_ids(animation)):
            accessor = copy.deepcopy(document["accessors"][accessor_index])
            for old_view in sorted(referenced_views(accessor)):
                if old_view not in view_map:
                    view_map[old_view] = append_view(
                        document,
                        binary,
                        old_view,
                        output_binary,
                        model["bufferViews"],
                    )
            accessor = remap_accessor_views(accessor, view_map)
            accessor_map[accessor_index] = len(model["accessors"])
            model["accessors"].append(accessor)

        for sampler in animation["samplers"]:
            sampler["input"] = accessor_map[sampler["input"]]
            sampler["output"] = accessor_map[sampler["output"]]
        animations.append(animation)
        names.add(animation["name"])

    model["animations"] = animations
    model["buffers"][0]["byteLength"] = len(output_binary)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    json_chunk = json.dumps(model, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    json_chunk += b" " * ((-len(json_chunk)) % 4)
    binary_chunk = bytes(output_binary)
    binary_chunk += b"\0" * ((-len(binary_chunk)) % 4)
    total_length = 12 + 8 + len(json_chunk) + 8 + len(binary_chunk)
    with output_path.open("wb") as target:
        target.write(struct.pack("<4sII", b"glTF", 2, total_length))
        target.write(struct.pack("<II", len(json_chunk), JSON_CHUNK))
        target.write(json_chunk)
        target.write(struct.pack("<II", len(binary_chunk), BIN_CHUNK))
        target.write(binary_chunk)

    print(f"Built {output_path} ({output_path.stat().st_size / 1048576:.1f} MiB)")
    print("Clips: " + ", ".join(animation["name"] for animation in animations))
    print(f"Textures: {len(optimized_images)} optimized external PNG/JPEG images")


def main():
    parser = argparse.ArgumentParser(
        description="Merge clips from identical-rig GLBs and downscale embedded textures."
    )
    parser.add_argument("--input-dir", type=pathlib.Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=pathlib.Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    try:
        build_model(args.input_dir, args.output)
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as error:
        print(f"Could not build avatar GLB: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
