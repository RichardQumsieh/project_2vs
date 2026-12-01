import { describe, expect, it } from "vitest";
import { defaultAvatar } from "../../frontend/lib/avatar/config";
import { mobileAvatarGroupMatrix, mobileAvatarPoseAt } from "./avatar-motion";
import { buildMobileAvatar } from "./avatar-model";

describe("mobile avatar motion", () => {
  it("wanders within the stage and articulates its limbs", () => {
    const poses = [0, 900, 2200, 5100, 9400, 13200].map((time) =>
      mobileAvatarPoseAt("roam", time, true),
    );

    expect(new Set(poses.map((pose) => pose.rootX)).size).toBeGreaterThan(3);
    expect(Math.max(...poses.map((pose) => Math.abs(pose.rootX)))).toBeLessThan(0.35);
    expect(poses.some((pose) => Math.abs(pose.legLRotX) > 0.1)).toBe(true);
    expect(poses.some((pose) => Math.abs(pose.armRRotX) > 0.1)).toBe(true);
  });

  it("shapes mouth movement from greeting text and blinks during idle motion", () => {
    const first = mobileAvatarPoseAt("talk", 180, true, "Hello there.");
    const second = mobileAvatarPoseAt("talk", 360, true, "Hello there.");
    const finished = mobileAvatarPoseAt("talk", 2000, true, "Hello there.");
    const arabic = mobileAvatarPoseAt("talk", 180, true, "مرحبا", { word: "مرحبا", elapsedMs: 50 }, true);
    const blink = mobileAvatarPoseAt("idle", 1060, true);

    expect(first.mouthOpen).toBeGreaterThan(0);
    expect(second.mouthOpen).not.toBe(first.mouthOpen);
    expect(finished.mouthOpen).toBe(0);
    expect(arabic.mouthOpen).toBeGreaterThan(0);
    expect(blink.eyeBlink).toBeGreaterThan(0.8);
  });

  it("returns articulated transforms for the mobile-only limbs", () => {
    const model = buildMobileAvatar(defaultAvatar());
    const pose = mobileAvatarPoseAt("roam", 1200, true);

    expect(mobileAvatarGroupMatrix("legL", pose, model)).not.toEqual(
      mobileAvatarGroupMatrix("legR", pose, model),
    );
    expect(mobileAvatarGroupMatrix("eyes", pose, model)).not.toEqual(
      mobileAvatarGroupMatrix("head", pose, model),
    );
  });
});
