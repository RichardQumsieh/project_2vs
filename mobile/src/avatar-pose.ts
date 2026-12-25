/**
 * Pose layer that sits between three's AnimationMixer and the renderer.
 *
 * Why this exists: three's PropertyMixer only writes a bone when the sampled
 * value differs from what it wrote last frame. Most of the Meshy/Mixamo clips
 * keep Spine2 (and many position tracks) constant, so a procedural offset that
 * was multiplied onto the bone every frame was never overwritten and kept
 * integrating: a 0.02 rad breathing sway grew into a ±90° bend that folded her
 * head backwards and swung both arms over the head.
 *
 * The rules here:
 *  1. `restoreBase()` before `mixer.update()` puts every bone back to the last
 *     clip-sampled pose, so offsets can never accumulate.
 *  2. Offsets are additive quaternions in *character space* (x = her left,
 *     y = up, z = towards the camera when she faces it), mapped into each bone's
 *     parent space through the rest pose, so one convention works for every
 *     Mixamo bone whatever its local axes.
 *  3. Every joint is clamped to anatomical limits after all layers.
 *  4. Gaze: spine2 → neck → head aim her face at the camera every frame, with
 *     damping, per-joint clamps, micro-settling and (thinking only) glances.
 */
import { AnimationClip, Bone, Euler, Object3D, Quaternion, Vector3 } from "three";
import { BONES, canonicalBoneName, type BoneOffset, type GazeMode } from "./avatar-motion";

const DEG = Math.PI / 180;

export type AxisLimit = { pitch: [number, number]; yaw: [number, number]; roll: [number, number] };
export type JointLimit = AxisLimit | { cone: number };

/**
 * Deviation from the rest pose, in character axes (see file header). Generous
 * enough that every shipped clip passes untouched; they catch runaway layers.
 * pitch + = bend forward / look down, yaw + = turn to her left, roll + = tilt to her right.
 */
export const JOINT_LIMITS: Record<string, JointLimit> = {
  [canonicalBoneName(BONES.spine0)]: { pitch: [-35 * DEG, 45 * DEG], yaw: [-40 * DEG, 40 * DEG], roll: [-30 * DEG, 30 * DEG] },
  [canonicalBoneName(BONES.spine)]: { pitch: [-35 * DEG, 45 * DEG], yaw: [-40 * DEG, 40 * DEG], roll: [-30 * DEG, 30 * DEG] },
  [canonicalBoneName(BONES.spine2)]: { pitch: [-35 * DEG, 45 * DEG], yaw: [-40 * DEG, 40 * DEG], roll: [-30 * DEG, 30 * DEG] },
  [canonicalBoneName(BONES.neck)]: { pitch: [-40 * DEG, 50 * DEG], yaw: [-55 * DEG, 55 * DEG], roll: [-35 * DEG, 35 * DEG] },
  [canonicalBoneName(BONES.head)]: { pitch: [-45 * DEG, 55 * DEG], yaw: [-70 * DEG, 70 * DEG], roll: [-40 * DEG, 40 * DEG] },
  [canonicalBoneName(BONES.leftShoulder)]: { cone: 45 * DEG },
  [canonicalBoneName(BONES.rightShoulder)]: { cone: 45 * DEG },
  [canonicalBoneName(BONES.leftArm)]: { cone: 165 * DEG },
  [canonicalBoneName(BONES.rightArm)]: { cone: 165 * DEG },
  [canonicalBoneName(BONES.leftForeArm)]: { cone: 155 * DEG },
  [canonicalBoneName(BONES.rightForeArm)]: { cone: 155 * DEG },
  [canonicalBoneName(BONES.leftHand)]: { cone: 95 * DEG },
  [canonicalBoneName(BONES.rightHand)]: { cone: 95 * DEG },
};

/** Gaze share per joint and the most each may add (yaw, pitch). Sums to > 90° yaw. */
const GAZE_CHAIN = [
  { bone: BONES.spine2, share: 0.15, yaw: 14 * DEG, pitch: 8 * DEG },
  { bone: BONES.neck, share: 0.4, yaw: 32 * DEG, pitch: 22 * DEG },
  { bone: BONES.head, share: 1, yaw: 48 * DEG, pitch: 32 * DEG },
] as const;

const HEAD_CHAIN = new Set([BONES.head, BONES.neck].map(canonicalBoneName));

export type GazeState = {
  /** Smoothed point she looks at (world space). */
  target: Vector3;
  weight: number;
  glancing: boolean;
  glanceYaw: number;
  glancePitch: number;
  nextGlanceMs: number;
  glanceUntilMs: number;
  settleYaw: number;
  settlePitch: number;
  settleTargetYaw: number;
  settleTargetPitch: number;
  nextSettleMs: number;
  seed: number;
  /** Aim point after glance offsets are eased in. */
  smoothAim: Vector3 | null;
};

type RigBone = {
  bone: Bone;
  key: string;
  restLocal: Quaternion;
  /** Parent orientation in character (root) space at rest: maps character axes into parent space. */
  restParent: Quaternion;
  restParentInverse: Quaternion;
  base: Quaternion;
  basePosition: Vector3;
};

const tmpQ = new Quaternion();
const tmpQ2 = new Quaternion();
const tmpQ3 = new Quaternion();
const tmpEuler = new Euler(0, 0, 0, "YXZ");
const tmpV = new Vector3();
const tmpV2 = new Vector3();
const UP = new Vector3(0, 1, 0);

export class AvatarRig {
  readonly root: Object3D;
  readonly bones = new Map<string, RigBone>();
  /** Head-local direction the face points (from the rest pose). */
  private readonly faceLocal = new Vector3(0, 0, 1);
  /** Head-local point between the eyes. */
  private readonly eyeLocal = new Vector3();
  private readonly rootQuat = new Quaternion();

  constructor(root: Object3D) {
    this.root = root;
    root.updateMatrixWorld(true);
    const rootInverse = root.getWorldQuaternion(new Quaternion()).invert();
    root.traverse((object) => {
      if (!(object as Bone).isBone) return;
      const bone = object as Bone;
      const parentQuat = bone.parent ? bone.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
      const restParent = rootInverse.clone().multiply(parentQuat);
      this.bones.set(canonicalBoneName(bone.name), {
        bone,
        key: canonicalBoneName(bone.name),
        restLocal: bone.quaternion.clone(),
        restParent,
        restParentInverse: restParent.clone().invert(),
        base: bone.quaternion.clone(),
        basePosition: bone.position.clone(),
      });
    });
    const head = this.get(BONES.head);
    if (head) {
      const headWorld = head.getWorldQuaternion(new Quaternion());
      const rootQuat = root.getWorldQuaternion(new Quaternion());
      // At rest she faces +Z of her own root.
      this.faceLocal.set(0, 0, 1).applyQuaternion(rootQuat).applyQuaternion(headWorld.clone().invert()).normalize();
      const headPos = head.getWorldPosition(new Vector3());
      const top = this.get("mixamorigHeadTop_End")?.getWorldPosition(new Vector3()) ?? headPos.clone().add(new Vector3(0, 0.18, 0));
      const height = top.y - headPos.y;
      const eye = headPos.clone().add(new Vector3(0, height * 0.45, height * 0.5).applyQuaternion(rootQuat));
      this.eyeLocal.copy(head.worldToLocal(eye));
    }
  }

  get(name: string): Bone | undefined {
    return this.bones.get(canonicalBoneName(name))?.bone;
  }

  /** Undo last frame's layers so the mixer (which skips unchanged tracks) starts from the clip pose. */
  restoreBase() {
    for (const entry of this.bones.values()) {
      entry.bone.quaternion.copy(entry.base);
      entry.bone.position.copy(entry.basePosition);
    }
  }

  /** Call right after mixer.update(): remembers the clip-sampled pose. */
  captureBase() {
    for (const entry of this.bones.values()) {
      entry.base.copy(entry.bone.quaternion);
      entry.basePosition.copy(entry.bone.position);
    }
  }

  /** Additive character-space offsets, mapped into each bone's parent space. Never accumulates. */
  applyOffsets(offsets: readonly BoneOffset[], filter?: (key: string) => boolean) {
    for (const offset of offsets) {
      const key = canonicalBoneName(offset.bone);
      if (filter && !filter(key)) continue;
      const entry = this.bones.get(key);
      if (!entry) continue;
      if (!Number.isFinite(offset.pitch) || !Number.isFinite(offset.yaw) || !Number.isFinite(offset.roll)) continue;
      tmpEuler.set(offset.pitch, offset.yaw, offset.roll, "YXZ");
      tmpQ.setFromEuler(tmpEuler);
      // q' = P⁻¹ R P q
      tmpQ2.copy(entry.restParentInverse).multiply(tmpQ).multiply(entry.restParent);
      entry.bone.quaternion.premultiply(tmpQ2);
    }
  }

  /** Character-space rotation that takes the rest pose to the current pose for one joint. */
  deviation(name: string, target = new Quaternion()) {
    const entry = this.bones.get(canonicalBoneName(name));
    if (!entry) return target.identity();
    tmpQ3.copy(entry.restLocal).invert();
    return target.copy(entry.restParent).multiply(entry.bone.quaternion).multiply(tmpQ3).multiply(entry.restParentInverse);
  }

  /** Clamps every limited joint; returns how many were pulled back. */
  clampToLimits(limits: Record<string, JointLimit> = JOINT_LIMITS) {
    let clamped = 0;
    for (const [key, limit] of Object.entries(limits)) {
      const entry = this.bones.get(key);
      if (!entry) continue;
      const deviation = this.deviation(entry.bone.name, new Quaternion());
      let next: Quaternion | null = null;
      if ("cone" in limit) {
        const angle = 2 * Math.acos(Math.min(1, Math.abs(deviation.w)));
        if (angle > limit.cone + 1e-4) next = new Quaternion().slerp(deviation, limit.cone / angle);
      } else {
        tmpEuler.setFromQuaternion(deviation, "YXZ");
        const pitch = clamp(tmpEuler.x, limit.pitch[0], limit.pitch[1]);
        const yaw = clamp(tmpEuler.y, limit.yaw[0], limit.yaw[1]);
        const roll = clamp(tmpEuler.z, limit.roll[0], limit.roll[1]);
        if (pitch !== tmpEuler.x || yaw !== tmpEuler.y || roll !== tmpEuler.z) {
          next = new Quaternion().setFromEuler(new Euler(pitch, yaw, roll, "YXZ"));
        }
      }
      if (next) {
        // q = P⁻¹ D P q_rest
        entry.bone.quaternion.copy(entry.restParentInverse).multiply(next).multiply(entry.restParent).multiply(entry.restLocal);
        clamped += 1;
      }
    }
    return clamped;
  }

  /** World-space point between her eyes. Call after updateMatrixWorld. */
  eyePosition(target = new Vector3()) {
    const head = this.get(BONES.head);
    if (!head) return this.root.getWorldPosition(target);
    return head.localToWorld(target.copy(this.eyeLocal));
  }

  /** World-space direction her face points. */
  faceDirection(target = new Vector3()) {
    const head = this.get(BONES.head);
    if (!head) return target.set(0, 0, 1);
    return target.copy(this.faceLocal).applyQuaternion(head.getWorldQuaternion(new Quaternion())).normalize();
  }

  /** Yaw of the hips relative to her root, in radians (+ = turned to her left). */
  hipsYaw() {
    const hips = this.bones.get(canonicalBoneName(BONES.hips));
    if (!hips) return 0;
    this.deviation(hips.bone.name, tmpQ);
    tmpV.set(0, 0, 1).applyQuaternion(tmpQ);
    return Math.atan2(tmpV.x, tmpV.z);
  }

  /**
   * Turns spine2 → neck → head so her face points at `target` (world). Each joint
   * takes its share of the remaining error inside its own clamp; the head absorbs
   * what is left. Returns the residual error in radians.
   */
  aimAt(target: Vector3, weight: number) {
    if (weight <= 0) return this.gazeError(target);
    this.root.getWorldQuaternion(this.rootQuat);
    const rootInverse = this.rootQuat.clone().invert();
    for (const link of GAZE_CHAIN) {
      const entry = this.bones.get(canonicalBoneName(link.bone));
      if (!entry) continue;
      this.root.updateMatrixWorld(true);
      const eye = this.eyePosition(new Vector3());
      const face = this.faceDirection(new Vector3()).applyQuaternion(rootInverse);
      const want = tmpV2.copy(target).sub(eye).normalize().applyQuaternion(rootInverse);
      const faceYaw = Math.atan2(face.x, face.z);
      const wantYaw = Math.atan2(want.x, want.z);
      const facePitch = Math.atan2(-face.y, Math.hypot(face.x, face.z));
      const wantPitch = Math.atan2(-want.y, Math.hypot(want.x, want.z));
      const yaw = clamp(wrapAngle(wantYaw - faceYaw) * link.share * weight, -link.yaw, link.yaw);
      const pitch = clamp((wantPitch - facePitch) * link.share * weight, -link.pitch, link.pitch);
      // Character-space rotation: yaw about up, then pitch about the turned face's right axis.
      const yawQ = new Quaternion().setFromAxisAngle(UP, yaw);
      const turned = face.clone().applyQuaternion(yawQ);
      const right = new Vector3().crossVectors(UP, turned);
      if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
      right.normalize();
      const rotation = new Quaternion().setFromAxisAngle(right, pitch).multiply(yawQ);
      // Into world space, then into the bone's parent space: q' = Pw⁻¹ (Rq R Rq⁻¹) Pw q.
      const world = new Quaternion().copy(this.rootQuat).multiply(rotation).multiply(rootInverse);
      const parentWorld = entry.bone.parent ? entry.bone.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
      const local = parentWorld.clone().invert().multiply(world).multiply(parentWorld);
      entry.bone.quaternion.premultiply(local);
    }
    this.root.updateMatrixWorld(true);
    return this.gazeError(target);
  }

  /** Angle (radians) between her face and the direction to `target`. */
  gazeError(target: Vector3) {
    this.root.updateMatrixWorld(true);
    const eye = this.eyePosition(new Vector3());
    const want = new Vector3().copy(target).sub(eye).normalize();
    return this.faceDirection(new Vector3()).angleTo(want);
  }
}

/** Removes horizontal root travel from a clip so it plays in place (the stage moves her instead). */
export function makeInPlace(clip: AnimationClip, hipsName = BONES.hips) {
  const track = clip.tracks.find((candidate) => canonicalBoneName(candidate.name.split(".")[0] ?? "") === canonicalBoneName(hipsName) && candidate.name.endsWith(".position"));
  if (track) pinHorizontal(track.values);
  return clip;
}

/**
 * Lock horizontal travel on the hips and on the armature root, so turns and
 * grooves that move the root (step turns, palm balance) stay centred in frame.
 * Vertical motion (jumps, squats, breathing) is kept.
 */
export function makeRootInPlace(clip: AnimationClip) {
  for (const track of clip.tracks) {
    if (!track.name.endsWith(".position")) continue;
    const bone = track.name.slice(0, -(".position".length));
    if (canonicalBoneName(bone) === canonicalBoneName(BONES.hips) || /^armature$/i.test(bone)) pinHorizontal(track.values);
  }
  return clip;
}

function pinHorizontal(values: ArrayLike<number> & { [index: number]: number }) {
  const x0 = values[0] ?? 0;
  const z0 = values[2] ?? 0;
  for (let index = 0; index < values.length; index += 3) {
    values[index] = x0;
    values[index + 2] = z0;
  }
}

export type PresenceInput = {
  dt: number;
  nowMs: number;
  /** World-space camera position. */
  camera: Vector3;
  gaze: GazeMode;
  /** Character-space offsets for the body (applied before gaze). */
  offsets: readonly BoneOffset[];
};

/**
 * Per-avatar presence: body offsets, camera gaze, then head-level life on top,
 * then joint limits. Deterministic given the same inputs (seeded jitter).
 */
export class Presence {
  readonly state: GazeState;
  lastError = 0;

  constructor(seed = 7) {
    this.state = {
      target: new Vector3(0, 1.5, 3),
      weight: 1,
      glancing: false,
      glanceYaw: 0,
      glancePitch: 0,
      nextGlanceMs: 0,
      glanceUntilMs: 0,
      settleYaw: 0,
      settlePitch: 0,
      settleTargetYaw: 0,
      settleTargetPitch: 0,
      nextSettleMs: 0,
      seed,
      smoothAim: null,
    };
  }

  get glancing() {
    return this.state.glancing;
  }

  private random() {
    // LCG: deterministic for tests, varied enough for a face.
    this.state.seed = (this.state.seed * 1664525 + 1013904223) >>> 0;
    return this.state.seed / 0xffffffff;
  }

  apply(rig: AvatarRig, input: PresenceInput, first = false) {
    const state = this.state;
    const dt = Math.max(0, Math.min(0.1, input.dt));
    // 1. Body layers (arms, spine, hips) on the clip pose.
    rig.applyOffsets(input.offsets, (key) => !HEAD_CHAIN.has(key));
    rig.root.updateMatrixWorld(true);

    // 2. Where to look: the camera, damped so camera moves glide rather than snap.
    const follow = first ? 1 : 1 - Math.exp(-dt * 14);
    state.target.lerp(input.camera, follow);
    const thinking = input.gaze === "think";
    if (thinking && input.nowMs >= state.nextGlanceMs) {
      // Glance up-and-aside to "search for the thought", then come back.
      state.glancing = true;
      state.glanceYaw = (this.random() < 0.5 ? -1 : 1) * (18 + this.random() * 10) * DEG;
      state.glancePitch = -(6 + this.random() * 8) * DEG;
      state.glanceUntilMs = input.nowMs + 700 + this.random() * 500;
      state.nextGlanceMs = state.glanceUntilMs + 2200 + this.random() * 1800;
    }
    if (state.glancing && (!thinking || input.nowMs >= state.glanceUntilMs)) state.glancing = false;
    if (!thinking) state.nextGlanceMs = input.nowMs + 1200;
    const aim = state.target.clone();
    const eye = rig.eyePosition(new Vector3());
    let yawOffset = 0;
    let pitchOffset = 0;
    if (state.glancing) {
      yawOffset = state.glanceYaw;
      pitchOffset = state.glancePitch;
    } else if (input.gaze === "down") {
      pitchOffset = 9 * DEG;
    }
    if (yawOffset || pitchOffset) {
      const rootQuat = rig.root.getWorldQuaternion(new Quaternion());
      const direction = aim.clone().sub(eye);
      const local = direction.clone().applyQuaternion(rootQuat.clone().invert());
      const distance = local.length();
      const yaw = Math.atan2(local.x, local.z) + yawOffset;
      const pitch = Math.atan2(-local.y, Math.hypot(local.x, local.z)) + pitchOffset;
      local.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance);
      aim.copy(eye).add(local.applyQuaternion(rootQuat));
    }
    // Ease glance offsets in and out instead of snapping.
    if (!state.smoothAim) state.smoothAim = aim.clone();
    state.smoothAim.lerp(aim, first ? 1 : 1 - Math.exp(-dt * (state.glancing ? 9 : 11)));
    const weightTarget = 1;
    state.weight += (weightTarget - state.weight) * (first ? 1 : 1 - Math.exp(-dt * 6));

    // 3. Spine2 → neck → head aim.
    rig.aimAt(state.smoothAim, state.weight);

    // 4. Head-level life on top: nods, speech sway, and tiny settling "saccades".
    if (input.nowMs >= state.nextSettleMs) {
      state.settleTargetYaw = (this.random() * 2 - 1) * 1.3 * DEG;
      state.settleTargetPitch = (this.random() * 2 - 1) * 0.9 * DEG;
      state.nextSettleMs = input.nowMs + 450 + this.random() * 1400;
    }
    const settle = 1 - Math.exp(-dt * 22);
    state.settleYaw += (state.settleTargetYaw - state.settleYaw) * settle;
    state.settlePitch += (state.settleTargetPitch - state.settlePitch) * settle;
    rig.applyOffsets([
      ...input.offsets.filter((offset) => HEAD_CHAIN.has(canonicalBoneName(offset.bone))),
      { bone: BONES.head, pitch: state.settlePitch, yaw: state.settleYaw, roll: 0 },
    ]);

    // 5. Anatomical limits last, so no layer combination can break a joint.
    rig.clampToLimits();
    rig.root.updateMatrixWorld(true);
    // Measured on the final pose, against the real camera (glances count as error).
    this.lastError = rig.gazeError(input.camera);
    return this.lastError;
  }
}

/** Shortest signed difference between two angles. */
export function wrapAngle(angle: number) {
  let value = angle;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return value;
}

/**
 * Damps the body heading: faces the camera when still, the direction of travel
 * (cheated at most `cheat` away from the camera) when walking, and turns at a
 * human rate. Returns the new heading.
 */
export function stepHeading(current: number, input: { dt: number; cameraYaw: number; travelYaw: number | null; backward: boolean; hipsCompensation?: number; cheat?: number }) {
  const cheat = input.cheat ?? 60 * DEG;
  let target = input.cameraYaw;
  if (input.travelYaw !== null && !input.backward) {
    target = input.cameraYaw + clamp(wrapAngle(input.travelYaw - input.cameraYaw), -cheat, cheat);
  }
  target -= input.hipsCompensation ?? 0;
  const error = wrapAngle(target - current);
  const maxStep = 4.2 * Math.max(0, input.dt);
  const eased = error * (1 - Math.exp(-Math.max(0, input.dt) * 7));
  return wrapAngle(current + clamp(eased, -maxStep, maxStep));
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(min, value));
}
