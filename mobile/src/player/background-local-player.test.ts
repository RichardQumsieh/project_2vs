import { describe, expect, it, vi } from "vitest";

vi.mock("expo-audio", () => ({
  createAudioPlayer: vi.fn(),
  createAudioPlaylist: vi.fn(),
  setAudioModeAsync: vi.fn().mockResolvedValue(undefined),
}));

import {
  CURRENT_SLOT,
  PREVIOUS_RESTART_SEC,
  SENTINEL_NEXT,
  SENTINEL_PREVIOUS,
  classifyTrackChange,
  detectTrackWrapEnd,
  lockScreenOptionsForQueue,
  previousShouldRestart,
  remoteCommandForIndex,
  trackToLockScreenMetadata,
} from "./background-local-player";

describe("background-local-player", () => {
  it("maps sentinel indices to remote commands", () => {
    expect(remoteCommandForIndex(SENTINEL_PREVIOUS)).toBe("previous");
    expect(remoteCommandForIndex(SENTINEL_NEXT)).toBe("next");
    expect(remoteCommandForIndex(CURRENT_SLOT)).toBeNull();
    expect(remoteCommandForIndex(99)).toBeNull();
  });

  it("ignores programmatic re-centring until CURRENT_SLOT arrives", () => {
    expect(classifyTrackChange(SENTINEL_PREVIOUS, true)).toEqual({ command: null, programmaticDone: false });
    expect(classifyTrackChange(CURRENT_SLOT, true)).toEqual({ command: null, programmaticDone: true });
    expect(classifyTrackChange(SENTINEL_NEXT, false)).toEqual({ command: "next", programmaticDone: false });
    expect(classifyTrackChange(SENTINEL_PREVIOUS, false)).toEqual({ command: "previous", programmaticDone: false });
  });

  it("restarts on previous after 3s or at queue index 0", () => {
    expect(previousShouldRestart(PREVIOUS_RESTART_SEC + 0.5, 2)).toBe(true);
    expect(previousShouldRestart(1, 0)).toBe(true);
    expect(previousShouldRestart(1, 2)).toBe(false);
  });

  it("detects natural track end from didJustFinish or loop-single wrap-around", () => {
    expect(detectTrackWrapEnd(10, 10, 120, true)).toBe(true);
    expect(detectTrackWrapEnd(119.5, 0.1, 120, false)).toBe(true);
    expect(detectTrackWrapEnd(45, 45.25, 120, false)).toBe(false);
    expect(detectTrackWrapEnd(0.9, 0.05, 1.0, false)).toBe(false);
  });

  it("maps track metadata and queue skip controls for lock screen", () => {
    expect(
      trackToLockScreenMetadata({ title: "Grace", artist: "Sophia", artworkUrl: "https://example.com/a.jpg" }),
    ).toEqual({
      title: "Grace",
      artist: "Sophia",
      albumTitle: "Sophia Studio",
      artworkUrl: "https://example.com/a.jpg",
    });

    expect(lockScreenOptionsForQueue({ items: [{} as never], orderPos: 0, repeat: "off" }, true)).toEqual({
      showNextTrack: false,
      showPreviousTrack: false,
      showSeekForward: true,
      showSeekBackward: true,
    });

    expect(lockScreenOptionsForQueue({ items: [{} as never, {} as never], orderPos: 0, repeat: "off" }, true)).toEqual({
      showNextTrack: true,
      showPreviousTrack: true,
      showSeekForward: true,
      showSeekBackward: true,
    });

    expect(lockScreenOptionsForQueue({ items: [{} as never, {} as never], orderPos: 0, repeat: "off" }, false)).toEqual({
      showNextTrack: false,
      showPreviousTrack: false,
      showSeekForward: true,
      showSeekBackward: true,
    });
  });
});
