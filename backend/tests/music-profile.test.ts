import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateTopArtists,
  aggregateTopSongs,
  batchPlaysSchema,
  buildTrackKey,
  buildWeeklyRecap,
  buildYearlyRecap,
  canViewMusicProfile,
  computeListeningStreak,
  computeTasteSummary,
  inferGenreAndMood,
  isDuplicatePlay,
  isNowPlayingLive,
  isYearlyRecapAvailable,
  isoWeekKey,
  nowPlayingSchema,
  parseIsoWeekKey,
  pinSongSchema,
  previousCompletedWeekBounds,
  shouldCountPlay,
  updateMusicProfileSettingsSchema,
  type PlayRecord,
} from "../src/music-profile.js";

test("shouldCountPlay enforces 30s or 50% of short tracks with 5s floor", () => {
  // Standard 3-minute song: needs 30s
  assert.equal(shouldCountPlay(29_999, 180_000), false);
  assert.equal(shouldCountPlay(30_000, 180_000), true);

  // Short 24s clip: 50% = 12s
  assert.equal(shouldCountPlay(11_000, 24_000), false);
  assert.equal(shouldCountPlay(12_000, 24_000), true);

  // Very short 6s clip: floor is 5s
  assert.equal(shouldCountPlay(4_999, 6_000), false);
  assert.equal(shouldCountPlay(5_000, 6_000), true);

  // Unknown duration: requires 30s
  assert.equal(shouldCountPlay(25_000, null), false);
  assert.equal(shouldCountPlay(30_000, null), true);
  assert.equal(shouldCountPlay(30_000, undefined), true);
});

test("isDuplicatePlay deduplicates by clientEventId and 60s trackKey window", () => {
  const base = new Date("2026-12-20T10:00:00.000Z");
  const existing = [
    { trackKey: "yt:abc123", playedAt: base, clientEventId: "evt-1" },
  ];

  // Exact clientEventId retry even hours later
  assert.equal(
    isDuplicatePlay(
      { trackKey: "yt:abc123", playedAt: new Date("2026-12-20T12:00:00.000Z"), clientEventId: "evt-1" },
      existing,
    ),
    true,
  );

  // Same track within 60s
  assert.equal(
    isDuplicatePlay(
      { trackKey: "yt:abc123", playedAt: new Date("2026-12-20T10:00:45.000Z"), clientEventId: "evt-2" },
      existing,
    ),
    true,
  );

  // Same track after 61s is allowed (re-listen)
  assert.equal(
    isDuplicatePlay(
      { trackKey: "yt:abc123", playedAt: new Date("2026-12-20T10:01:01.000Z"), clientEventId: "evt-3" },
      existing,
    ),
    false,
  );

  // Different track within 60s is allowed
  assert.equal(
    isDuplicatePlay(
      { trackKey: "yt:xyz999", playedAt: new Date("2026-12-20T10:00:15.000Z"), clientEventId: "evt-4" },
      existing,
    ),
    false,
  );
});

test("buildTrackKey produces canonical keys across surfaces", () => {
  assert.equal(
    buildTrackKey({ source: "youtube", videoId: "dQw4w9WgXcQ", title: "Song", artist: "Artist" }),
    "yt:dQw4w9WgXcQ",
  );
  assert.equal(
    buildTrackKey({ source: "sophia", sharedTrackId: "trk-42", title: "My Beat", artist: "Sophia Studio" }),
    "sophia:trk-42",
  );
  assert.equal(
    buildTrackKey({ source: "device", title: "  Evening   Sky ", artist: "  Nadia " }),
    "device:evening sky::nadia",
  );
});

test("canViewMusicProfile enforces everyone, contacts, only_me, self, and blocks", () => {
  assert.deepEqual(
    canViewMusicProfile({ visibility: "only_me", relation: "self", blocked: false }),
    { visible: true },
  );
  assert.deepEqual(
    canViewMusicProfile({ visibility: "everyone", relation: "stranger", blocked: false }),
    { visible: true },
  );
  assert.deepEqual(
    canViewMusicProfile({ visibility: "everyone", relation: "contact", blocked: true }),
    { visible: false, reason: "blocked" },
  );
  assert.deepEqual(
    canViewMusicProfile({ visibility: "contacts", relation: "contact", blocked: false }),
    { visible: true },
  );
  assert.deepEqual(
    canViewMusicProfile({ visibility: "contacts", relation: "stranger", blocked: false }),
    { visible: false, reason: "contacts_only" },
  );
  assert.deepEqual(
    canViewMusicProfile({ visibility: "only_me", relation: "contact", blocked: false }),
    { visible: false, reason: "private" },
  );
});

test("isNowPlayingLive expires stale tracks after 6 minutes", () => {
  const now = new Date("2026-12-26T10:00:00.000Z");
  assert.equal(isNowPlayingLive(new Date("2026-12-26T09:56:00.000Z"), now), true);
  assert.equal(isNowPlayingLive(new Date("2026-12-26T09:53:59.000Z"), now), false);
  assert.equal(isNowPlayingLive(null, now), false);
});

test("computeListeningStreak calculates current, longest, and active days", () => {
  const now = new Date("2026-12-26T12:00:00.000Z");
  const dates = [
    // Older 4-day streak
    new Date("2026-12-01T08:00:00.000Z"),
    new Date("2026-12-02T09:00:00.000Z"),
    new Date("2026-12-03T10:00:00.000Z"),
    new Date("2026-12-04T11:00:00.000Z"),
    // Gap, then current 3-day streak ending today (with multiple plays on same day)
    new Date("2026-12-24T10:00:00.000Z"),
    new Date("2026-12-25T10:00:00.000Z"),
    new Date("2026-12-25T22:00:00.000Z"),
    new Date("2026-12-26T09:00:00.000Z"),
  ];
  const streak = computeListeningStreak(dates, now);
  assert.equal(streak.currentDays, 3);
  assert.equal(streak.longestDays, 4);
  assert.equal(streak.activeDays, 7);

  // Broken streak when last play was 2 days ago
  const stale = computeListeningStreak([new Date("2026-12-23T10:00:00.000Z"), new Date("2026-12-24T10:00:00.000Z")], now);
  assert.equal(stale.currentDays, 0);
  assert.equal(stale.longestDays, 2);
});

test("taste inference and top songs/artists aggregation work from metadata", () => {
  const plays: PlayRecord[] = [
    {
      trackKey: "yt:w1",
      source: "youtube",
      surface: "studio",
      videoId: "w1",
      title: "Goodness of God (Worship)",
      artist: "Bethel Music",
      playedMs: 210_000,
      playedAt: new Date("2026-12-20T10:00:00.000Z"),
    },
    {
      trackKey: "yt:w1",
      source: "youtube",
      surface: "listen_together",
      videoId: "w1",
      title: "Goodness of God (Worship)",
      artist: "Bethel Music",
      playedMs: 200_000,
      playedAt: new Date("2026-12-21T10:00:00.000Z"),
    },
    {
      trackKey: "yt:a1",
      source: "youtube",
      surface: "chat_card",
      videoId: "a1",
      title: "Kifak Inta - Fairuz",
      artist: "Fairuz",
      playedMs: 180_000,
      playedAt: new Date("2026-12-22T10:00:00.000Z"),
    },
    {
      trackKey: "sophia:s1",
      source: "sophia",
      surface: "studio",
      sharedTrackId: "s1",
      title: "Midnight Rain",
      artist: "Sophia Studio",
      genre: "Lo-Fi & Chill",
      mood: "Night Drive",
      playedMs: 150_000,
      playedAt: new Date("2026-12-23T10:00:00.000Z"),
    },
  ];

  assert.equal(inferGenreAndMood(plays[0]!).genre, "Worship");
  assert.equal(inferGenreAndMood(plays[2]!).genre, "Arabic");
  assert.equal(inferGenreAndMood(plays[3]!).mood, "Night Drive");

  const topSongs = aggregateTopSongs(plays, 5);
  assert.equal(topSongs[0]?.trackKey, "yt:w1");
  assert.equal(topSongs[0]?.playCount, 2);
  assert.equal(topSongs[0]?.totalPlayedMs, 410_000);

  const topArtists = aggregateTopArtists(plays, 5);
  assert.equal(topArtists[0]?.artist, "Bethel Music");
  assert.equal(topArtists[0]?.playCount, 2);

  const taste = computeTasteSummary(plays);
  assert.equal(taste.genres[0]?.label, "Worship");
  assert.equal(taste.genres[0]?.percent, 50);
  assert.ok(taste.topVibe);
});

test("weekly and yearly recaps compute availability, first song, and Q1-Q4 taste evolution", () => {
  // Dec 1 unlocks current year; Nov 30 does not
  assert.equal(isYearlyRecapAvailable(2026, new Date("2026-11-30T23:59:59.000Z")), false);
  assert.equal(isYearlyRecapAvailable(2026, new Date("2026-12-01T00:00:00.000Z")), true);
  assert.equal(isYearlyRecapAvailable(2025, new Date("2026-03-10T00:00:00.000Z")), true);

  // ISO week helpers
  const monday = new Date("2026-12-21T09:00:00.000Z");
  const prev = previousCompletedWeekBounds(monday);
  assert.equal(prev.weekKey, isoWeekKey(prev.start));
  const parsed = parseIsoWeekKey(prev.weekKey);
  assert.ok(parsed);
  assert.equal(parsed!.start.toISOString(), prev.start.toISOString());

  const yearPlays: PlayRecord[] = [
    {
      trackKey: "yt:first",
      source: "youtube",
      surface: "studio",
      title: "Morning Piano Prelude",
      artist: "Ludovico",
      playedMs: 180_000,
      playedAt: new Date("2026-01-05T08:00:00.000Z"),
    },
    {
      trackKey: "yt:q2",
      source: "youtube",
      surface: "studio",
      title: "Summer Pop Anthem",
      artist: "Dua Lipa",
      playedMs: 240_000,
      playedAt: new Date("2026-05-12T14:00:00.000Z"),
    },
    {
      trackKey: "yt:q4",
      source: "youtube",
      surface: "chat_card",
      title: "Peaceful Worship Hymn",
      artist: "Elevation Worship",
      playedMs: 300_000,
      playedAt: new Date("2026-12-18T19:00:00.000Z"),
    },
  ];

  const weekly = buildWeeklyRecap({
    weekKey: "2026-W51",
    start: new Date("2026-12-14T00:00:00.000Z"),
    end: new Date("2026-12-20T23:59:59.999Z"),
    plays: [yearPlays[2]!],
    allTimeDates: yearPlays.map((p) => p.playedAt),
    mostSharedFriend: { userId: "u2", username: "sara", displayName: "Sara", avatarUrl: null, shareCount: 4 },
    totalShares: 4,
    now: new Date("2026-12-21T09:00:00.000Z"),
  });
  assert.equal(weekly.totalPlays, 1);
  assert.equal(weekly.totalMinutes, 5);
  assert.equal(weekly.mostSharedFriend?.username, "sara");
  assert.equal(weekly.peakDay, "Friday");

  const yearly = buildYearlyRecap({
    year: 2026,
    plays: yearPlays,
    mostSharedFriend: { userId: "u2", username: "sara", displayName: "Sara", avatarUrl: null, shareCount: 12 },
    totalShares: 15,
    now: new Date("2026-12-26T10:00:00.000Z"),
  });
  assert.equal(yearly.totalPlays, 3);
  assert.equal(yearly.totalMinutes, 12);
  assert.equal(yearly.firstSongOfYear?.title, "Morning Piano Prelude");
  assert.equal(yearly.tasteEvolution.length, 4);
  assert.equal(yearly.tasteEvolution[0]?.quarter, "Q1");
  assert.equal(yearly.tasteEvolution[0]?.topGenre, "Classical & Piano");
  assert.equal(yearly.tasteEvolution[1]?.quarter, "Q2");
  assert.equal(yearly.tasteEvolution[1]?.topGenre, "Pop");
  assert.equal(yearly.tasteEvolution[3]?.quarter, "Q4");
  assert.equal(yearly.tasteEvolution[3]?.topGenre, "Worship");
});

test("Zod schemas validate play batches, settings, pin, and now playing", () => {
  assert.equal(
    batchPlaysSchema.safeParse({
      plays: [
        {
          clientEventId: "c1",
          source: "youtube",
          surface: "studio",
          videoId: "dQw4w9WgXcQ",
          title: "Track",
          artist: "Artist",
          playedMs: 45_000,
          durationMs: 180_000,
        },
      ],
    }).success,
    true,
  );
  assert.equal(batchPlaysSchema.safeParse({ plays: [] }).success, false);
  assert.equal(updateMusicProfileSettingsSchema.safeParse({ profileVisibility: "contacts", historyPaused: true }).success, true);
  assert.equal(updateMusicProfileSettingsSchema.safeParse({ profileVisibility: "public" }).success, false);
  assert.equal(pinSongSchema.safeParse({ source: "youtube", videoId: "abc", title: "My Jam", artist: "A", note: "On repeat" }).success, true);
  assert.equal(nowPlayingSchema.safeParse({ playing: false }).success, true);
});
