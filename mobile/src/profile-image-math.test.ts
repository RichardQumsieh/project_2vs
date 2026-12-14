import { describe, expect, it } from "vitest";
import { base64Bytes, profileCropRect, profileResize } from "./profile-image-math";
import { getMyProfile, publishMyProfile, resetMyProfile, subscribeMyProfile } from "./profile-store";

describe("profile photo framing", () => {
  it("centre-crops to a square avatar", () => {
    expect(profileCropRect(4000, 3000, "avatar")).toEqual({ originX: 500, originY: 0, width: 3000, height: 3000 });
    expect(profileCropRect(1080, 1920, "avatar")).toEqual({ originX: 0, originY: 420, width: 1080, height: 1080 });
    expect(profileCropRect(800, 800, "avatar")).toEqual({ originX: 0, originY: 0, width: 800, height: 800 });
  });

  it("centre-crops to a 3:1 cover", () => {
    expect(profileCropRect(3000, 2000, "cover")).toEqual({ originX: 0, originY: 500, width: 3000, height: 1000 });
    expect(profileCropRect(4000, 1000, "cover")).toEqual({ originX: 500, originY: 0, width: 3000, height: 1000 });
  });

  it("resizes down to the target and never upscales", () => {
    expect(profileResize(3000, 3000, "avatar")).toEqual({ width: 512, height: 512 });
    expect(profileResize(300, 300, "avatar")).toEqual({ width: 300, height: 300 });
    expect(profileResize(3000, 1000, "cover")).toEqual({ width: 1500, height: 500 });
  });

  it("measures base64 payloads", () => {
    expect(base64Bytes("QUJD")).toBe(3);
    expect(base64Bytes("QUI=")).toBe(2);
    expect(base64Bytes("QQ==")).toBe(1);
  });
});

describe("my profile store", () => {
  it("merges updates and notifies listeners", () => {
    resetMyProfile();
    const seen: string[] = [];
    const stop = subscribeMyProfile((profile) => seen.push(profile.status?.text ?? "-"));
    publishMyProfile({ id: "u1", username: "ada", displayName: "Ada", avatarUrl: null });
    publishMyProfile({ id: "u1", username: "ada", displayName: "Ada", avatarUrl: null, status: { text: "Focusing", emoji: "🎧", expiresAt: null } });
    stop();
    publishMyProfile({ id: "u1", username: "ada", displayName: "Ada L.", avatarUrl: null });
    expect(seen).toEqual(["-", "Focusing"]);
    expect(getMyProfile()?.displayName).toBe("Ada L.");
    expect(getMyProfile()?.status?.text).toBe("Focusing");
    // A different account replaces, never merges.
    publishMyProfile({ id: "u2", username: "bea", displayName: null, avatarUrl: null });
    expect(getMyProfile()?.status).toBeUndefined();
  });
});
