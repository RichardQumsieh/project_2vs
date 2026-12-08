/**
 * The texture bug: the companion atlas was painted over Cream Knit's UVs.
 * These checks bind the shipped GLB exactly as the stage does.
 */
import { existsSync, readFileSync } from "node:fs";
import { DataTexture, Mesh, MeshStandardMaterial, type Group } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { applySkin, makeSkinTexture, skinImagesFor } from "./avatar-skin";
import { decodeAvatarImage, prepareAvatarGlb } from "./avatar-textures";

const root = new URL("../assets/avatars/", import.meta.url);
const manifest = readFileSync(new URL("./avatar-skins.generated.ts", import.meta.url), "utf8");
const sidecars = new Map([...manifest.matchAll(/"([^"]+)": \{ module: require\("\.\.\/assets\/avatars\/([^"]+)"\)/g)].map((m) => [m[1]!, m[2]!]));

async function load() {
  const { glb, plan } = prepareAvatarGlb(new Uint8Array(readFileSync(new URL("cream-knit.glb", root))));
  const gltf = await new Promise<{ scene: Group }>((resolve, reject) => {
    new GLTFLoader().parse(glb.buffer as ArrayBuffer, "", (value) => resolve(value as never), reject);
  });
  return { scene: gltf.scene, plan };
}

describe("avatar skin binding", () => {
  it("has a baked sidecar for every image the shipped GLB uses, with the right colour space", async () => {
    const { plan } = await load();
    expect(plan.images.map((image) => image.key)).toEqual(["uri:cream-knit-image0.jpg", "uri:cream-knit-image1.png", "uri:cream-knit-image2.png"]);
    for (const image of skinImagesFor(plan, ["baseColor", "normal", "metallicRoughness"])) {
      const file = sidecars.get(image.key);
      expect(file, image.key).toBeDefined();
      expect(existsSync(new URL(file!, root))).toBe(true);
    }
    const base = plan.materials[0]!.slots.baseColor!.image;
    expect(plan.images[base]!.colorSpace).toBe("srgb");
    expect(plan.images[plan.materials[0]!.slots.normal!.image]!.colorSpace).toBe("linear");
    expect(plan.images[plan.materials[0]!.slots.metallicRoughness!.image]!.colorSpace).toBe("linear");
  });

  it("gives each material its own maps and leaves eyes and teeth untextured", async () => {
    const { scene, plan } = await load();
    const textures = new Map<number, DataTexture>();
    for (const image of plan.images) {
      const decoded = { width: 1, height: 1, rgba: new Uint8Array(4), colorSpace: image.colorSpace };
      textures.set(image.index, makeSkinTexture(decoded));
    }
    const report = applySkin(scene, plan, textures);
    expect(report.unmatched).toBe(0);
    expect(report.textured).toBe(3); // body + two eyelid rims
    const byName = new Map<string, MeshStandardMaterial>();
    scene.traverse((object) => {
      if (object instanceof Mesh) byName.set((object.material as MeshStandardMaterial).name || "body", object.material as MeshStandardMaterial);
    });
    const body = byName.get("body")!;
    expect(body.map).toBe(textures.get(plan.materials[0]!.slots.baseColor!.image));
    expect(body.normalMap).toBe(textures.get(plan.materials[0]!.slots.normal!.image));
    expect(body.metalnessMap).toBe(textures.get(plan.materials[0]!.slots.metallicRoughness!.image));
    expect(byName.get("Right iris")!.map).toBeNull();
    expect(byName.get("Upper teeth")!.map).toBeNull();
    expect(body.map!.flipY).toBe(false);
  });

  it("decodes the baked base colour as the knit/denim/skin atlas at phone size", () => {
    const file = sidecars.get("uri:cream-knit-image0.jpg")!;
    const image = decodeAvatarImage(file, new Uint8Array(readFileSync(new URL(file, root))), "srgb");
    expect([image.width, image.height]).toEqual([2048, 2048]);
  });
});
