import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasColorClasses, decodeAvatarImage, detachGlbImageReferences, readGlbJson, textureColorSpace } from "./avatar-textures";

const root = new URL("../assets/avatars/", import.meta.url);

describe("avatar texture colours", () => {
  it("keeps the albedo in sRGB and the PBR maps linear", () => {
    expect(textureColorSpace("companion-albedo.jpg")).toBe("srgb");
    expect(textureColorSpace("companion-normal.png")).toBe("linear");
    expect(textureColorSpace("companion-metallic-roughness.png")).toBe("linear");
  });

  it("decodes the real albedo atlas as denim, skin, and white, not one sand colour", () => {
    const image = decodeAvatarImage("companion-albedo.jpg", readFileSync(new URL("companion-albedo.jpg", root)));
    const classes = atlasColorClasses(image);
    expect(image.width).toBeGreaterThan(256);
    expect(classes.denim).toBeGreaterThan(20);
    expect(classes.skin).toBeGreaterThan(10);
    expect(classes.white).toBeGreaterThan(10);
  });

  it("shows the GLB colour comes from textures, then detaches those URIs for native decode", () => {
    const glb = readFileSync(new URL("companion.glb", root));
    const json = readGlbJson(glb);
    const material = json.materials?.[0];
    expect(material?.pbrMetallicRoughness?.baseColorTexture).toBeTruthy();
    expect(material?.pbrMetallicRoughness?.baseColorFactor).toBeUndefined();
    expect(material?.normalTexture).toBeTruthy();
    const detached = readGlbJson(detachGlbImageReferences(glb));
    expect(detached.images).toBeUndefined();
    expect(detached.materials?.[0]?.pbrMetallicRoughness?.baseColorTexture).toBeUndefined();
    expect(detached.meshes).toEqual(json.meshes);
  });
});
