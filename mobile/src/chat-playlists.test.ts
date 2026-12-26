import { describe, expect, it } from "vitest";
import {
  encodePlaylistPayload,
  isPlaylistPayload,
  parsePlaylistPayload,
} from "../../frontend/lib/playlist-payload";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import {
  computeSoloNextIndex,
  formatPlaylistDuration,
  formatTrackDuration,
  playlistToTogetherQueue,
  reorderItemsLocally,
  type ChatPlaylist,
  type ChatPlaylistItem,
} from "./chat-playlists-logic";

const sampleItem = (id: string, pos: number, videoId: string): ChatPlaylistItem => ({
  id,
  playlistId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  kind: "youtube",
  videoId,
  title: `Song ${pos + 1}`,
  artist: "Artist",
  artworkUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  durationMs: 185_000,
  position: pos,
  addedByUserId: "11111111-1111-4111-8111-111111111111",
  addedByName: "Richard",
  createdAt: "2026-12-26T00:00:00.000Z",
  voteCount: pos,
  votedByMe: false,
  canRemove: true,
});

describe("playlist chat payload", () => {
  it("encodes, parses, and previews PM1PL cards", () => {
    const encoded = encodePlaylistPayload({
      playlistId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Late Night Worship",
      trackCount: 7,
      coverArtworks: [
        "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        "javascript:alert(1)",
        "https://i.ytimg.com/vi/9bZkp7q19f0/hqdefault.jpg",
      ],
      creatorName: "Richard",
    });
    expect(isPlaylistPayload(encoded)).toBe(true);
    const parsed = parsePlaylistPayload(encoded);
    expect(parsed).toEqual({
      v: 1,
      playlistId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Late Night Worship",
      trackCount: 7,
      coverArtworks: [
        "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        "https://i.ytimg.com/vi/9bZkp7q19f0/hqdefault.jpg",
      ],
      creatorName: "Richard",
    });
    expect(messagePreviewText(encoded)).toBe("🎶 Late Night Worship (7)");
  });

  it("rejects malformed playlist payloads", () => {
    expect(parsePlaylistPayload("hello")).toBeNull();
    expect(parsePlaylistPayload("PM1PL:{bad")).toBeNull();
    expect(parsePlaylistPayload('PM1PL:{"playlistId":""}')).toBeNull();
  });
});

describe("mobile playlist helpers", () => {
  it("reorders items locally and re-indexes positions", () => {
    const items = [
      sampleItem("i1", 0, "dQw4w9WgXcQ"),
      sampleItem("i2", 1, "9bZkp7q19f0"),
      sampleItem("i3", 2, "3JZ_D3ELwOQ"),
    ];
    const moved = reorderItemsLocally(items, 2, 0);
    expect(moved.map((i) => i.id)).toEqual(["i3", "i1", "i2"]);
    expect(moved.map((i) => i.position)).toEqual([0, 1, 2]);
  });

  it("converts a playlist to a TogetherQueueState", () => {
    const playlist: ChatPlaylist = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      conversationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Roadtrip",
      createdByUserId: "11111111-1111-4111-8111-111111111111",
      createdByName: "Richard",
      sortByVotes: false,
      trackCount: 2,
      totalDurationMs: 370_000,
      coverArtworks: [],
      canManage: true,
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
      items: [
        sampleItem("i1", 0, "dQw4w9WgXcQ"),
        sampleItem("i2", 1, "9bZkp7q19f0"),
      ],
    };
    const queue = playlistToTogetherQueue(playlist, { startIndex: 1, shuffle: true, repeat: "all" });
    expect(queue).not.toBeNull();
    expect(queue?.playlistName).toBe("Roadtrip");
    expect(queue?.currentIndex).toBe(1);
    expect(queue?.shuffle).toBe(true);
    expect(queue?.repeat).toBe("all");
    expect(queue?.items.length).toBe(2);
  });

  it("computes solo next/prev/auto indices with repeat modes", () => {
    expect(computeSoloNextIndex({ length: 3, currentIndex: 2, shuffle: false, repeat: "off", direction: "auto" })).toBeNull();
    expect(computeSoloNextIndex({ length: 3, currentIndex: 2, shuffle: false, repeat: "all", direction: "auto" })).toBe(0);
    expect(computeSoloNextIndex({ length: 3, currentIndex: 1, shuffle: false, repeat: "one", direction: "auto" })).toBe(1);
    expect(computeSoloNextIndex({ length: 3, currentIndex: 0, shuffle: false, repeat: "all", direction: "prev" })).toBe(2);
  });

  it("formats track and playlist durations cleanly", () => {
    expect(formatTrackDuration(185_000)).toBe("3:05");
    expect(formatPlaylistDuration(3_720_000)).toBe("1h 2m");
    expect(formatPlaylistDuration(125_000)).toBe("2m 05s");
  });
});
