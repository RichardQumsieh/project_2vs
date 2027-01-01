import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("expo-media-library", () => ({
  AssetField: { MEDIA_TYPE: "mediaType" },
  MediaType: { AUDIO: "audio" },
  Query: class {},
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
}));
vi.mock("./app-lock", () => ({ withExternalActivity: (work: () => Promise<unknown>) => work() }));

import { audioPermissionGranted, shouldRequestAudioPermission } from "./device-library";
import { BeatClock, isLoopWrap } from "./player/beat-clock";
import { sceneTapShouldToggle } from "./studio-gestures";
import { TransportTimeline } from "./player/transport-timeline";

const read = (name: string) => readFileSync(join(__dirname, name), "utf8");

describe("library open keeps music playing", () => {
  it("treats granted and limited access as allowed", () => {
    expect(audioPermissionGranted({ granted: true })).toBe(true);
    expect(audioPermissionGranted({ granted: false, accessPrivileges: "limited" })).toBe(true);
    expect(audioPermissionGranted({ granted: false, accessPrivileges: "none" })).toBe(false);
    expect(audioPermissionGranted(null)).toBe(false);
  });

  it("never asks again when access is already granted", () => {
    expect(shouldRequestAudioPermission({ granted: true }, false)).toBe(false);
    expect(shouldRequestAudioPermission({ accessPrivileges: "all" }, false)).toBe(false);
  });

  it("asks once per session when access is missing, and not after a permanent refusal", () => {
    expect(shouldRequestAudioPermission({ granted: false, canAskAgain: true }, false)).toBe(true);
    expect(shouldRequestAudioPermission({ granted: false, canAskAgain: true }, true)).toBe(false);
    expect(shouldRequestAudioPermission({ granted: false, canAskAgain: false }, false)).toBe(false);
  });

  it("checks the permission status before requesting it", () => {
    const src = read("device-library.ts");
    const body = src.slice(src.indexOf("export async function listDeviceAudio"));
    expect(body.indexOf("getPermissionsAsync")).toBeGreaterThan(-1);
    expect(body.indexOf("getPermissionsAsync")).toBeLessThan(body.indexOf("requestDeviceAudioPermission()"));
  });

  it("blocks the room tap while a sheet is open and guards rail presses", () => {
    expect(sceneTapShouldToggle({ dx: 0, dy: 0, durationMs: 0, sheetOpen: true })).toBe(false);
    expect(sceneTapShouldToggle({ dx: 0, dy: 0, durationMs: 0, sheetOpen: false })).toBe(true);
    const stage = read("photo-room-stage.tsx");
    expect(stage).toContain("sceneTapShouldToggle");
    expect(stage).toContain("sheetOpen: tapBlockedRef.current");
    const studio = read("cozy-studio.tsx");
    expect(studio).toContain("tapBlocked={flow !== \"none\" || focus}");
    expect(studio).toContain("Date.now() - railPressAt.current < 600");
    expect(studio).toContain("ensureBackgroundAudioMode()");
  });
});

describe("queue confirmation and back to queue", () => {
  it("shows the queue toast above the sheets with a View queue action", () => {
    const studio = read("cozy-studio.tsx");
    expect(studio).toContain("showNotice(t(\"studio.addedToQueue\", { title: track.title }), true)");
    expect(studio).toContain("t(\"studio.viewQueue\")");
    expect(studio).toContain("zIndex: 120");
    const sheet = read("studio-glass-sheet.tsx");
    expect(sheet).toContain("zIndex: 40");
  });

  it("offers a back button to the queue in Library and Search", () => {
    expect(read("studio-library-flow.tsx")).toContain("onBack={onBack}");
    expect(read("studio-search-flow.tsx")).toContain("onBack={onBack}");
    const studio = read("cozy-studio.tsx");
    expect(studio).toContain("onAddFromLibrary={() => { setReturnToQueue(true); setFlow(\"library\"); }}");
    expect(studio).toContain("onAddFromYoutube={() => { setReturnToQueue(true); setFlow(\"search\"); }}");
  });
});

describe("beat sync on repeat / loop", () => {
  it("recognises a loop wrap from near the end back to near the start", () => {
    expect(isLoopWrap(179_000, 200, 180_000)).toBe(true);
    expect(isLoopWrap(2_600, 100, 2_800)).toBe(true);
    expect(isLoopWrap(90_000, 200, 180_000)).toBe(false);
    expect(isLoopWrap(null, 0, 180_000)).toBe(false);
    expect(isLoopWrap(179_000, 200, 0)).toBe(false);
  });

  it("snaps straight back to the start on a loop wrap and keeps the duration", () => {
    const clock = new BeatClock();
    clock.reset(0, 180_000, true, 0);
    let now = 0;
    for (let pos = 0; pos <= 179_500; pos += 500) {
      now += 500;
      clock.report(pos, 180_000, "playing", now);
    }
    const before = clock.snapshot().seekSeq;
    now += 500;
    clock.report(150, 180_000, "playing", now);
    const snap = clock.snapshot();
    expect(snap.positionMs).toBeLessThan(1_000);
    expect(snap.durationMs).toBe(180_000);
    expect(snap.seekSeq).toBe(before + 1);
    expect(clock.position(now)).toBeLessThan(1_000);
    // Keeps following forward from the start.
    now += 500;
    clock.report(650, 180_000, "playing", now);
    expect(clock.position(now)).toBeLessThan(2_000);
    expect(clock.snapshot().durationMs).toBe(180_000);
  });

  it("still ignores a stale backwards tick in the middle of a track", () => {
    const clock = new BeatClock();
    clock.reset(0, 180_000, true, 0);
    let now = 0;
    for (let pos = 0; pos <= 60_000; pos += 500) {
      now += 500;
      clock.report(pos, 180_000, "playing", now);
    }
    now += 500;
    clock.report(55_000, 180_000, "playing", now);
    expect(clock.position(now)).toBeGreaterThan(59_000);
  });

  it("keeps the known duration when the same track restarts for repeat-one", () => {
    const runtime = read("player/player-runtime.ts");
    expect(runtime).toContain("const sameTrack = track.id === lastTrackId;");
    expect(runtime).toContain("resetClock(resume, knownDurationMs, autoplay);");
  });

  it("lets the transport label step back on a short loop wrap", () => {
    const snap = vi.fn();
    const timeline = new TransportTimeline({ snap, settle: vi.fn(), glide: vi.fn(), correct: vi.fn() });
    const base = { durationMs: 2800, playing: true, seekSeq: 1, started: true };
    timeline.update({ ...base, positionMs: 2700, at: 0 }, 0);
    const result = timeline.update({ ...base, positionMs: 100, at: 200, seekSeq: 2 }, 200);
    expect(result.labelMs).toBe(100);
    expect(result.snapped).toBe(true);
    expect(snap).toHaveBeenLastCalledWith(100 / 2800);
  });
});

describe("generate similar chip", () => {
  it("has a pill background for light and dark mode", () => {
    const panel = read("studio-now-playing-panel.tsx");
    expect(panel).toContain("styles.similarChip");
    expect(panel).toContain("similarChip: { alignSelf: \"center\"");
  });
});
