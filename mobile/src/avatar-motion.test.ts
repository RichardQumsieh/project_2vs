import { describe, expect, it } from "vitest";
import {
  createMotion,
  directiveFromSentiment,
  knownClipCount,
  parseSophiaActions,
  registerProceduralAction,
  speechAmplitude,
  speechChannel,
  stepMotion,
  unregisterProceduralAction,
} from "./avatar-motion";

const RIG_BONES = [
  "mixamorig:Head", "headfront", "mixamorig:Neck", "mixamorig:RightArm", "mixamorig:Hips",
];

describe("avatar motion", () => {
  it("addresses every shipped clip and accepts procedural kinds with no new file", () => {
    expect(knownClipCount()).toBeGreaterThan(6);
    const actions = parseSophiaActions([
      { clip: "dance", emotion: "happy", intensity: 2 },
      { clip: "Shake_It_Off_Dance", procedural: [{ kind: "bow", intensity: 0.4 }] },
      { gesture: "not-real", lookAt: "camera" },
    ]);
    expect(actions[0]?.clip).toBe("dance");
    expect(actions[0]?.intensity).toBe(1);
    expect(actions[1]?.clip).toBe("dance");
    expect(actions[1]?.procedural[0]?.kind).toBe("bow");
    expect(actions).toHaveLength(3);
    expect(speechChannel(RIG_BONES, [])).toBe("head");
    expect(speechChannel(RIG_BONES, ["jawOpen"])).toBe("morph");
    expect(speechChannel(["mixamorig:Jaw"], [])).toBe("jaw-bone");
  });

  it("crosses toward a point, nods, blinks, and speaks louder on vowels", () => {
    const directive = directiveFromSentiment("come here");
    let motion = createMotion([{ ...directive, moveTo: { x: 0.4, z: 0 } }], 0);
    let frame = stepMotion(motion, { dt: 0.5, nowMs: 500 }).frame;
    expect(frame.clip).toBe("Walking");
    expect(frame.positionX).toBeGreaterThan(0);
    expect(frame.facingYaw).not.toBe(0);
    motion = createMotion([directiveFromSentiment("yes please")], 0);
    frame = stepMotion(motion, { dt: 0.1, nowMs: 200 }).frame;
    const head = frame.offsets.find((offset) => offset.bone === "mixamorig:Head");
    expect(head?.pitch).not.toBe(0);

    motion = createMotion([directiveFromSentiment("hello")], 0);
    frame = stepMotion(motion, { dt: 0.016, nowMs: 3300 }).frame;
    expect(frame.blink).toBe(1);

    const vowel = speechAmplitude("a", 40, 200);
    const gap = speechAmplitude(" ", 40, 200);
    expect(vowel).toBeGreaterThan(gap);

    registerProceduralAction("bow", () => [{ bone: "mixamorig:Spine1", pitch: 0.2, yaw: 0, roll: 0 }]);
    motion = createMotion(parseSophiaActions([{ clip: "idle", procedural: [{ kind: "bow" }, { kind: "spin" }] }]), 0);
    frame = stepMotion(motion, { dt: 0.1, nowMs: 100 }).frame;
    expect(frame.offsets.some((offset) => offset.bone === "mixamorig:Spine1" && offset.pitch > 0)).toBe(true);
    expect(frame.ignoredProcedural).toEqual(["spin"]);
    unregisterProceduralAction("bow");
  });

  it("returns to idle after a one-shot instead of locking the clip", () => {
    let motion = createMotion([directiveFromSentiment("hop")], 0);
    const early = stepMotion(motion, { dt: 0.1, nowMs: 100 }).frame;
    expect(early.clip).toBe("happy_jump_m");
    motion = stepMotion(motion, { dt: 0.1, nowMs: 100 }).state;
    const later = stepMotion(motion, { dt: 0.1, nowMs: 3000 }).frame;
    expect(later.clip).toBe("Idle_9");
  });
});
