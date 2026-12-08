/**
 * Binds decoded texture images to an avatar's materials exactly as its GLB
 * defines them. Pure three.js (no React Native), so the headless tests run the
 * same code as the app.
 *
 * Before this, the stage painted the companion atlas (one 2048² image laid out
 * for companion.glb's UVs) onto every material of whatever model loaded. Cream
 * Knit has its own UV atlas and embedded images, so knit, denim and skin
 * islands landed in the wrong places: the camo look. Now each material gets the
 * images its own glTF material references, by material index.
 */
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  type Object3D,
} from "three";
import { SOPHIA_MATERIAL_KEY, type DecodedImage, type SkinPlan, type SkinSlot, type TextureSlot } from "./avatar-textures";

/** Decoded images by GLB image index. */
export type SkinTextures = Map<number, DataTexture>;

/** Images each loading phase needs: colour first (she appears), then the detail maps. */
export function skinImagesFor(plan: SkinPlan, slots: readonly TextureSlot[]) {
  const wanted = new Set<number>();
  for (const material of plan.materials) {
    for (const slot of slots) {
      const entry = material.slots[slot];
      if (entry) wanted.add(entry.image);
    }
  }
  return plan.images.filter((image) => wanted.has(image.index));
}

/** glTF textures: flipY false, colour space by use, sampler wrap from the GLB. */
export function makeSkinTexture(image: DecodedImage, slot?: Pick<SkinSlot, "repeatS" | "repeatT">) {
  const texture = new DataTexture(new Uint8Array(image.rgba), image.width, image.height, RGBAFormat);
  texture.flipY = false;
  texture.colorSpace = image.colorSpace === "srgb" ? SRGBColorSpace : NoColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = slot?.repeatS === false ? ClampToEdgeWrapping : RepeatWrapping;
  texture.wrapT = slot?.repeatT === false ? ClampToEdgeWrapping : RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export type SkinReport = { textured: number; untextured: number; unmatched: number };

/**
 * Assigns maps per material. A material without a texture slot keeps the
 * colour factors GLTFLoader gave it (eyes, teeth, tongue). A textured material
 * whose metal/roughness map has not arrived yet renders as a matte dielectric,
 * because metallicFactor 1 without its map turns the whole body into dark chrome.
 */
export function applySkin(model: Object3D, plan: SkinPlan, textures: SkinTextures): SkinReport {
  const report: SkinReport = { textured: 0, untextured: 0, unmatched: 0 };
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const hasUv = Boolean(object.geometry.getAttribute("uv"));
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      const index = (material.userData as Record<string, unknown>)[SOPHIA_MATERIAL_KEY];
      const definition = typeof index === "number" ? plan.materials[index] : undefined;
      if (!definition) {
        report.unmatched += 1;
        continue;
      }
      const { slots } = definition;
      if (!hasUv || (!slots.baseColor && !slots.normal && !slots.metallicRoughness)) {
        report.untextured += 1;
        continue;
      }
      const color = slots.baseColor ? textures.get(slots.baseColor.image) : undefined;
      const normal = slots.normal ? textures.get(slots.normal.image) : undefined;
      const metal = slots.metallicRoughness ? textures.get(slots.metallicRoughness.image) : undefined;
      if (color && material.map !== color) {
        color.colorSpace = SRGBColorSpace;
        material.map = color;
      }
      if (normal && material.normalMap !== normal) {
        normal.colorSpace = NoColorSpace;
        material.normalMap = normal;
        material.normalScale.set(definition.normalScale, definition.normalScale);
      }
      if (metal) {
        metal.colorSpace = NoColorSpace;
        material.metalnessMap = metal;
        material.roughnessMap = metal;
        material.metalness = definition.metallicFactor;
        material.roughness = definition.roughnessFactor;
      } else if (slots.metallicRoughness) {
        material.metalness = 0;
        material.roughness = 0.82;
      }
      material.needsUpdate = true;
      report.textured += 1;
    }
  });
  return report;
}

/**
 * Skinned meshes compute their bounds by skinning every vertex in JS. Cream
 * Knit has ~918k vertices, so Box3.setFromObject and the first frustum test
 * each stalled Hermes for seconds. Bind-pose bounds from the GLB accessors
 * (min/max) are exact enough for framing, and she is never culled mid-gesture.
 */
export function useBindPoseBounds(model: Object3D) {
  model.traverse((object) => {
    const mesh = object as Mesh & { isSkinnedMesh?: boolean; boundingBox?: unknown; boundingSphere?: unknown };
    if (!mesh.isSkinnedMesh) return;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (geometry.boundingBox) mesh.boundingBox = geometry.boundingBox.clone();
    if (geometry.boundingSphere) mesh.boundingSphere = geometry.boundingSphere.clone();
    mesh.frustumCulled = false;
  });
}
