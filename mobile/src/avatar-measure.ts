import { Box3, Vector3, type Bone, type Object3D, type SkinnedMesh } from "three";
import { AVATAR_HEIGHT } from "./avatar-framing";

export type AvatarMeasure = {
  /** World height before normalisation, metres. */
  rawHeight: number;
  /** Uniform scale applied to the root. */
  scale: number;
  /** World height after normalisation (should be AVATAR_HEIGHT). */
  height: number;
  source: "skinned" | "bones";
  box: Box3;
};

const HEAD = /head(top)?(_end)?$|headtop|head_end/i;
const FEET = /(foot|toe)(base)?(_end)?$/i;

function refreshSkins(root: Object3D) {
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isSkinnedMesh) mesh.skeleton.update();
  });
}

/** Vertices actually skinned per mesh: enough to be exact at the extremes, cheap on a 900k-vertex model. */
const SAMPLE_BUDGET = 24_000;

/** Indices worth skinning: every Nth vertex plus the bind-pose extremes on each axis (crown, soles, hands). */
function sampleIndices(positions: ArrayLike<number>, itemSize: number, count: number) {
  const stride = Math.max(1, Math.floor(count / SAMPLE_BUDGET));
  const picks = new Set<number>();
  for (let i = 0; i < count; i += stride) picks.add(i);
  const keep = 24;
  for (let axis = 0; axis < 3; axis += 1) {
    const low: number[] = [];
    const high: number[] = [];
    let lowMax = Infinity;
    let highMin = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const value = positions[i * itemSize + axis];
      if (low.length < keep || value < lowMax) {
        low.push(i);
        if (low.length > keep) {
          low.sort((a, b) => positions[a * itemSize + axis] - positions[b * itemSize + axis]);
          low.length = keep;
        }
        lowMax = low.length < keep ? Infinity : positions[low[low.length - 1] * itemSize + axis];
      }
      if (high.length < keep || value > highMin) {
        high.push(i);
        if (high.length > keep) {
          high.sort((a, b) => positions[b * itemSize + axis] - positions[a * itemSize + axis]);
          high.length = keep;
        }
        highMin = high.length < keep ? -Infinity : positions[high[high.length - 1] * itemSize + axis];
      }
    }
    low.forEach((i) => picks.add(i));
    high.forEach((i) => picks.add(i));
  }
  return picks;
}

/**
 * World-space box of the posed, skinned vertices (bone matrices applied, i.e. what the GPU draws),
 * ignoring any cached mesh bounds. Skins a sampled subset plus the extremes, so it stays fast on device.
 */
export function skinnedBox(root: Object3D) {
  refreshSkins(root);
  const box = new Box3();
  const vertex = new Vector3();
  root.traverse((object) => {
    const mesh = object as SkinnedMesh;
    const position = mesh.isMesh ? mesh.geometry?.getAttribute("position") : undefined;
    if (!position) return;
    const array = (position as { array?: ArrayLike<number>; itemSize: number; isInterleavedBufferAttribute?: boolean }).array;
    const indices = array && !(position as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute
      ? sampleIndices(array, position.itemSize, position.count)
      : new Set(Array.from({ length: position.count }, (_, i) => i));
    for (const index of indices) {
      mesh.getVertexPosition(index, vertex);
      vertex.applyMatrix4(mesh.matrixWorld);
      box.expandByPoint(vertex);
    }
  });
  return box;
}

/** World-space crown-to-sole box estimated from the skeleton alone (head bones up to the hair, feet/toes down). */
export function boneBox(root: Object3D) {
  root.updateMatrixWorld(true);
  const box = new Box3();
  let top = -Infinity;
  let bottom = Infinity;
  const point = new Vector3();
  root.traverse((object) => {
    if (!(object as Bone).isBone) return;
    object.getWorldPosition(point);
    box.expandByPoint(point);
    if (HEAD.test(object.name)) top = Math.max(top, point.y);
    if (FEET.test(object.name)) bottom = Math.min(bottom, point.y);
  });
  if (Number.isFinite(top) && Number.isFinite(bottom) && top > bottom) {
    // The head bone sits around the ears: add the crown above it and the sole below the ankle.
    const span = top - bottom;
    box.max.y = Math.max(box.max.y, top + span * 0.07);
    box.min.y = Math.min(box.min.y, bottom - span * 0.03);
  }
  return box;
}

/**
 * Normalise a freshly loaded avatar so she is exactly AVATAR_HEIGHT tall with her soles at y = 0
 * and her body centred on x/z. Height comes from the skinned vertices in world space (what the GPU
 * actually draws), cross-checked against the skeleton, so a cached mesh bound in the wrong space
 * (e.g. a 0.01 Mixamo armature scale) can never blow her up 100x.
 */
export function normaliseAvatar(root: Object3D): AvatarMeasure {
  root.scale.setScalar(1);
  root.position.set(0, 0, 0);
  const bones = boneBox(root);
  const boneHeight = bones.max.y - bones.min.y;
  let box = skinnedBox(root);
  let rawHeight = box.max.y - box.min.y;
  let source: AvatarMeasure["source"] = "skinned";
  const plausible = (value: number) => Number.isFinite(value) && value > 0;
  // Disagreeing by more than 2x with the skeleton means the skinned box is wrong: trust the bones.
  if (!plausible(rawHeight) || (plausible(boneHeight) && (rawHeight / boneHeight > 2 || rawHeight / boneHeight < 0.5))) {
    box = bones;
    rawHeight = boneHeight;
    source = "bones";
  }
  if (!plausible(rawHeight)) throw new Error("The avatar model has no measurable height.");
  const scale = AVATAR_HEIGHT / rawHeight;
  root.scale.setScalar(scale);
  // The root sits at the origin, so a uniform scale scales the measured box exactly; no second skinning pass.
  let after = new Box3(box.min.clone().multiplyScalar(scale), box.max.clone().multiplyScalar(scale));
  let height = after.max.y - after.min.y;
  if (!(height >= 1.2 && height <= 2.4)) {
    // Fail-safe: whatever happened, frame from the skeleton.
    root.scale.setScalar(1);
    const fallback = boneBox(root);
    const h = fallback.max.y - fallback.min.y;
    root.scale.setScalar(plausible(h) ? AVATAR_HEIGHT / h : 1);
    after = boneBox(root);
    height = after.max.y - after.min.y;
    source = "bones";
  }
  const center = after.getCenter(new Vector3());
  root.position.x -= center.x;
  root.position.y -= after.min.y;
  root.position.z -= center.z;
  root.updateMatrixWorld(true);
  const finalBox = after.clone().translate(new Vector3(-center.x, -after.min.y, -center.z));
  return { rawHeight, scale: root.scale.x, height, source, box: finalBox };
}
