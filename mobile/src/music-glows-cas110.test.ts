import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-audio", () => ({
  createAudioPlayer: vi.fn(),
  createAudioPlaylist: vi.fn(),
  setAudioModeAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock("./player/player-runtime", () => ({
  pauseStudioForExternalSource: vi.fn(),
  registerExternalPlayerHooks: vi.fn(),
}));

import { selectGlobalMiniPlayer, type SharedLocalAudioState } from "./player/shared-local-audio";
import { DEFAULT_GLOW_DESIGN, glowDurationMs, type GlowItem, type GlowMusic } from "./glows-model";

const read = (name: string) => readFileSync(join(__dirname, name), "utf8");

const EMPTY_SHARED: SharedLocalAudioState = {
  key: null, source: null, title: "", artist: "", artworkUrl: undefined,
  playing: false, buffering: false, currentTime: 0, duration: 0, modalVisible: false,
};

const music = (over: Partial<GlowMusic> = {}): GlowMusic => ({
  source: "generated", trackId: "t", title: "Song", artist: "Sophia", clipStartMs: 0, clipDurationMs: 30_000, placement: "sticker", ...over,
});

const glow = (over: Partial<GlowItem> = {}): GlowItem => ({
  id: "g", authorUserId: "a", kind: "photo", audience: "contacts", design: { ...DEFAULT_GLOW_DESIGN },
  status: "live", media: null, createdAt: new Date().toISOString(), expiresAt: new Date().toISOString(), ...over,
});

describe("music bar X keeps the queue (item 8)", () => {
  it("hides the dismissed studio bar while the queue stays", () => {
    const base = {
      studioVisible: false,
      studioTrack: { id: "1", source: "neural", title: "Morning Light" },
      studioPlaying: false,
      studioPositionMs: 12_000,
      studioDurationMs: 120_000,
      studioCanNext: true,
      shared: EMPTY_SHARED,
    };
    expect(selectGlobalMiniPlayer(base)).toMatchObject({ kind: "studio" });
    expect(selectGlobalMiniPlayer({ ...base, studioBarDismissed: true })).toBeNull();
    expect(selectGlobalMiniPlayer({ ...base, studioTrack: { id: "yt", source: "youtube", title: "Live" }, studioBarDismissed: true })).toBeNull();
  });

  it("X calls dismissPlayerBar, which stops playback without clearing the queue", () => {
    const bar = read("global-mini-player.tsx");
    expect(bar).toContain("void dismissPlayerBar();");
    expect(bar).not.toContain("clearPlayerQueue");
    const runtime = read("player/player-runtime.ts");
    const body = runtime.slice(runtime.indexOf("export async function dismissPlayerBar()"), runtime.indexOf("function revealPlayerBar()"));
    expect(body).toContain("barDismissed = true;");
    expect(body).toContain("setQueuePlaying(snapshot.queue, false)");
    expect(body).not.toContain("clearQueue(");
    expect(body).not.toContain("items: []");
  });

  it("also hides a paused floating YouTube mini video after X", () => {
    expect(read("cozy-studio.tsx")).toContain("pipHidden || player.barDismissed)) return null;");
  });
});

describe("history removal (item 9)", () => {
  it("removes one entry or clears history and persists the change", () => {
    const runtime = read("player/player-runtime.ts");
    const remove = runtime.slice(runtime.indexOf("export function removeHistoryTrack"), runtime.indexOf("export function clearPlayerHistory"));
    expect(remove).toContain("snapshot.history.filter((row) => row.track.id !== trackId)");
    expect(remove).toContain("persistSoon(true)");
    const clear = runtime.slice(runtime.indexOf("export function clearPlayerHistory"), runtime.indexOf("export async function clearPlayerQueue"));
    expect(clear).toContain("history: []");
    expect(clear).not.toContain("liked");
  });

  it("offers remove and clear controls in the History tab", () => {
    const flow = read("studio-library-flow.tsx");
    expect(flow).toContain("onRemoveHistory ? () => setPendingHistoryRemove(entry)");
    expect(flow).toContain("setConfirmClearHistory(true)");
    expect(read("cozy-studio.tsx")).toContain("onClearHistory={() => clearPlayerHistory()}");
  });
});

describe("Glow duration with music (item 13c)", () => {
  it("keeps a photo Glow up for a 30 s music clip", () => {
    const photo = glow({ kind: "photo", design: { ...DEFAULT_GLOW_DESIGN, music: music({ clipDurationMs: 30_000 }) } });
    expect(glowDurationMs(photo)).toBe(30_000);
  });

  it("uses the clip for a 15 s sticker and never goes below the normal photo time", () => {
    expect(glowDurationMs(glow({ design: { ...DEFAULT_GLOW_DESIGN, music: music({ clipDurationMs: 15_000 }) } }))).toBe(15_000);
    expect(glowDurationMs(glow())).toBe(6000);
  });

  it("stretches text Glows with music to the clip, capped at 30 s", () => {
    const text = glow({ kind: "text", design: { ...DEFAULT_GLOW_DESIGN, text: "hello", music: music({ placement: "full", clipDurationMs: 30_000 }) } });
    expect(glowDurationMs(text)).toBe(30_000);
    const long = glow({ kind: "text", design: { ...DEFAULT_GLOW_DESIGN, music: music({ placement: "full", clipDurationMs: 45_000 }) } });
    expect(glowDurationMs(long)).toBe(30_000);
  });

  it("leaves video Glows on their own duration", () => {
    const video = glow({ kind: "video", media: { mime: "video/mp4", durationSec: 8, width: null, height: null, bytes: 1 }, design: { ...DEFAULT_GLOW_DESIGN, music: music() } });
    expect(glowDurationMs(video)).toBe(8000);
  });
});

describe("Glow music presentation (items 10 and 13a/b)", () => {
  it("starts generated Glow music once the stream URL resolves", () => {
    const stage = read("glow-music-stage.tsx");
    expect(stage).toContain("shouldPlayRef.current = active && !paused;");
    expect(stage).toContain("audio.current !== player || !shouldPlayRef.current");
    expect(stage).toContain(".then(startIfWanted)");
    expect(stage).toContain("setIsAudioActiveAsync(true)");
  });

  it("shows music as a sticker in composer and viewer, and picks music from the dock", () => {
    expect(read("glow-music-preview.tsx")).not.toContain('music.placement === "sticker"');
    expect(read("glow-music-stage.tsx")).not.toContain('music.placement === "sticker"');
    const composer = read("glow-composer.tsx");
    expect(composer).toContain("<GlowMusicShareSheet inline visible attach");
    expect(composer).not.toContain('<GlowMusicShareSheet visible={musicSheetOpen}');
  });
});
