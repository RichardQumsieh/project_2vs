import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasColorClasses, decodeAvatarImage, detachGlbImageReferences, expandToRgba, readGlbJson, sniffImageFormat, textureColorSpace } from "./avatar-textures";

const root = new URL("../assets/avatars/", import.meta.url);

describe("avatar texture colours", () => {
  it("keeps the albedo in sRGB and the PBR maps linear", () => {
    expect(textureColorSpace("companion-albedo-png.bin")).toBe("srgb");
    expect(textureColorSpace("companion-normal-png.bin")).toBe("linear");
    expect(textureColorSpace("companion-metallic-roughness-png.bin")).toBe("linear");
  });

  it("decodes the real albedo atlas as denim, skin, and white, not one sand colour", () => {
    const image = decodeAvatarImage("companion-albedo-png.bin", readFileSync(new URL("companion-albedo-png.bin", root)));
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

  it("ships every texture as a raw .bin PNG sidecar that decodes by its magic bytes", () => {
    for (const name of ["companion-albedo-png.bin", "companion-normal-png.bin", "companion-metallic-roughness-png.bin"]) {
      const bytes = readFileSync(new URL(name, root));
      expect(sniffImageFormat(bytes)).toBe("png");
      const image = decodeAvatarImage(name, bytes);
      expect(image.width).toBeGreaterThanOrEqual(1024);
      expect(image.rgba.length).toBe(image.width * image.height * 4);
    }
    expect(() => decodeAvatarImage("broken.bin", new Uint8Array([1, 2, 3, 4]))).toThrow(/not a PNG or JPEG/);
  });

  it("expands RGB, grey and 16-bit pixels to opaque RGBA", () => {
    expect([...expandToRgba([10, 20, 30], 1, 1, 3)]).toEqual([10, 20, 30, 255]);
    expect([...expandToRgba([7], 1, 1, 1)]).toEqual([7, 7, 7, 255]);
    expect([...expandToRgba([65535, 0, 32768], 1, 1, 3, 16)]).toEqual([255, 0, 128, 255]);
  });
});
