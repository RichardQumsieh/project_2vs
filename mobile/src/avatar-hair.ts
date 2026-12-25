/**
 * Sophia's procedural hair follow-through (three hair bones on the Girl
 * Performance Rig: front lock L/R and back waves).
 *
 * The clips already key the hair bones a little. This layer adds a secondary
 * rotation on top of that clip pose, never replacing it:
 *  - the head's world angular velocity and acceleration, and the head's linear
 *    acceleration (root motion, walking bob), push the hair the opposite way,
 *    like inertia;
 *  - each hair bone is a critically damped spring back to the clip pose, so the
 *    hair lags when she turns, nods, laughs or dances and then settles with at
 *    most one gentle overshoot;
 *  - a slow breathing drift keeps the hair barely alive while she rests.
 *
 * Frame-rate independent: velocities come from the real frame time, the spring
 * uses the exact critically damped step, and dt is clamped against hitches.
 * Bones are matched by canonical name, so three's sanitized
 * "Hair_front_lockL" and the raw "Hair front lock.L" both work. With no hair
 * bones (Oscar) every call is a no-op.
 */
import { Bone, Euler, Object3D, Quaternion, Vector3 } from "three";
import { canonicalBoneName } from "./avatar-motion";

const DEG = Math.PI / 180;

/** Largest frame step the simulation accepts (a hitch or resume). */
export const HAIR_MAX_DT = 1 / 20;
/** Smallest frame step used when measuring velocities. */
const MIN_DT = 1 / 240;

export type HairBoneKind = "front" | "back";

export type HairBoneSpec = {
  key: string;
  kind: HairBoneKind;
  /** Hard clamp on the additive offset, radians. */
  maxAngle: number;
  /** Spring frequency (rad/s): lower = heavier, slower hair. */
  omega: number;
  /** Steady lag (rad) per rad/s of head turn. */
  velocityGain: number;
  /** Lag (rad) per rad/s² of head angular acceleration. */
  accelGain: number;
  /** Lag (rad) per m/s² of head linear acceleration (normalised avatar metres). */
  linearGain: number;
  /** Breathing drift amplitude, radians. */
  breath: number;
  breathPhase: number;
};

export const HAIR_BONES: readonly HairBoneSpec[] = [
  { key: "hairfrontlockl", kind: "front", maxAngle: 10 * DEG, omega: 10, velocityGain: 0.11, accelGain: 0.0045, linearGain: 0.02, breath: 0.45 * DEG, breathPhase: 0 },
  { key: "hairfrontlockr", kind: "front", maxAngle: 10 * DEG, omega: 10, velocityGain: 0.11, accelGain: 0.0045, linearGain: 0.02, breath: 0.45 * DEG, breathPhase: 0.9 },
  { key: "hairbackwaves", kind: "back", maxAngle: 14 * DEG, omega: 8, velocityGain: 0.16, accelGain: 0.007, linearGain: 0.03, breath: 0.6 * DEG, breathPhase: 1.8 },
];

/** Breathing cycle, seconds (calm resting breath). */
const BREATH_PERIOD = 4.2;
/** Head motion faster than this (rad/s, rad/s², m/s²) is treated as a cut, not motion. */
const MAX_ANG_SPEED = 12;
const MAX_ANG_ACCEL = 160;
const MAX_LIN_ACCEL = 30;

type HairBoneState = {
  spec: HairBoneSpec;
  bone: Bone;
  angle: Vector3;
  velocity: Vector3;
};

const tmpQ = new Quaternion();
const tmpQ2 = new Quaternion();
const tmpQ3 = new Quaternion();
const tmpE = new Euler(0, 0, 0, "XYZ");

function clampAbs(value: number, limit: number) {
  return Math.min(limit, Math.max(-limit, value));
}

function clampLength(v: Vector3, limit: number) {
  const length = v.length();
  if (length > limit) v.multiplyScalar(limit / length);
  return v;
}

/** Rotation vector (axis × angle, shortest arc) of a quaternion. */
export function rotationVector(q: Quaternion, target = new Vector3()) {
  let { x, y, z, w } = q;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) return target.set(0, 0, 0);
  const angle = 2 * Math.atan2(s, w);
  return target.set(x, y, z).multiplyScalar(angle / s);
}

/**
 * Exact step of a critically damped spring toward a target that is held over
 * the step: x'' = -2ω x' - ω² (x - target). Never oscillates on its own.
 */
export function stepCriticalSpring(x: number, v: number, target: number, omega: number, dt: number) {
  const y = x - target;
  const b = v + omega * y;
  const e = Math.exp(-omega * dt);
  return { x: target + (y + b * dt) * e, v: (v - omega * b * dt) * e };
}

export class HairFollowThrough {
  readonly bones: HairBoneState[] = [];
  private readonly head: Bone | null;
  private readonly root: Object3D;
  private primed = false;
  private time = 0;
  private readonly prevHeadQuat = new Quaternion();
  private readonly prevHeadPos = new Vector3();
  private readonly angVel = new Vector3();
  private readonly prevAngVel = new Vector3();
  private readonly linVel = new Vector3();
  private readonly prevLinVel = new Vector3();

  constructor(root: Object3D) {
    this.root = root;
    root.updateMatrixWorld(true);
    let head: Bone | null = null;
    const found = new Map<string, Bone>();
    root.traverse((object) => {
      if (!(object as Bone).isBone) return;
      const key = canonicalBoneName(object.name);
      if (key === "head" && !head) head = object as Bone;
      if (HAIR_BONES.some((spec) => spec.key === key) && !found.has(key)) found.set(key, object as Bone);
    });
    this.head = head;
    if (!head) return;
    for (const spec of HAIR_BONES) {
      const bone = found.get(spec.key);
      if (!bone) continue;
      this.bones.push({ spec, bone, angle: new Vector3(), velocity: new Vector3() });
    }
  }

  /** True when this rig has a head and at least one hair bone (Sophia). */
  get enabled() {
    return this.head !== null && this.bones.length > 0;
  }

  /** Current additive offsets in degrees, for tests and previews. */
  offsetsDeg() {
    return this.bones.map((state) => ({
      bone: state.bone.name,
      kind: state.spec.kind,
      x: state.angle.x / DEG,
      y: state.angle.y / DEG,
      z: state.angle.z / DEG,
      max: Math.hypot(state.angle.x, state.angle.y, state.angle.z) / DEG,
    }));
  }

  /** Forget the motion history (e.g. after a teleport) so the next frame starts calm. */
  reset() {
    this.primed = false;
    this.angVel.set(0, 0, 0);
    this.prevAngVel.set(0, 0, 0);
    this.linVel.set(0, 0, 0);
    this.prevLinVel.set(0, 0, 0);
    for (const state of this.bones) {
      state.angle.set(0, 0, 0);
      state.velocity.set(0, 0, 0);
    }
  }

  /**
   * Call once per frame after the mixer and all pose layers, with the world
   * matrices up to date. Adds the hair offset on top of the current (clip) pose.
   */
  update(delta: number) {
    if (!this.enabled || !this.head) return;
    const rawDt = Number.isFinite(delta) ? Math.max(0, delta) : 0;
    const dt = Math.min(rawDt, HAIR_MAX_DT);
    this.root.updateMatrixWorld(true);

    const headQuat = this.head.getWorldQuaternion(tmpQ).clone();
    const headPos = this.head.getWorldPosition(new Vector3());
    // Work in character space so the response turns with her heading.
    const rootQuat = this.root.getWorldQuaternion(tmpQ2).clone();
    const rootInverse = tmpQ3.copy(rootQuat).invert().clone();
    const headChar = headPos.clone().applyQuaternion(rootInverse);

    const angAccel = new Vector3();
    const linAccel = new Vector3();
    if (!this.primed) {
      this.primed = true;
    } else if (dt > 0) {
      const measureDt = Math.max(dt, MIN_DT);
      // World angular velocity of the head, then into character space.
      const dq = this.prevHeadQuat.clone().invert().multiply(headQuat);
      const worldOmega = rotationVector(dq).applyQuaternion(this.prevHeadQuat).divideScalar(measureDt);
      // Remove the avatar's own heading change so turning the whole body on the spot
      // still counts (it is real head motion) but stays in character axes.
      const omega = clampLength(worldOmega.applyQuaternion(rootInverse), MAX_ANG_SPEED);
      this.prevAngVel.copy(this.angVel);
      // Light smoothing of the measured velocity keeps keyframe noise from jittering the hair.
      this.angVel.lerp(omega, 1 - Math.exp(-measureDt * 30));
      angAccel.copy(this.angVel).sub(this.prevAngVel).divideScalar(measureDt);
      clampLength(angAccel, MAX_ANG_ACCEL);

      const linVel = headChar.clone().sub(this.prevHeadPos).divideScalar(measureDt);
      this.prevLinVel.copy(this.linVel);
      this.linVel.lerp(linVel, 1 - Math.exp(-measureDt * 24));
      linAccel.copy(this.linVel).sub(this.prevLinVel).divideScalar(measureDt);
      clampLength(linAccel, MAX_LIN_ACCEL);
    }
    this.prevHeadQuat.copy(headQuat);
    this.prevHeadPos.copy(headChar);
    if (dt > 0) this.time += dt;

    for (const state of this.bones) {
      const { spec } = state;
      // Inertia: hair swings opposite to the head's rotation and acceleration.
      // Rotation vector components: x = pitch, y = yaw, z = roll (character axes).
      const drive = new Vector3(
        -spec.velocityGain * this.angVel.x - spec.accelGain * angAccel.x,
        -spec.velocityGain * this.angVel.y - spec.accelGain * angAccel.y,
        -spec.velocityGain * this.angVel.z - spec.accelGain * angAccel.z,
      );
      // Linear inertia: accelerating forward (+z) leaves the hair behind (-pitch tips back),
      // accelerating to her left (+x) swings it to her right.
      drive.x += spec.linearGain * linAccel.z;
      drive.z += -spec.linearGain * linAccel.x;
      drive.x += spec.linearGain * 0.35 * linAccel.y;

      const breath = (this.time / BREATH_PERIOD) * Math.PI * 2 + spec.breathPhase;
      const target = new Vector3(
        drive.x + Math.sin(breath) * spec.breath,
        drive.y,
        drive.z + Math.sin(breath * 0.5 + 1.3) * spec.breath * 0.6,
      );
      clampLength(target, spec.maxAngle);

      if (dt > 0) {
        for (const axis of ["x", "y", "z"] as const) {
          const next = stepCriticalSpring(state.angle[axis], state.velocity[axis], target[axis], spec.omega, dt);
          state.angle[axis] = next.x;
          state.velocity[axis] = next.v;
        }
      }
      clampLength(state.angle, spec.maxAngle);
      if (state.angle.length() >= spec.maxAngle - 1e-9) {
        // At the clamp, drop outward velocity so it can't push past and snap back.
        const radial = state.velocity.dot(state.angle) / Math.max(1e-9, state.angle.length());
        if (radial > 0) state.velocity.addScaledVector(state.angle.clone().normalize(), -radial);
      }
      if (!Number.isFinite(state.angle.x + state.angle.y + state.angle.z)) {
        state.angle.set(0, 0, 0);
        state.velocity.set(0, 0, 0);
      }
      this.apply(state, rootQuat);
    }
    this.root.updateMatrixWorld(true);
  }

  /** Adds the offset (character axes) on top of the bone's current local pose. */
  private apply(state: HairBoneState, rootQuat: Quaternion) {
    const a = state.angle;
    if (a.lengthSq() < 1e-14) return;
    tmpE.set(a.x, a.y, a.z, "XYZ");
    const offsetChar = new Quaternion().setFromEuler(tmpE);
    // Character → world → the parent's current space, so the offset stays in
    // character axes whatever the clip does to the head.
    const parentNow = state.bone.parent
      ? state.bone.parent.getWorldQuaternion(new Quaternion())
      : new Quaternion();
    const offsetWorld = rootQuat.clone().multiply(offsetChar).multiply(rootQuat.clone().invert());
    const offsetParent = parentNow.clone().invert().multiply(offsetWorld).multiply(parentNow);
    state.bone.quaternion.premultiply(offsetParent);
  }
}
