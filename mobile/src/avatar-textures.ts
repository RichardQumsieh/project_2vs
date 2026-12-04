import { decode as decodeJpeg } from "jpeg-js";
import { decode as decodePng } from "fast-png";

export type AvatarTextureName =
  | "companion-albedo.jpg"
  | "companion-normal.png"
  | "companion-metallic-roughness.png";

export type DecodedImage = {
  width: number;
  height: number;
  rgba: Uint8Array;
  colorSpace: "srgb" | "linear";
};

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const GLTF_MAGIC = 0x46546c67;

export function textureColorSpace(name: string): "srgb" | "linear" {
  return name.endsWith("albedo.jpg") || name.endsWith("albedo.png") ? "srgb" : "linear";
}

export function decodeAvatarImage(name: string, bytes: Uint8Array): DecodedImage {
  const colorSpace = textureColorSpace(name);
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) {
    const image = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 });
    return { width: image.width, height: image.height, rgba: image.data, colorSpace };
  }
  const image = decodePng(bytes);
  return {
    width: image.width,
    height: image.height,
    rgba: expandToRgba(image.data, image.width, image.height, image.channels),
    colorSpace,
  };
}

export function expandToRgba(data: ArrayLike<number>, width: number, height: number, channels: number): Uint8Array {
  const count = width * height;
  if (channels === 4 && data.length === count * 4) return Uint8Array.from(data);
  const rgba = new Uint8Array(count * 4);
  for (let index = 0; index < count; index += 1) {
    const source = index * channels;
    const target = index * 4;
    rgba[target] = channels > 0 ? data[source] ?? 0 : 0;
    rgba[target + 1] = channels > 1 ? data[source + 1] ?? rgba[target] : rgba[target];
    rgba[target + 2] = channels > 2 ? data[source + 2] ?? rgba[target] : rgba[target];
    rgba[target + 3] = channels > 3 ? data[source + 3] ?? 255 : 255;
  }
  return rgba;
}

/** Colour classes in the companion atlas. A flat sand frame has none of the denim or skin spread. */
export function atlasColorClasses(image: DecodedImage): { denim: number; skin: number; white: number; samples: number } {
  const { rgba, width, height } = image;
  let denim = 0;
  let skin = 0;
  let white = 0;
  let samples = 0;
  const stride = Math.max(1, Math.floor((width * height) / 8000));
  for (let pixel = 0; pixel < width * height; pixel += stride) {
    const offset = pixel * 4;
    const red = rgba[offset] ?? 0;
    const green = rgba[offset + 1] ?? 0;
    const blue = rgba[offset + 2] ?? 0;
    samples += 1;
    if (blue > red + 12 && blue > 40 && red < 90) denim += 1;
    if (red > 150 && green > 100 && green < 200 && blue > 70 && blue < 170 && red > blue + 25) skin += 1;
    if (red > 220 && green > 220 && blue > 220) white += 1;
  }
  return { denim, skin, white, samples };
}

type GlbJson = {
  materials?: Array<{
    normalTexture?: unknown;
    pbrMetallicRoughness?: {
      baseColorFactor?: unknown;
      baseColorTexture?: unknown;
      metallicRoughnessTexture?: unknown;
    };
  }>;
  images?: unknown;
  textures?: unknown;
  samplers?: unknown;
  meshes?: unknown;
};

/**
 * The shipped GLB points materials at external image URIs. React Native cannot
 * decode those during GLTF parse, so this returns a GLB whose materials keep
 * their PBR definition but no image references. The caller assigns decoded maps.
 */
export function detachGlbImageReferences(glb: Uint8Array): Uint8Array {
  const { json, binary } = readGlb(glb);
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const material of json.materials ?? []) {
    delete material.normalTexture;
    const pbr = material.pbrMetallicRoughness;
    if (pbr) {
      delete pbr.baseColorTexture;
      delete pbr.metallicRoughnessTexture;
    }
  }
  return writeGlb(json, binary);
}

export function readGlbJson(glb: Uint8Array): GlbJson {
  return readGlb(glb).json;
}

function readGlb(glb: Uint8Array): { json: GlbJson; binary: Uint8Array } {
  if (glb.byteLength < 20) throw new Error("The avatar GLB is truncated.");
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (view.getUint32(0, true) !== GLTF_MAGIC || view.getUint32(4, true) !== 2) {
    throw new Error("The avatar file is not a glTF 2 GLB.");
  }
  let offset = 12;
  let json: GlbJson | null = null;
  let binary: Uint8Array | null = null;
  while (offset + 8 <= glb.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const chunk = glb.subarray(start, start + length);
    if (chunk.byteLength !== length) throw new Error("The avatar GLB chunk is truncated.");
    if (type === JSON_CHUNK) {
      const text = new TextDecoder().decode(chunk).replace(/\0+$/u, "").trim();
      json = JSON.parse(text) as GlbJson;
    } else if (type === BIN_CHUNK) {
      binary = chunk;
    }
    offset = start + length;
  }
  if (!json || !binary) throw new Error("The avatar GLB is missing its JSON or binary chunk.");
  return { json, binary };
}

function writeGlb(json: GlbJson, binary: Uint8Array): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (binary.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + binary.length + binPad;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLTF_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  let cursor = 12;
  view.setUint32(cursor, jsonBytes.length + jsonPad, true);
  view.setUint32(cursor + 4, JSON_CHUNK, true);
  out.set(jsonBytes, cursor + 8);
  out.fill(0x20, cursor + 8 + jsonBytes.length, cursor + 8 + jsonBytes.length + jsonPad);
  cursor += 8 + jsonBytes.length + jsonPad;
  view.setUint32(cursor, binary.length + binPad, true);
  view.setUint32(cursor + 4, BIN_CHUNK, true);
  out.set(binary, cursor + 8);
  return out;
}
