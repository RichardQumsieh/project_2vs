import { describe, expect, it } from "vitest";
import { defaultAvatar } from "../../frontend/lib/avatar/config";
import { buildMobileAvatar } from "./avatar-model";

describe("mobile avatar model", () => {
  it("builds a detailed, smooth-shaded articulated character mesh", () => {
    const model = buildMobileAvatar(defaultAvatar());

    expect(model.stats.vertices).toBeGreaterThan(20000);
    expect(model.stats.triangles).toBeGreaterThan(40000);
    expect(model.meshes.map((mesh) => mesh.group)).toEqual(expect.arrayContaining([
      "head",
      "face",
      "eyes",
      "mouth",
      "armL",
      "armR",
      "legL",
      "legR",
    ]));
    for (const mesh of model.meshes) {
      expect(mesh.normals.length).toBe(mesh.positions.length);
      expect(mesh.colors.length).toBe(mesh.positions.length);
      expect(Math.max(...mesh.indices)).toBeLessThan(mesh.positions.length / 3);
      for (let index = 0; index < mesh.positions.length; index += 3) {
        expect(Number.isFinite(mesh.positions[index])).toBe(true);
        expect(Number.isFinite(mesh.normals[index])).toBe(true);
      }
    }
  });
});
