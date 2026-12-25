/**
 * Presence harness: drives the real AvatarRuntime on the shipped GLB and checks
 * that her face stays on the camera, no joint breaks its limits, and hands only
 * go above her head while waving or celebrating.
 */
import { describe, expect, it } from "vitest";
import { normalizeDirective, type MotionBeat } from "./avatar-motion";
import { runScenario, type FrameSample, type ScenarioStep } from "./avatar-test-harness";

const GAZE_LIMIT_DEG = 15;

function beatTrack(cues: Array<{ gesture: string; at: number; duration: number; intensity?: number; count?: number }>) {
  return (tMs: number): MotionBeat[] => cues
    .filter((cue) => tMs > cue.at && tMs < cue.at + cue.duration)
    .map((cue) => ({ gesture: cue.gesture, phase: (tMs - cue.at) / cue.duration, intensity: cue.intensity ?? 0.8, count: cue.count }));
}

const talking = (tMs: number) => ({ amplitude: 0.45 + 0.4 * Math.abs(Math.sin(tMs / 90)), emphasis: Math.max(0, Math.sin(tMs / 400)) });

const SCENARIOS: Record<string, { step: ScenarioStep; seconds: number }> = {
  idle: {
    seconds: 8,
    step: {
      directives: [normalizeDirective({ clip: "idle" })],
      // Orbit, push-in and a sideways truck like the camera director.
      camera: (t) => ({
        orbit: t > 3000 && t < 6000 ? Math.sin(((t - 3000) / 3000) * Math.PI) * 0.24 : 0,
        zoom: t > 1500 && t < 3000 ? 0.8 : 1,
        truckX: t > 6000 ? 0.2 * Math.sin(((t - 6000) / 2000) * Math.PI) : 0,
      }),
    },
  },
  talk: {
    seconds: 9,
    step: {
      directives: [normalizeDirective({ clip: "talk", emotion: "happy" })],
      speech: talking,
      beats: beatTrack([
        { gesture: "open-palms", at: 300, duration: 1600 },
        { gesture: "count", at: 2200, duration: 1800, count: 3 },
        { gesture: "nod", at: 4200, duration: 900 },
        { gesture: "lean-in", at: 5200, duration: 1500 },
        { gesture: "shrug", at: 6900, duration: 1200 },
        { gesture: "point", at: 8100, duration: 800 },
      ]),
    },
  },
  wave: {
    seconds: 7,
    step: {
      directives: [normalizeDirective({ clip: "idle", gesture: "wave", emotion: "happy", intensity: 0.8 })],
      beats: beatTrack([
        { gesture: "wave", at: 2000, duration: 1800 },
        { gesture: "celebrate", at: 4400, duration: 1600 },
      ]),
    },
  },
  waveClip: { seconds: 5, step: { directives: [normalizeDirective({ clip: "wave" })] } },
  walk: { seconds: 5, step: { directives: [normalizeDirective({ clip: "walk", moveTo: { x: 0.5, z: 0.15 }, intensity: 0.6 })] } },
  walkSideways: { seconds: 5, step: { directives: [normalizeDirective({ clip: "walk", moveTo: { x: -0.55, z: 0 }, intensity: 0.5 })] } },
  walkBack: { seconds: 5, step: { directives: [normalizeDirective({ clip: "walk", moveTo: { x: 0.1, z: -0.5 }, intensity: 0.5 })] } },
  run: { seconds: 4, step: { directives: [normalizeDirective({ clip: "run", moveTo: { x: 0.5, z: 0.4 }, intensity: 0.95 })] } },
  think: { seconds: 12, step: { directives: [normalizeDirective({ clip: "think", emotion: "thinking" })] } },
  listen: { seconds: 8, step: { directives: [normalizeDirective({ clip: "listen", emotion: "curious" })] } },
  sad: { seconds: 9, step: { directives: [normalizeDirective({ clip: "sad", emotion: "sad" })] } },
};

/**
 * A greeting bow lowers the head and turns the body a little on purpose, so
 * frames where a bow is playing or crossfading (plus the 600 ms it takes to
 * ease back) may look or face away from the camera.
 */
const BOW = /bow/i;
function bowing(samples: FrameSample[]) {
  const out = new Set<number>();
  let lastBow = -Infinity;
  samples.forEach((sample, index) => {
    const bow = sample.context === "greet" && (BOW.test(sample.playing) || (sample.fadingFrom !== null && BOW.test(sample.fadingFrom)));
    if (bow) lastBow = sample.tMs;
    if (bow || sample.tMs - lastBow < 600) out.add(index);
  });
  return out;
}

/** Frames that may look away: an intended glance, plus the 500 ms it takes to come back. */
function exempt(samples: FrameSample[]) {
  const out = new Set<number>();
  let lastGlance = -Infinity;
  samples.forEach((sample, index) => {
    if (sample.glancing) lastGlance = sample.tMs;
    if (sample.glancing || sample.tMs - lastGlance < 500) out.add(index);
  });
  return out;
}

describe("avatar presence on the shipped GLB", () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    it(`${name}: eyes on the camera, joints inside limits, hands down unless waving`, async () => {
      const { samples } = await runScenario(scenario.step, scenario.seconds);
      const bows = bowing(samples);
      const skip = new Set([...exempt(samples), ...bows]);
      const gazeMisses = samples.filter((sample, index) => !skip.has(index) && sample.gazeErrorDeg > GAZE_LIMIT_DEG);
      const limits = samples.flatMap((sample) => sample.limitViolations.map((violation) => `${sample.tMs.toFixed(0)}ms ${violation}`));
      const raised = samples.filter((sample, index) => sample.handsAboveHead && !sample.raisedAllowed && !bows.has(index));
      const worst = Math.max(...samples.filter((_, index) => !skip.has(index)).map((sample) => sample.gazeErrorDeg));
      expect(gazeMisses.map((sample) => `${sample.tMs.toFixed(0)}ms ${sample.clip} ${sample.gazeErrorDeg.toFixed(1)}°`).slice(0, 5), `worst ${worst.toFixed(1)}°`).toEqual([]);
      expect(limits.slice(0, 5)).toEqual([]);
      expect(raised.map((sample) => `${sample.tMs.toFixed(0)}ms ${sample.clip} head ${sample.headY.toFixed(2)} hands ${sample.leftHandY.toFixed(2)}/${sample.rightHandY.toFixed(2)}`).slice(0, 5)).toEqual([]);
      // Head never folds: it stays near standing eye height on every frame.
      // ...except during a greeting bow, which bends forward on purpose.
      expect(Math.min(...samples.filter((_, index) => !bows.has(index)).map((sample) => sample.headY))).toBeGreaterThan(1.3);
    }, 60_000);
  }

  it("glances away only while thinking, and comes back", async () => {
    const think = await runScenario(SCENARIOS.think!.step, 12);
    expect(think.samples.some((sample) => sample.glancing)).toBe(true);
    const tail = think.samples.filter((sample) => !sample.glancing).at(-1)!;
    expect(tail.gazeErrorDeg).toBeLessThan(GAZE_LIMIT_DEG);
    const idle = await runScenario(SCENARIOS.idle!.step, 6);
    expect(idle.samples.some((sample) => sample.glancing)).toBe(false);
  }, 60_000);

  it("plays idle by default and turns back to face the camera after a walk", async () => {
    const idle = await runScenario({ directives: [] }, 1);
    expect(idle.samples[0]?.clip).toBe("Idle_9");
    const walk = await runScenario(SCENARIOS.walkSideways!.step, 5);
    const moving = walk.samples.filter((sample) => sample.clip === "Walking");
    expect(moving.length).toBeGreaterThan(10);
    // Turned toward travel (cheated toward camera), never fully side-on.
    const turned = Math.min(...moving.map((sample) => sample.headingDeg));
    expect(turned).toBeLessThan(-25);
    expect(turned).toBeGreaterThan(-70);
    const last = walk.samples.at(-1)!;
    expect(last.clip).not.toBe("Walking");
    // A greeting bow right after the walk may still be easing back to square.
    if (!bowing(walk.samples).has(walk.samples.length - 1)) expect(Math.abs(last.headingDeg)).toBeLessThan(5);
    expect(last.positionX).toBeLessThan(-0.45);
    const back = await runScenario(SCENARIOS.walkBack!.step, 5);
    expect(back.samples.some((sample) => sample.clip === "Walk_Backward")).toBe(true);
    // Walking backwards keeps her squared to the camera.
    const backBows = bowing(back.samples);
    expect(Math.max(...back.samples.filter((_, index) => !backBows.has(index)).map((sample) => Math.abs(sample.headingDeg)))).toBeLessThan(15);
  }, 60_000);
});

describe("pose layer", () => {
  it("never accumulates offsets, even on tracks the mixer leaves untouched", async () => {
    const { loadAvatar } = await import("./avatar-test-harness");
    const { AvatarRig } = await import("./avatar-pose");
    const { AnimationMixer, Quaternion } = await import("three");
    const { model, animations } = await loadAvatar();
    const rig = new AvatarRig(model);
    const mixer = new AnimationMixer(model);
    mixer.clipAction(animations.find((clip) => clip.name === "Idle_9")!).play();
    const offset = [{ bone: "mixamorigSpine2", pitch: 0.05, yaw: 0, roll: 0 }];
    for (let frame = 0; frame < 300; frame += 1) {
      rig.restoreBase();
      mixer.update(1 / 60);
      rig.captureBase();
      const clipPose = rig.deviation("mixamorigSpine2", new Quaternion());
      rig.applyOffsets(offset);
      const now = rig.deviation("mixamorigSpine2", new Quaternion());
      // Always exactly the 0.05 rad offset on top of this frame's clip pose: nothing integrates.
      expect(now.angleTo(clipPose)).toBeCloseTo(0.05, 4);
    }
  });

  it("maps character-space offsets onto Mixamo bones the documented way", async () => {
    const { loadAvatar } = await import("./avatar-test-harness");
    const { AvatarRig } = await import("./avatar-pose");
    const { Vector3 } = await import("three");
    const { model } = await loadAvatar();
    const rig = new AvatarRig(model);
    const hand = (name: string) => rig.get(name)!.getWorldPosition(new Vector3());
    const restRight = hand("mixamorigRightHand");
    const restLeft = hand("mixamorigLeftHand");
    rig.applyOffsets([
      { bone: "mixamorigRightArm", pitch: 0, yaw: 0, roll: -1.2 },
      { bone: "mixamorigLeftArm", pitch: -1.2, yaw: 0, roll: 0 },
    ]);
    model.updateMatrixWorld(true);
    const right = hand("mixamorigRightHand");
    const left = hand("mixamorigLeftHand");
    // Right arm roll − lifts it out to her right (−x) and up.
    expect(right.x).toBeLessThan(restRight.x - 0.1);
    expect(right.y).toBeGreaterThan(restRight.y + 0.2);
    // Left arm pitch − raises it forward (+z, toward the camera).
    expect(left.z).toBeGreaterThan(restLeft.z + 0.2);
    expect(left.y).toBeGreaterThan(restLeft.y + 0.15);
  });

  it("clamps a runaway head to its anatomical limit", async () => {
    const { loadAvatar } = await import("./avatar-test-harness");
    const { AvatarRig } = await import("./avatar-pose");
    const { Euler, Quaternion } = await import("three");
    const { model } = await loadAvatar();
    const rig = new AvatarRig(model);
    rig.applyOffsets([{ bone: "mixamorigHead", pitch: -2.5, yaw: 0, roll: 0 }]);
    expect(rig.clampToLimits()).toBeGreaterThan(0);
    const euler = new Euler().setFromQuaternion(rig.deviation("mixamorigHead", new Quaternion()), "YXZ");
    expect(euler.x).toBeGreaterThanOrEqual(-45 * Math.PI / 180 - 1e-3);
  });
});
