import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMosaicCoverArtworks,
  canManagePlaylist,
  canRemovePlaylistItem,
  createPlaylistSchema,
  playlistItemInputSchema,
  reorderPlaylistSchema,
  serializePlaylistForUser,
  sortPlaylistItems,
  validateReorderIds,
  type PlaylistItemRecord,
} from "../src/chat-playlists.js";
import {
  ListenTogetherHub,
  buildShuffleOrder,
  computeNextQueueIndex,
  sanitizeTogetherQueue,
  type TogetherMedia,
  type TogetherQueueState,
} from "../src/listen-together.js";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const CONV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const I1 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const I2 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const I3 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const I4 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4";
const I5 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc5";

test("authorization: who can remove a playlist item", () => {
  // Adder can remove own item
  assert.equal(
    canRemovePlaylistItem({
      userId: U2,
      itemAddedByUserId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "MEMBER",
    }),
    true,
  );
  // Regular member cannot remove another member's item
  assert.equal(
    canRemovePlaylistItem({
      userId: U3,
      itemAddedByUserId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "MEMBER",
    }),
    false,
  );
  // Playlist owner can remove any item
  assert.equal(
    canRemovePlaylistItem({
      userId: U1,
      itemAddedByUserId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "MEMBER",
    }),
    true,
  );
  // Group admin can remove any item
  assert.equal(
    canRemovePlaylistItem({
      userId: U3,
      itemAddedByUserId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "ADMIN",
    }),
    true,
  );
  // Direct chat: non-owner non-adder cannot remove other's item
  assert.equal(
    canRemovePlaylistItem({
      userId: U2,
      itemAddedByUserId: U1,
      playlistCreatedByUserId: U1,
      conversationType: "DIRECT",
      memberRole: "MEMBER",
    }),
    false,
  );
});

test("authorization: who can manage (rename/delete) a playlist", () => {
  assert.equal(
    canManagePlaylist({
      userId: U1,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "MEMBER",
    }),
    true,
  );
  assert.equal(
    canManagePlaylist({
      userId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "MEMBER",
    }),
    false,
  );
  assert.equal(
    canManagePlaylist({
      userId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "GROUP",
      memberRole: "ADMIN",
    }),
    true,
  );
  // Direct chat: either participant can manage
  assert.equal(
    canManagePlaylist({
      userId: U2,
      playlistCreatedByUserId: U1,
      conversationType: "DIRECT",
      memberRole: "MEMBER",
    }),
    true,
  );
});

test("ordering: manual position vs sort by votes", () => {
  const items: PlaylistItemRecord[] = [
    {
      id: I1,
      playlistId: PL,
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      trackId: null,
      title: "First",
      artist: "A",
      artworkUrl: null,
      durationMs: 180_000,
      position: 0,
      addedByUserId: U1,
      createdAt: new Date("2026-12-26T00:00:00Z"),
      voterIds: [U1],
    },
    {
      id: I2,
      playlistId: PL,
      kind: "youtube",
      videoId: "9bZkp7q19f0",
      trackId: null,
      title: "Second",
      artist: "B",
      artworkUrl: null,
      durationMs: 200_000,
      position: 1,
      addedByUserId: U2,
      createdAt: new Date("2026-12-26T00:01:00Z"),
      voterIds: [U1, U2, U3],
    },
    {
      id: I3,
      playlistId: PL,
      kind: "generated",
      videoId: null,
      trackId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      title: "Third",
      artist: "Sophia Studio",
      artworkUrl: "https://cdn.example.com/art3.jpg",
      durationMs: 150_000,
      position: 2,
      addedByUserId: U3,
      createdAt: new Date("2026-12-26T00:02:00Z"),
      voterIds: [U2],
    },
  ];

  const manual = sortPlaylistItems(items, false);
  assert.deepEqual(
    manual.map((i) => i.id),
    [I1, I2, I3],
  );

  const byVotes = sortPlaylistItems(items, true);
  assert.deepEqual(
    byVotes.map((i) => i.id),
    [I2, I1, I3], // I2 has 3 votes; I1 and I3 tie at 1 vote -> position tiebreaker keeps I1 before I3
  );
});

test("reorder validation requires exact permutation of existing item IDs", () => {
  assert.equal(validateReorderIds([I1, I2, I3], [I3, I1, I2]), true);
  assert.equal(validateReorderIds([I1, I2, I3], [I1, I2]), false);
  assert.equal(validateReorderIds([I1, I2, I3], [I1, I1, I2]), false);
  assert.equal(validateReorderIds([I1, I2], [I1, I3]), false);
  assert.equal(reorderPlaylistSchema.safeParse({ itemIds: [I2, I1] }).success, true);
  assert.equal(reorderPlaylistSchema.safeParse({ itemIds: [] }).success, false);
});

test("mosaic cover takes first 4 unique artworks and falls back to YouTube thumbnails", () => {
  const artworks = buildMosaicCoverArtworks([
    { kind: "youtube", videoId: "dQw4w9WgXcQ", artworkUrl: null },
    { kind: "youtube", videoId: "dQw4w9WgXcQ", artworkUrl: null }, // duplicate skipped
    { kind: "youtube", videoId: "9bZkp7q19f0", artworkUrl: null },
    { kind: "generated", videoId: null, artworkUrl: "https://example.com/a.jpg" },
    { kind: "generated", videoId: null, artworkUrl: "https://example.com/b.jpg" },
    { kind: "generated", videoId: null, artworkUrl: "https://example.com/c.jpg" },
  ]);
  assert.equal(artworks.length, 4);
  assert.equal(artworks[0], "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(artworks[1], "https://i.ytimg.com/vi/9bZkp7q19f0/hqdefault.jpg");
  assert.equal(artworks[2], "https://example.com/a.jpg");
  assert.equal(artworks[3], "https://example.com/b.jpg");
});

test("serialization computes votedByMe, voteCount, canRemove, totalDurationMs, and mosaic", () => {
  const serialized = serializePlaylistForUser({
    playlist: {
      id: PL,
      conversationId: CONV,
      name: "Roadtrip Mix",
      description: "Night drive",
      createdByUserId: U1,
      createdBy: { userId: U1, displayName: "Richard" },
      sortByVotes: true,
      createdAt: new Date("2026-12-26T00:00:00Z"),
      updatedAt: new Date("2026-12-26T00:10:00Z"),
      items: [
        {
          id: I1,
          playlistId: PL,
          kind: "youtube",
          videoId: "dQw4w9WgXcQ",
          trackId: null,
          title: "Track One",
          artist: "Artist One",
          artworkUrl: null,
          durationMs: 120_000,
          position: 0,
          addedByUserId: U1,
          addedBy: { userId: U1, displayName: "Richard" },
          createdAt: new Date("2026-12-26T00:01:00Z"),
          voterIds: [],
        },
        {
          id: I2,
          playlistId: PL,
          kind: "youtube",
          videoId: "9bZkp7q19f0",
          trackId: null,
          title: "Track Two",
          artist: "Artist Two",
          artworkUrl: null,
          durationMs: 180_000,
          position: 1,
          addedByUserId: U2,
          addedBy: { userId: U2, username: "sarah" },
          createdAt: new Date("2026-12-26T00:02:00Z"),
          voterIds: [U2, U3],
        },
      ],
    },
    viewerUserId: U2,
    conversationType: "GROUP",
    viewerRole: "MEMBER",
  });

  assert.equal(serialized.trackCount, 2);
  assert.equal(serialized.totalDurationMs, 300_000);
  assert.equal(serialized.canManage, false);
  // Sorted by votes: Track Two comes first
  assert.equal(serialized.items[0].id, I2);
  assert.equal(serialized.items[0].voteCount, 2);
  assert.equal(serialized.items[0].votedByMe, true);
  assert.equal(serialized.items[0].canRemove, true); // U2 added it
  assert.equal(serialized.items[1].id, I1);
  assert.equal(serialized.items[1].votedByMe, false);
  assert.equal(serialized.items[1].canRemove, false); // U1 added it, U2 is MEMBER
  assert.equal(serialized.coverArtworks.length, 2);
});

test("schema validation rejects invalid YouTube ids and non-http artwork URLs", () => {
  assert.equal(
    playlistItemInputSchema.safeParse({
      kind: "youtube",
      videoId: "bad",
      title: "Nope",
    }).success,
    false,
  );
  assert.equal(
    playlistItemInputSchema.safeParse({
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Valid",
      artworkUrl: "javascript:alert(1)",
    }).success,
    false,
  );
  assert.equal(
    createPlaylistSchema.safeParse({
      name: "Worship Favorites",
      initialItem: {
        kind: "youtube",
        videoId: "dQw4w9WgXcQ",
        title: "Valid Song",
      },
    }).success,
    true,
  );
});

test("listen-together queue: auto-advance, repeat (off/all/one), shuffle, and permissions", async () => {
  const tracks: TogetherMedia[] = [
    { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "One", artist: "A", durationMs: 100_000 },
    { kind: "youtube", videoId: "9bZkp7q19f0", title: "Two", artist: "B", durationMs: 120_000 },
    { kind: "youtube", videoId: "3JZ_D3ELwOQ", title: "Three", artist: "C", durationMs: 140_000 },
  ];

  // Pure index computation
  const qOff: TogetherQueueState = { items: tracks, currentIndex: 2, shuffle: false, repeat: "off" };
  assert.equal(computeNextQueueIndex(qOff, "auto"), null);
  assert.equal(computeNextQueueIndex({ ...qOff, repeat: "all" }, "auto"), 0);
  assert.equal(computeNextQueueIndex({ ...qOff, repeat: "one" }, "auto"), 2);
  assert.equal(computeNextQueueIndex({ ...qOff, repeat: "one" }, "next"), null); // manual next advances past repeat-one
  assert.equal(computeNextQueueIndex({ ...qOff, currentIndex: 0, repeat: "all" }, "prev"), 2);

  // Shuffle order starts with currentIndex and contains every index once
  const order = buildShuffleOrder(5, 2, () => 0.4);
  assert.equal(order[0], 2);
  assert.deepEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4]);

  // Hub integration test
  const published: string[] = [];
  let now = 10_000;
  const members = new Set([U1, U2]);
  const hub = new ListenTogetherHub({
    isConversationMember: async (_c, u) => members.has(u),
    getConversationMemberIds: async () => [...members],
    getUserProfile: async (u) => ({ userId: u, displayName: u === U1 ? "Host" : "Guest" }),
    publishToUsers: async (_u, p) => {
      published.push(p);
    },
    now: () => now,
  });

  const queue = sanitizeTogetherQueue({
    playlistId: PL,
    playlistName: "Group Vibes",
    items: tracks,
    currentIndex: 0,
    shuffle: false,
    repeat: "off",
  });
  assert.ok(queue);

  const started = await hub.startSession({
    conversationId: CONV,
    userId: U1,
    media: tracks[0],
    controlMode: "host-only",
    queue,
  });
  assert.equal(started.session.queue?.playlistName, "Group Vibes");
  assert.equal(started.session.media.title, "One");

  // Guest cannot advance in host-only mode
  await assert.rejects(
    () => hub.advanceQueue({ sessionId: started.session.id, userId: U2, direction: "next" }),
    /Only the host/,
  );

  // Host advances to track 2
  now += 5000;
  const afterNext = await hub.advanceQueue({
    sessionId: started.session.id,
    userId: U1,
    direction: "next",
  });
  assert.equal(afterNext.queue?.currentIndex, 1);
  assert.equal(afterNext.media.title, "Two");
  assert.equal(afterNext.playback.positionMs, 0);
  assert.equal(afterNext.playback.playing, true);

  // Enable repeat=all and shuffle
  const afterOpts = await hub.updateQueueOptions({
    sessionId: started.session.id,
    userId: U1,
    shuffle: true,
    repeat: "all",
  });
  assert.equal(afterOpts.queue?.shuffle, true);
  assert.equal(afterOpts.queue?.repeat, "all");
  assert.equal(afterOpts.queue?.shuffleOrder?.[0], 1);

  // Removed member loses access
  members.delete(U2);
  await assert.rejects(
    () => hub.advanceQueue({ sessionId: started.session.id, userId: U2, direction: "next" }),
    /Not a member/,
  );
  assert.ok(published.length >= 3);
});
