import assert from "node:assert/strict";
import test from "node:test";
import type { PlayRecord } from "../src/music-profile.js";
import {
  blendIsStale,
  buildGroupBlend,
  buildPairBlend,
  buildTasteVector,
  canMatchMusicProfile,
  computeGroupMatch,
  computeTasteMatch,
  cosineSimilarity,
  recencyWeight,
  similarityToScore,
} from "../src/taste-match.js";

const NOW = new Date("2026-12-23T12:00:00.000Z"); // Wednesday, ISO week 2026-W52

let seq = 0;
function play(
  title: string,
  artist: string,
  opts: { daysAgo?: number; videoId?: string; genre?: string; mood?: string; source?: string; sharedTrackId?: string } = {},
): PlayRecord {
  seq += 1;
  const videoId = opts.videoId ?? `vid${String(seq).padStart(8, "0")}`.slice(0, 11);
  const source = opts.source ?? "youtube";
  return {
    trackKey: source === "youtube" ? `yt:${videoId}` : `sophia:${opts.sharedTrackId ?? seq}`,
    source,
    surface: "studio",
    videoId: source === "youtube" ? videoId : null,
    sharedTrackId: opts.sharedTrackId ?? null,
    title,
    artist,
    artworkUrl: null,
    genre: opts.genre ?? null,
    mood: opts.mood ?? null,
    durationMs: 200_000,
    playedMs: 180_000,
    playedAt: new Date(NOW.getTime() - (opts.daysAgo ?? 1) * 86_400_000),
  };
}

function repeat(p: PlayRecord, n: number): PlayRecord[] {
  return Array.from({ length: n }, (_, i) => ({ ...p, playedAt: new Date(p.playedAt.getTime() - i * 3_600_000) }));
}

const worship = (n: string, artist = "Hillsong Worship") => play(`${n} worship`, artist, { genre: "Worship", mood: "Uplifting" });

test("cosine similarity basics", () => {
  assert.equal(cosineSimilarity(new Map(), new Map([["a", 1]])), null);
  assert.equal(cosineSimilarity(new Map([["a", 1]]), new Map([["b", 1]])), 0);
  assert.ok(Math.abs((cosineSimilarity(new Map([["a", 2]]), new Map([["a", 5]])) ?? 0) - 1) < 1e-9);
});

test("recency decay halves weight every half-life", () => {
  const recent = recencyWeight(NOW, NOW);
  const old = recencyWeight(new Date(NOW.getTime() - 21 * 86_400_000), NOW);
  assert.equal(recent, 1);
  assert.ok(Math.abs(old - 0.5) < 1e-9);
});

test("identical taste scores 100 and symmetric", () => {
  const lib = [
    ...repeat(worship("Oceans"), 3),
    ...repeat(play("Blinding Lights", "The Weeknd"), 2),
    ...repeat(play("Levitating", "Dua Lipa"), 2),
    ...repeat(play("Nightcall", "Kavinsky"), 2),
  ];
  const m = computeTasteMatch(lib, lib.map((p) => ({ ...p })), NOW);
  assert.equal(m.status, "ready");
  if (m.status === "ready") assert.equal(m.score, 100);
  const a = computeTasteMatch(lib, lib.slice(0, 8), NOW);
  const b = computeTasteMatch(lib.slice(0, 8), lib, NOW);
  if (a.status === "ready" && b.status === "ready") assert.equal(a.score, b.score);
});

test("disjoint taste scores low and reports different worlds", () => {
  const a = [
    ...repeat(worship("Goodness"), 3),
    ...repeat(worship("King of Kings"), 3),
    ...repeat(worship("Holy Forever"), 3),
    ...repeat(worship("Gratitude"), 3),
  ];
  const b = [
    ...repeat(play("Trap Queen", "Fetty Wap", { genre: "Hip-Hop & R&B", mood: "Energetic" }), 3),
    ...repeat(play("Sicko Mode", "Travis Scott", { genre: "Hip-Hop & R&B", mood: "Energetic" }), 3),
    ...repeat(play("Rockstar", "Post Malone", { genre: "Hip-Hop & R&B", mood: "Energetic" }), 3),
    ...repeat(play("God's Plan", "Drake", { genre: "Hip-Hop & R&B", mood: "Energetic" }), 3),
  ];
  const m = computeTasteMatch(a, b, NOW);
  assert.equal(m.status, "ready");
  if (m.status === "ready") {
    assert.ok(m.score < 20, `expected low score, got ${m.score}`);
    assert.equal(m.reasons[0]?.kind, "different_worlds");
  }
});

test("overlapping taste yields shared reasons (vibe, artists, songs)", () => {
  const sharedSong = worship("What A Beautiful Name");
  const a = [
    ...repeat(sharedSong, 3),
    ...repeat(worship("Oceans"), 3),
    ...repeat(play("Perfect", "Ed Sheeran", { genre: "Pop", mood: "Emotional" }), 2),
    ...repeat(play("Shivers", "Ed Sheeran", { genre: "Pop", mood: "Emotional" }), 2),
  ];
  const b = [
    ...repeat({ ...sharedSong }, 2),
    ...repeat(worship("So Will I", "Hillsong Worship"), 3),
    ...repeat(play("Photograph", "Ed Sheeran", { genre: "Pop", mood: "Emotional" }), 3),
    ...repeat(play("Castle on the Hill", "Ed Sheeran", { genre: "Pop", mood: "Emotional" }), 2),
  ];
  const m = computeTasteMatch(a, b, NOW);
  assert.equal(m.status, "ready");
  if (m.status !== "ready") return;
  assert.ok(m.score >= 50, `expected decent score, got ${m.score}`);
  assert.ok(m.reasons.length >= 2 && m.reasons.length <= 3);
  const kinds = m.reasons.map((r) => r.kind);
  assert.ok(kinds.includes("shared_artists"));
  const artists = m.reasons.find((r) => r.kind === "shared_artists");
  if (artists && artists.kind === "shared_artists") {
    assert.ok(artists.artists.some((x) => /hillsong|ed sheeran/i.test(x)));
  }
});

test("recent listening weighs more than old listening", () => {
  const old = { daysAgo: 150 };
  const vecOld = buildTasteVector([play("A", "Artist A", old)], NOW);
  const vecNew = buildTasteVector([play("A", "Artist A", { daysAgo: 0 })], NOW);
  assert.ok((vecNew.artists.get("artist a") ?? 0) > (vecOld.artists.get("artist a") ?? 0) * 10);
  // Plays older than the lookback window are ignored.
  const ancient = buildTasteVector([play("A", "Artist A", { daysAgo: 400 })], NOW);
  assert.equal(ancient.plays, 0);
});

test("cold start: too little history returns insufficient instead of a number", () => {
  const rich = [
    ...repeat(worship("One"), 3),
    ...repeat(worship("Two"), 3),
    ...repeat(play("Three", "X"), 3),
    ...repeat(play("Four", "Y"), 3),
  ];
  const tiny = [play("One", "Z"), play("Two", "Z")];
  const m1 = computeTasteMatch(tiny, rich, NOW);
  assert.deepEqual(m1, { status: "insufficient", missing: "you" });
  const m2 = computeTasteMatch(rich, tiny, NOW);
  assert.deepEqual(m2, { status: "insufficient", missing: "them" });
  const m3 = computeTasteMatch([], [], NOW);
  assert.deepEqual(m3, { status: "insufficient", missing: "both" });
  // Many plays of too few unique tracks is also cold.
  const loopy = [...repeat(play("Same", "S"), 20)];
  assert.equal(computeTasteMatch(loopy, rich, NOW).status, "insufficient");
});

test("score mapping is monotonic and bounded", () => {
  assert.equal(similarityToScore(0), 0);
  assert.equal(similarityToScore(1), 100);
  assert.equal(similarityToScore(2), 100);
  assert.ok(similarityToScore(0.3) < similarityToScore(0.6));
});

test("privacy: blocks, only_me, contacts-only, paused history", () => {
  const base = { blockedEitherWay: false, historyPaused: false } as const;
  assert.equal(canMatchMusicProfile({ ...base, visibility: "everyone", relation: "stranger" }), true);
  assert.equal(canMatchMusicProfile({ ...base, visibility: "contacts", relation: "stranger" }), false);
  assert.equal(canMatchMusicProfile({ ...base, visibility: "contacts", relation: "contact" }), true);
  assert.equal(canMatchMusicProfile({ ...base, visibility: "only_me", relation: "contact" }), false);
  assert.equal(canMatchMusicProfile({ ...base, visibility: "everyone", relation: "contact", blockedEitherWay: true }), false);
  assert.equal(canMatchMusicProfile({ ...base, visibility: "everyone", relation: "contact", historyPaused: true }), false);
  // You can always match against yourself.
  assert.equal(
    canMatchMusicProfile({ visibility: "only_me", relation: "self", blockedEitherWay: false, historyPaused: true }),
    true,
  );
});

function library(prefix: string, artist: string, count: number): PlayRecord[] {
  const out: PlayRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(...repeat(play(`${prefix} song ${i}`, artist), Math.max(1, count - i)));
  }
  return out;
}

test("pair blend is fair, deduped, and mixes discoveries with shared favorites", () => {
  const sharedA = play("Shared Anthem", "Common", { videoId: "sharedvid01" });
  const aPlays = [...library("A", "Artist A", 12), ...repeat(sharedA, 4)];
  const bPlays = [...library("B", "Artist B", 12), ...repeat({ ...sharedA }, 3)];
  const blend = buildPairBlend({ id: "ua", plays: aPlays }, { id: "ub", plays: bPlays }, NOW, 20);
  assert.ok(blend.length >= 15, `blend too small: ${blend.length}`);
  const keys = blend.map((e) => e.dedupeKey);
  assert.equal(new Set(keys).size, keys.length, "blend has duplicates");
  const fromA = blend.filter((e) => e.from === "a").length;
  const fromB = blend.filter((e) => e.from === "b").length;
  assert.ok(Math.abs(fromA - fromB) <= 1, `unfair: A=${fromA} B=${fromB}`);
  assert.ok(fromA >= 5 && fromB >= 5);
  assert.ok(blend.some((e) => e.bucket === "shared" && e.title === "Shared Anthem"));
  // Discoveries are songs the other side hasn't heard much.
  for (const e of blend.filter((x) => x.from === "a")) assert.ok(e.title.startsWith("A"));
  for (const e of blend.filter((x) => x.from === "b")) assert.ok(e.title.startsWith("B"));
  // Deterministic for the same week.
  const again = buildPairBlend({ id: "ua", plays: aPlays }, { id: "ub", plays: bPlays }, NOW, 20);
  assert.deepEqual(again.map((e) => e.dedupeKey), keys);
});

test("pair blend stays fair when one side has few songs", () => {
  const aPlays = library("A", "Artist A", 20);
  const bPlays = library("B", "Artist B", 3);
  const blend = buildPairBlend({ id: "ua", plays: aPlays }, { id: "ub", plays: bPlays }, NOW, 20);
  const fromB = blend.filter((e) => e.from === "b").length;
  assert.equal(fromB, 3);
  assert.equal(new Set(blend.map((e) => e.dedupeKey)).size, blend.length);
});

test("pair blend skips unplayable device tracks", () => {
  const device = { ...play("Local", "Phone", { source: "device" }), videoId: null, sharedTrackId: null };
  const blend = buildPairBlend(
    { id: "ua", plays: [...library("A", "Artist A", 6), ...repeat(device, 9)] },
    { id: "ub", plays: library("B", "Artist B", 6) },
    NOW,
  );
  assert.ok(blend.every((e) => e.source !== "device"));
});

test("group blend round-robins fairly across members", () => {
  const members = [
    { id: "m1", plays: library("M1", "Artist 1", 10) },
    { id: "m2", plays: library("M2", "Artist 2", 10) },
    { id: "m3", plays: library("M3", "Artist 3", 10) },
    { id: "m4", plays: library("M4", "Artist 4", 2) },
  ];
  const { entries, contributions } = buildGroupBlend(members, NOW, 24);
  assert.equal(new Set(entries.map((e) => e.dedupeKey)).size, entries.length);
  assert.equal(contributions.m4, 2);
  const big = [contributions.m1!, contributions.m2!, contributions.m3!];
  assert.ok(Math.max(...big) - Math.min(...big) <= 1, `unfair group: ${big.join(",")}`);
  assert.equal(entries.length, big.reduce((s, x) => s + x, 0) + 2);
});

test("group match averages pairwise scores and handles cold groups", () => {
  const rich = (p: string, artist: string) => library(p, artist, 6);
  const g = computeGroupMatch(
    [
      { id: "m1", plays: rich("W", "Hillsong Worship") },
      { id: "m2", plays: rich("W", "Hillsong Worship") },
      { id: "m3", plays: [play("x", "y")] },
    ],
    NOW,
  );
  assert.equal(g.status, "ready");
  if (g.status === "ready") {
    assert.equal(g.pairs, 1);
    assert.ok(g.score > 60);
  }
  const cold = computeGroupMatch([{ id: "m1", plays: rich("W", "H") }, { id: "m2", plays: [] }], NOW);
  assert.equal(cold.status, "insufficient");
});

test("blend staleness: new week, older than 7 days, or changed members/history", () => {
  const fresh = { weekKey: "2026-W52", generatedAt: new Date(NOW.getTime() - 86_400_000), stamp: "a:3|b:4" };
  assert.equal(blendIsStale(fresh, NOW, "a:3|b:4"), false);
  assert.equal(blendIsStale(fresh, NOW, "a:3|b:5"), true);
  assert.equal(blendIsStale({ ...fresh, weekKey: "2026-W51" }, NOW, "a:3|b:4"), true);
  assert.equal(blendIsStale({ ...fresh, generatedAt: new Date(NOW.getTime() - 8 * 86_400_000) }, NOW, "a:3|b:4"), true);
});
