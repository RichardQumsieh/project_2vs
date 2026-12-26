import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  encodeMusicPayload,
  messagePreviewText,
  musicPayloadPrefix,
  parseChatPayload,
} from "../../frontend/lib/chat-payload";
import {
  requestOpenMusicInStudio,
  subscribeOpenMusicInStudio,
  takePendingMusicTrack,
} from "./music-share-nav";

// Avoid loading native expo-file-system / expo-secure-store in Node vitest
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("@preeternal/react-native-cookie-manager", () => ({ default: {} }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

const {
  isShareableTrack,
  mimeForAudioUri,
  resolveMusicStreamUrl,
  shareableMusicChats,
  trackFromMusicPayload,
} = await import("./music-share");

describe("chat music payload encoding and parsing", () => {
  it("round-trips a generated Sophia Studio track with note and metadata", () => {
    const trackId = "11111111-2222-4333-8444-555555555555";
    const encoded = encodeMusicPayload({
      kind: "generated",
      trackId,
      title: "Velvet Rain",
      artist: "Sophia Studio",
      durationMs: 30000,
      genre: "rnb",
      bpm: 84,
      key: "C minor",
      note: "Made this for you",
    });
    expect(encoded.startsWith(musicPayloadPrefix)).toBe(true);
    const parsed = parseChatPayload(encoded);
    expect(parsed.type).toBe("music");
    if (parsed.type === "music" && parsed.kind === "generated") {
      expect(parsed.trackId).toBe(trackId);
      expect(parsed.title).toBe("Velvet Rain");
      expect(parsed.note).toBe("Made this for you");
      expect(parsed.bpm).toBe(84);
    }
    expect(messagePreviewText(encoded)).toBe("🎵 Velvet Rain — Sophia Studio");
  });

  it("round-trips a YouTube track and rejects invalid video IDs", () => {
    const encoded = encodeMusicPayload({
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Nocturne in E-flat",
      artist: "Classical Piano",
      channel: "Classical Piano",
      artworkUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      durationMs: 245000,
    });
    const parsed = parseChatPayload(encoded);
    expect(parsed.type).toBe("music");
    if (parsed.type === "music" && parsed.kind === "youtube") {
      expect(parsed.videoId).toBe("dQw4w9WgXcQ");
      expect(parsed.channel).toBe("Classical Piano");
    }
    expect(messagePreviewText(encoded)).toBe("🎵 Nocturne in E-flat — Classical Piano");

    expect(() =>
      encodeMusicPayload({
        kind: "youtube",
        videoId: "not-a-valid-video-id",
        title: "Bad",
        artist: "Bad",
      }),
    ).toThrow();
  });

  it("falls back safely when malformed PM1MUS payload is received", () => {
    const parsed = parseChatPayload(`${musicPayloadPrefix}{"kind":"youtube","videoId":"bad"}`);
    expect(parsed).toEqual({ type: "text", text: "" });
  });
});

describe("music-share helpers and studio bridge", () => {
  it("identifies shareable YouTube and neural tracks accurately", () => {
    expect(
      isShareableTrack({
        id: "yt:1",
        source: "youtube",
        title: "Song",
        artist: "Artist",
        videoId: "dQw4w9WgXcQ",
      }),
    ).toBe(true);
    expect(
      isShareableTrack({
        id: "yt:bad",
        source: "youtube",
        title: "Song",
        artist: "Artist",
        videoId: "short",
      }),
    ).toBe(false);
    expect(
      isShareableTrack({
        id: "neural:1",
        source: "neural",
        title: "AI Track",
        artist: "Sophia",
        uri: "file:///tmp/track.mp3",
      }),
    ).toBe(true);
    expect(
      isShareableTrack({
        id: "device:1",
        source: "device",
        title: "Local",
        artist: "Me",
        uri: "file:///tmp/local.mp3",
      }),
    ).toBe(false);
  });

  it("resolves stream URLs, MIME types, and maps payloads to PlayerTrack", () => {
    expect(resolveMusicStreamUrl("https://cdn.example.com/a.mp3")).toBe("https://cdn.example.com/a.mp3");
    expect(resolveMusicStreamUrl("/music/tracks/1/stream?token=x")).toContain("/music/tracks/1/stream?token=x");
    expect(mimeForAudioUri("file:///song.wav")).toBe("audio/wav");
    expect(mimeForAudioUri("file:///song.m4a")).toBe("audio/mp4");
    expect(mimeForAudioUri("file:///song.mp3")).toBe("audio/mpeg");

    const ytTrack = trackFromMusicPayload({
      type: "music",
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Midnight Jazz",
      artist: "Jazz Club",
    });
    expect(ytTrack.source).toBe("youtube");
    expect(ytTrack.artworkUrl).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

    const genTrack = trackFromMusicPayload(
      {
        type: "music",
        kind: "generated",
        trackId: "11111111-2222-4333-8444-555555555555",
        title: "Velvet Rain",
        artist: "Sophia Studio",
      },
      "https://api.sophia-build.com/music/tracks/1/stream?token=abc",
    );
    expect(genTrack.source).toBe("neural");
    expect(genTrack.uri).toBe("https://api.sophia-build.com/music/tracks/1/stream?token=abc");
  });

  it("lists direct and group chats sorted by recency", () => {
    const chats = shareableMusicChats([
      { id: "g1", type: "GROUP", title: "Group", updatedAt: "2026-12-26T00:00:00Z" } as never,
      { id: "d1", type: "DIRECT", peer: { id: "u1", username: "a" }, updatedAt: "2026-12-25T00:00:00Z" } as never,
      { id: "d2", type: "DIRECT", peer: { id: "u2", username: "b" }, updatedAt: "2026-12-24T00:00:00Z" } as never,
      { id: "d3", type: "DIRECT", peer: { id: "u3", username: "c" }, requestStatus: "declined", updatedAt: "2026-12-27T00:00:00Z" } as never,
    ]);
    expect(chats.map((c) => c.id)).toEqual(["g1", "d1", "d2"]);
  });

  it("delivers Open-in-Studio requests via music-share-nav", () => {
    const seen: string[] = [];
    const unsub = subscribeOpenMusicInStudio((track) => seen.push(track.title));
    requestOpenMusicInStudio({
      id: "yt:dQw4w9WgXcQ",
      source: "youtube",
      title: "Cinema",
      artist: "Studio",
      videoId: "dQw4w9WgXcQ",
    });
    expect(seen).toEqual(["Cinema"]);
    expect(takePendingMusicTrack()?.title).toBe("Cinema");
    expect(takePendingMusicTrack()).toBeNull();
    unsub();
  });

  it("uses withTiming and never uses withSpring in music-share-sheet.tsx", () => {
    const src = readFileSync(resolve(__dirname, "music-share-sheet.tsx"), "utf8");
    expect(src).toContain("withTiming");
    expect(src).not.toContain("withSpring");
  });
});
