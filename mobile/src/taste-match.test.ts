import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@preeternal/react-native-cookie-manager", () => ({ default: {} }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }));
import {
  formatTasteReason,
  nextBlendIndex,
  playableBlendTracks,
  scoreBand,
  type BlendTrack,
  blendTrackToTogetherMedia,
} from "./taste-match-api";
import {
  buildTogetherMediaFrame,
  canChangeTogetherMedia,
  togetherMediaKey,
} from "./listen-together-sync";

const dict: Record<string, string> = {
  "tasteMatch.reasonVibe": "You both love {mood} {genre}",
  "tasteMatch.reasonArtists": "Shared artists: {artists}",
  "tasteMatch.reasonSongs": "You both play {songs}",
  "tasteMatch.reasonDifferent": "Different",
  "tasteMatch.listSep": ", ",
  "tasteMatch.listAnd": " and ",
};
const tr = (key: string, vars?: Record<string, string | number>) =>
  (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ""));

function track(partial: Partial<BlendTrack>): BlendTrack {
  return {
    trackKey: "yt:abc",
    dedupeKey: partial.dedupeKey ?? "a::b",
    source: "youtube",
    videoId: "dQw4w9WgXcQ",
    sharedTrackId: null,
    title: "Song",
    artist: "Artist",
    artworkUrl: null,
    durationMs: null,
    from: "a",
    bucket: "discovery",
    lovedBy: [],
    playable: true,
    ...partial,
  };
}

describe("taste match copy", () => {
  it("formats reasons with joined lists", () => {
    expect(formatTasteReason({ kind: "shared_vibe", mood: "Chill", genre: "Worship" }, tr)).toBe("You both love Chill Worship");
    expect(formatTasteReason({ kind: "shared_artists", artists: ["A", "B", "C"] }, tr)).toBe("Shared artists: A, B and C");
    expect(formatTasteReason({ kind: "shared_songs", songs: ["Only"] }, tr)).toBe("You both play Only");
    expect(formatTasteReason({ kind: "different_worlds" }, tr)).toBe("Different");
  });

  it("maps scores to bands", () => {
    expect(scoreBand(90)).toBe("twin");
    expect(scoreBand(70)).toBe("high");
    expect(scoreBand(45)).toBe("mid");
    expect(scoreBand(10)).toBe("low");
  });
});

describe("blend queue", () => {
  it("keeps only playable tracks with an identifier", () => {
    const list = [
      track({ dedupeKey: "1" }),
      track({ dedupeKey: "2", playable: false }),
      track({ dedupeKey: "3", source: "sophia", videoId: null, sharedTrackId: "t1" }),
      track({ dedupeKey: "4", videoId: null }),
    ];
    expect(playableBlendTracks(list).map((t) => t.dedupeKey)).toEqual(["1", "3"]);
    expect(playableBlendTracks(null)).toEqual([]);
  });

  it("advances until the end", () => {
    expect(nextBlendIndex(0, 3)).toBe(1);
    expect(nextBlendIndex(2, 3)).toBeNull();
  });

  it("converts blend tracks to listen-together media", () => {
    expect(blendTrackToTogetherMedia(track({}))).toMatchObject({ kind: "youtube", videoId: "dQw4w9WgXcQ" });
    expect(
      blendTrackToTogetherMedia(track({ source: "sophia", videoId: null, sharedTrackId: "0b6a3a52-6a51-4a8e-9d57-3f0f5d7a1111" })),
    ).toMatchObject({ kind: "generated", trackId: "0b6a3a52-6a51-4a8e-9d57-3f0f5d7a1111" });
    expect(blendTrackToTogetherMedia(track({ source: "device", videoId: null }))).toBeNull();
  });
});

describe("listen together track change", () => {
  it("only the host can change the track", () => {
    expect(canChangeTogetherMedia({ hostUserId: "h" }, "h")).toBe(true);
    expect(canChangeTogetherMedia({ hostUserId: "h" }, "p")).toBe(false);
    expect(canChangeTogetherMedia(null, "h")).toBe(false);
  });

  it("builds a together:media frame and stable media keys", () => {
    const media = { kind: "youtube" as const, videoId: "dQw4w9WgXcQ", title: "T", artist: "A" };
    expect(buildTogetherMediaFrame("s1", media)).toEqual({ type: "together:media", sessionId: "s1", media });
    expect(togetherMediaKey(media)).toBe("yt:dQw4w9WgXcQ");
    expect(togetherMediaKey({ kind: "generated", trackId: "x", title: "T", artist: "A" })).toBe("gen:x");
  });
});
