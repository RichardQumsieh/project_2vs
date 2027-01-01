import { describe, expect, it } from "vitest";
import {
  audioLevelsFromStats,
  buildGroupTiles,
  groupGridLayout,
  isSpeaking,
  mediaPermissionProblem,
  mergePeople,
  meshVideoCaps,
  nextAudioRoute,
  parseAudioRoutes,
  parseIds,
  parsePeople,
  resolveCallAvatar,
  shouldRestartIce,
} from "./group-call-logic";

describe("group call grid", () => {
  it("lays out 1 to 8 tiles", () => {
    expect(groupGridLayout(1)).toEqual({ columns: 1, rows: 1 });
    expect(groupGridLayout(2)).toEqual({ columns: 1, rows: 2 });
    expect(groupGridLayout(4)).toEqual({ columns: 2, rows: 2 });
    expect(groupGridLayout(6)).toEqual({ columns: 2, rows: 3 });
    expect(groupGridLayout(8)).toEqual({ columns: 2, rows: 4 });
    expect(groupGridLayout(12)).toEqual({ columns: 2, rows: 4 });
  });
});

describe("mesh bandwidth caps", () => {
  it("lowers each upload as more peers join", () => {
    const one = meshVideoCaps(1);
    const three = meshVideoCaps(3);
    const seven = meshVideoCaps(7);
    expect(one.maxBitrate).toBeGreaterThan(three.maxBitrate);
    expect(three.maxBitrate).toBeGreaterThan(seven.maxBitrate);
    expect(seven.maxBitrate * 7).toBeLessThanOrEqual(1_500_000);
    expect(seven.scaleResolutionDownBy).toBeGreaterThan(1);
  });
});

describe("permissions", () => {
  it("maps denied permissions honestly", () => {
    expect(mediaPermissionProblem({ mode: "video", error: { name: "SecurityError", message: "Permission denied." } })).toBe("both");
    expect(mediaPermissionProblem({ mode: "audio", error: { message: "Permission denied." } })).toBe("microphone");
    expect(mediaPermissionProblem({ mode: "video", hasAudio: true, hasVideo: false })).toBe("camera");
    expect(mediaPermissionProblem({ mode: "audio", hasAudio: false })).toBe("microphone");
    expect(mediaPermissionProblem({ mode: "video", hasAudio: true, hasVideo: true })).toBeNull();
  });
});

describe("audio routes", () => {
  it("cycles speaker, bluetooth and earpiece", () => {
    expect(nextAudioRoute("SPEAKER_PHONE", ["BLUETOOTH", "SPEAKER_PHONE"], "audio")).toBe("BLUETOOTH");
    expect(nextAudioRoute("BLUETOOTH", ["BLUETOOTH"], "audio")).toBe("EARPIECE");
    expect(nextAudioRoute("EARPIECE", [], "audio")).toBe("SPEAKER_PHONE");
    expect(nextAudioRoute("SPEAKER_PHONE", [], "audio")).toBe("EARPIECE");
  });

  it("reads InCallManager route lists", () => {
    expect(parseAudioRoutes({ availableAudioDeviceList: '["BLUETOOTH","SPEAKER_PHONE"]', selectedAudioDevice: "SPEAKER_PHONE" })).toEqual(["BLUETOOTH", "SPEAKER_PHONE"]);
    expect(parseAudioRoutes("nope")).toEqual([]);
  });
});

describe("roster helpers", () => {
  it("parses people and ids safely", () => {
    expect(parsePeople([{ id: "a", username: "ann", displayName: "Ann", avatarUrl: "/a.png" }, { id: "a" }, null])).toEqual([
      { id: "a", username: "ann", displayName: "Ann", avatarUrl: "/a.png" },
    ]);
    expect(parseIds(["a", "a", 3, "b"])).toEqual(["a", "b"]);
    expect(parseIds(undefined)).toBeNull();
  });

  it("keeps known photos when merging", () => {
    const merged = mergePeople(
      [{ id: "a", username: "ann", displayName: "Ann", avatarUrl: "/a.png" }],
      [{ id: "a", username: "", displayName: null, avatarUrl: null }, { id: "b", username: "bob", displayName: null }],
    );
    expect(merged[0]?.avatarUrl).toBe("/a.png");
    expect(merged[0]?.displayName).toBe("Ann");
    expect(merged).toHaveLength(2);
  });

  it("resolves profile photo urls", () => {
    expect(resolveCallAvatar("/avatars/a.png", "https://api.example.com/")).toBe("https://api.example.com/avatars/a.png");
    expect(resolveCallAvatar("https://cdn.example.com/a.png", "https://api.example.com")).toBe("https://cdn.example.com/a.png");
    expect(resolveCallAvatar("http://insecure/a.png", "https://api.example.com")).toBeNull();
    expect(resolveCallAvatar(null, "https://api.example.com")).toBeNull();
  });
});

describe("tiles", () => {
  it("puts yourself first and marks ringing invitees", () => {
    const tiles = buildGroupTiles({
      selfId: "me",
      participants: [
        { id: "me", username: "me", displayName: "Me" },
        { id: "a", username: "ann", displayName: "Ann", avatarUrl: "/a.png" },
        { id: "b", username: "bob", displayName: null },
      ],
      joinedIds: ["me", "a"],
      streams: [{ id: "a", url: "stream-a" }],
      localUrl: "local",
      selfMuted: true,
      selfCameraOff: false,
      peerMedia: { a: { muted: true, cameraOff: true } },
      speakingIds: ["me", "a"],
      ringing: true,
    });
    expect(tiles.map((tile) => tile.id)).toEqual(["me", "a", "b"]);
    expect(tiles[0]).toMatchObject({ self: true, muted: true, speaking: false });
    expect(tiles[1]).toMatchObject({ url: "stream-a", muted: true, cameraOff: true, speaking: false });
    expect(tiles[2]).toMatchObject({ ringing: true });
  });
});

describe("ice and speaking", () => {
  it("picks one restart side", () => {
    expect(shouldRestartIce("a", "b")).toBe(true);
    expect(shouldRestartIce("b", "a")).toBe(false);
  });

  it("reads audio levels", () => {
    const levels = audioLevelsFromStats([
      { type: "inbound-rtp", kind: "audio", audioLevel: 0.2 },
      { type: "media-source", kind: "audio", audioLevel: 0.01 },
    ]);
    expect(levels).toEqual({ inbound: 0.2, outbound: 0.01 });
    expect(isSpeaking(levels.inbound)).toBe(true);
    expect(isSpeaking(levels.outbound)).toBe(false);
  });
});
