import { Bone, Object3D } from "three";
import { describe, expect, it } from "vitest";
import { HAIR_BONES, HAIR_MAX_DT, HairFollowThrough } from "./avatar-hair";

function makeSophiaRig() {
  const root = new Object3D();
  const neck = new Bone();
  neck.name = "Neck";
  neck.position.set(0, 1.45, 0);
  const head = new Bone();
  head.name = "Head";
  head.position.set(0, 0.12, 0);
  const frontL = new Bone();
  frontL.name = "Hair_front_lockL";
  frontL.position.set(0.08, 0.05, 0.06);
  const frontR = new Bone();
  frontR.name = "Hair_front_lockR";
  frontR.position.set(-0.08, 0.05, 0.06);
  const back = new Bone();
  back.name = "Hair_back_waves";
  back.position.set(0, 0.04, -0.09);

  head.add(frontL, frontR, back);
  neck.add(head);
  root.add(neck);
  root.updateMatrixWorld(true);
  return { root, neck, head, frontL, frontR, back };
}

function makeOscarRig() {
  const root = new Object3D();
  const neck = new Bone();
  neck.name = "Neck";
  const head = new Bone();
  head.name = "Head";
  neck.add(head);
  root.add(neck);
  root.updateMatrixWorld(true);
  return { root, neck, head };
}

describe("HairFollowThrough", () => {
  it("lags behind head turns and settles smoothly without jitter", () => {
    const { root, head, frontL, frontR, back } = makeSophiaRig();
    const hair = new HairFollowThrough(root);
    expect(hair.enabled).toBe(true);
    expect(hair.bones.length).toBe(3);

    const resetClipPose = () => {
      frontL.quaternion.identity();
      frontR.quaternion.identity();
      back.quaternion.identity();
    };

    // Prime on frame 0
    resetClipPose();
    hair.update(1 / 60);

    // Quick yaw turn of the head over 10 frames
    let peakDeg = 0;
    for (let i = 0; i < 10; i++) {
      head.rotation.y += 0.09;
      resetClipPose();
      hair.update(1 / 60);
      const maxNow = Math.max(...hair.offsetsDeg().map((o) => o.max));
      if (maxNow > peakDeg) peakDeg = maxNow;
    }
    expect(peakDeg).toBeGreaterThan(0.8);

    // Hold head still and verify smooth critically-damped settling with no jitter
    const mags: number[] = [];
    for (let i = 0; i < 120; i++) {
      resetClipPose();
      hair.update(1 / 60);
      mags.push(hair.offsetsDeg()[2].max); // Hair_back_waves
    }
    // After 2 seconds, only tiny breathing drift remains (< 0.8 deg)
    expect(mags[mags.length - 1]).toBeLessThan(0.8);

    // Tail should have no frame-to-frame jitter
    const tail = mags.slice(-30);
    let maxStep = 0;
    for (let i = 1; i < tail.length; i++) {
      maxStep = Math.max(maxStep, Math.abs(tail[i] - tail[i - 1]));
    }
    expect(maxStep).toBeLessThan(0.05);
  });

  it("enforces per-bone maxAngle clamps under extreme angular velocity", () => {
    const { root, head, frontL, frontR, back } = makeSophiaRig();
    const hair = new HairFollowThrough(root);

    const resetClipPose = () => {
      frontL.quaternion.identity();
      frontR.quaternion.identity();
      back.quaternion.identity();
    };

    resetClipPose();
    hair.update(1 / 60);

    for (let i = 0; i < 40; i++) {
      head.rotation.y += 1.4;
      head.rotation.x = Math.sin(i) * 1.2;
      head.position.x = Math.sin(i * 2) * 0.5;
      resetClipPose();
      hair.update(1 / 60);
      for (const state of hair.bones) {
        const spec = HAIR_BONES.find((b) => b.key === state.spec.key)!;
        expect(state.angle.length()).toBeLessThanOrEqual(spec.maxAngle + 1e-6);
        expect(Number.isFinite(state.angle.x)).toBe(true);
        expect(Number.isFinite(state.angle.y)).toBe(true);
        expect(Number.isFinite(state.angle.z)).toBe(true);
      }
    }
  });

  it("is robust to dt spikes, zero dt, negative dt, and NaN/Infinity", () => {
    const { root, head, frontL, frontR, back } = makeSophiaRig();
    const hair = new HairFollowThrough(root);

    const resetClipPose = () => {
      frontL.quaternion.identity();
      frontR.quaternion.identity();
      back.quaternion.identity();
    };

    resetClipPose();
    hair.update(1 / 60);

    head.rotation.y = 0.6;
    resetClipPose();
    hair.update(5.0); // huge spike > HAIR_MAX_DT
    resetClipPose();
    hair.update(0);
    resetClipPose();
    hair.update(-0.5);
    resetClipPose();
    hair.update(Number.NaN);
    resetClipPose();
    hair.update(Number.POSITIVE_INFINITY);

    expect(HAIR_MAX_DT).toBeLessThanOrEqual(0.1);
    for (const state of hair.bones) {
      expect(Number.isFinite(state.angle.x)).toBe(true);
      expect(Number.isFinite(state.angle.y)).toBe(true);
      expect(Number.isFinite(state.angle.z)).toBe(true);
      expect(state.angle.length()).toBeLessThanOrEqual(state.spec.maxAngle + 1e-6);
    }

    hair.reset();
    for (const o of hair.offsetsDeg()) {
      expect(o.max).toBe(0);
    }
  });

  it("is a complete no-op on Oscar (rig without hair bones)", () => {
    const { root, head } = makeOscarRig();
    const hair = new HairFollowThrough(root);
    expect(hair.enabled).toBe(false);
    expect(hair.bones.length).toBe(0);
    expect(hair.offsetsDeg()).toEqual([]);

    const before = head.quaternion.clone();
    hair.update(1 / 60);
    head.rotation.y = 0.8;
    hair.update(1 / 60);
    hair.update(1.5);

    expect(head.rotation.y).toBeCloseTo(0.8, 6);
    expect(hair.offsetsDeg()).toEqual([]);
    expect(before.w).toBeCloseTo(1, 6);
  });
});
