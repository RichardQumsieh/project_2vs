import { describe, expect, it, vi } from "vitest";

vi.mock("expo-audio", () => ({
  createAudioPlayer: vi.fn(),
  createAudioPlaylist: vi.fn(),
  setAudioModeAsync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));

vi.mock("./player-runtime", () => ({
  pauseStudioForExternalSource: vi.fn(),
  registerExternalPlayerHooks: vi.fn(),
}));

import { selectGlobalMiniPlayer, type SharedLocalAudioState } from "./shared-local-audio";

const EMPTY_SHARED: SharedLocalAudioState = {
  key: null,
  source: null,
  title: "",
  artist: "",
  artworkUrl: undefined,
  playing: false,
  buffering: false,
  currentTime: 0,
  duration: 0,
  modalVisible: false,
};

describe("selectGlobalMiniPlayer", () => {
  it("hides when full-screen studio is visible", () => {
    expect(
      selectGlobalMiniPlayer({
        studioVisible: true,
        studioTrack: { id: "1", source: "neural", title: "Grace" },
        studioPlaying: true,
        studioPositionMs: 10_000,
        studioDurationMs: 60_000,
        studioCanNext: true,
        shared: EMPTY_SHARED,
      }),
    ).toBeNull();
  });

  it("shows floating global controls for active YouTube tracks (while visible PiP stays on screen)", () => {
    expect(
      selectGlobalMiniPlayer({
        studioVisible: false,
        studioTrack: { id: "yt1", source: "youtube", title: "Worship Live" },
        studioPlaying: true,
        studioPositionMs: 10_000,
        studioDurationMs: 60_000,
        studioCanNext: true,
        shared: EMPTY_SHARED,
      }),
    ).toMatchObject({
      kind: "studio",
      title: "Worship Live",
      artist: "YouTube",
      playing: true,
      isYoutube: true,
      canNext: true,
      canPrev: true,
    });
  });

  it("shows studio local track when studio is closed", () => {
    expect(
      selectGlobalMiniPlayer({
        studioVisible: false,
        studioTrack: { id: "1", source: "neural", title: "Morning Light", artist: "Sophia" },
        studioPlaying: true,
        studioPositionMs: 12_000,
        studioDurationMs: 120_000,
        studioCanNext: true,
        shared: EMPTY_SHARED,
      }),
    ).toMatchObject({
      kind: "studio",
      title: "Morning Light",
      artist: "Sophia",
      playing: true,
      positionSec: 12,
      durationSec: 120,
      canNext: true,
    });
  });

  it("hides Listen Together mini player while modal is visible, and shows it when minimized", () => {
    const together: SharedLocalAudioState = {
      key: "together:s1",
      source: "together",
      title: "Shared Song",
      artist: "Listen Together",
      playing: true,
      buffering: false,
      currentTime: 25,
      duration: 180,
      modalVisible: true,
    };
    expect(
      selectGlobalMiniPlayer({
        studioVisible: false,
        studioTrack: null,
        studioPlaying: false,
        studioPositionMs: 0,
        studioDurationMs: 0,
        studioCanNext: false,
        shared: together,
      }),
    ).toBeNull();

    expect(
      selectGlobalMiniPlayer({
        studioVisible: false,
        studioTrack: null,
        studioPlaying: false,
        studioPositionMs: 0,
        studioDurationMs: 0,
        studioCanNext: false,
        shared: { ...together, modalVisible: false },
      }),
    ).toMatchObject({
      kind: "together",
      title: "Shared Song",
      playing: true,
      positionSec: 25,
      durationSec: 180,
    });
  });
});
