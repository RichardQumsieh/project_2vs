/**
 * Taste Match: pairwise / group taste similarity and weekly "Blend" playlists.
 * Pure functions only (no DB, no AI). Built from listening history metadata.
 */

import {
  inferGenreAndMood,
  isoWeekKey,
  startOfIsoWeekUtc,
  type MusicProfileVisibility,
  type PlayRecord,
} from "./music-profile.js";

export const TASTE_HALF_LIFE_DAYS = 21;
export const TASTE_LOOKBACK_DAYS = 180;
export const TASTE_MIN_PLAYS = 8;
export const TASTE_MIN_TRACKS = 4;
export const BLEND_SIZE_PAIR = 20;
export const BLEND_SIZE_GROUP = 24;
export const BLEND_MAX_AGE_MS = 7 * 86_400_000;

const GENERIC_LABELS = new Set(["pop & mix", "sophia studio", "balanced", "creative"]);
const UNKNOWN_ARTISTS = new Set(["unknown artist", "unknown", "youtube", ""]);

export type TasteVector = {
  artists: Map<string, number>;
  tracks: Map<string, number>;
  genres: Map<string, number>;
  moods: Map<string, number>;
  artistLabels: Map<string, string>;
  trackLabels: Map<string, { title: string; artist: string }>;
  plays: number;
  uniqueTracks: number;
};

export function tasteDedupeKey(play: Pick<PlayRecord, "title" | "artist">): string {
  const t = play.title.trim().toLowerCase().replace(/\s+/g, " ");
  const a = play.artist.trim().toLowerCase().replace(/\s+/g, " ");
  return `${t}::${a}`;
}

export function recencyWeight(playedAt: Date, now: Date, halfLifeDays = TASTE_HALF_LIFE_DAYS): number {
  const ageDays = Math.max(0, (now.getTime() - playedAt.getTime()) / 86_400_000);
  return Math.pow(0.5, ageDays / halfLifeDays);
}

function add(map: Map<string, number>, key: string, value: number) {
  map.set(key, (map.get(key) ?? 0) + value);
}

export function buildTasteVector(plays: PlayRecord[], now: Date): TasteVector {
  const v: TasteVector = {
    artists: new Map(),
    tracks: new Map(),
    genres: new Map(),
    moods: new Map(),
    artistLabels: new Map(),
    trackLabels: new Map(),
    plays: 0,
    uniqueTracks: 0,
  };
  const cutoff = now.getTime() - TASTE_LOOKBACK_DAYS * 86_400_000;
  const trackSet = new Set<string>();
  for (const p of plays) {
    if (p.playedAt.getTime() < cutoff) continue;
    const w = recencyWeight(p.playedAt, now);
    // Longer listens count a little more, capped so loops don't dominate.
    const listen = Math.min(1.5, Math.max(0.5, p.playedMs / 180_000));
    const weight = w * listen;
    v.plays += 1;
    const artistNorm = (p.artist || "").trim().toLowerCase();
    if (!UNKNOWN_ARTISTS.has(artistNorm)) {
      add(v.artists, artistNorm, weight);
      if (!v.artistLabels.has(artistNorm)) v.artistLabels.set(artistNorm, p.artist.trim());
    }
    const tk = tasteDedupeKey(p);
    trackSet.add(p.trackKey);
    add(v.tracks, tk, weight);
    if (!v.trackLabels.has(tk)) v.trackLabels.set(tk, { title: p.title, artist: p.artist });
    const { genre, mood } = inferGenreAndMood(p);
    const g = genre.trim().toLowerCase();
    const m = mood.trim().toLowerCase();
    add(v.genres, g, GENERIC_LABELS.has(g) ? weight * 0.35 : weight);
    add(v.moods, m, GENERIC_LABELS.has(m) ? weight * 0.35 : weight);
  }
  v.uniqueTracks = trackSet.size;
  return v;
}

export function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number | null {
  if (a.size === 0 || b.size === 0) return null;
  let dot = 0;
  for (const [k, va] of a) {
    const vb = b.get(k);
    if (vb) dot += va * vb;
  }
  if (dot === 0) return 0;
  let na = 0;
  let nb = 0;
  for (const va of a.values()) na += va * va;
  for (const vb of b.values()) nb += vb * vb;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export const TASTE_WEIGHTS = { artists: 0.4, genres: 0.22, moods: 0.18, tracks: 0.2 } as const;

/** Combined similarity in [0, 1]; components missing on either side are dropped and weights renormalized. */
export function combinedSimilarity(a: TasteVector, b: TasteVector): {
  similarity: number;
  parts: { artists: number | null; tracks: number | null; genres: number | null; moods: number | null };
} {
  const parts = {
    artists: cosineSimilarity(a.artists, b.artists),
    tracks: cosineSimilarity(a.tracks, b.tracks),
    genres: cosineSimilarity(a.genres, b.genres),
    moods: cosineSimilarity(a.moods, b.moods),
  };
  let sum = 0;
  let wsum = 0;
  for (const key of Object.keys(parts) as (keyof typeof parts)[]) {
    const val = parts[key];
    if (val === null) continue;
    sum += val * TASTE_WEIGHTS[key];
    wsum += TASTE_WEIGHTS[key];
  }
  return { similarity: wsum > 0 ? sum / wsum : 0, parts };
}

/** Maps raw similarity to a friendly 0–100 score (sqrt lifts typical overlaps into a readable range). */
export function similarityToScore(similarity: number): number {
  const s = Math.max(0, Math.min(1, similarity));
  return Math.round(100 * Math.pow(s, 0.7));
}

export function hasEnoughHistory(v: TasteVector): boolean {
  return v.plays >= TASTE_MIN_PLAYS && v.uniqueTracks >= TASTE_MIN_TRACKS;
}

export type TasteReason =
  | { kind: "shared_vibe"; mood: string; genre: string }
  | { kind: "shared_artists"; artists: string[] }
  | { kind: "shared_songs"; songs: string[] }
  | { kind: "shared_genre"; genre: string }
  | { kind: "shared_mood"; mood: string }
  | { kind: "different_worlds" };

function topShared(
  a: Map<string, number>,
  b: Map<string, number>,
  limit: number,
  skipGeneric = false,
): string[] {
  const shared: { key: string; score: number }[] = [];
  for (const [k, va] of a) {
    const vb = b.get(k);
    if (!vb) continue;
    if (skipGeneric && GENERIC_LABELS.has(k)) continue;
    shared.push({ key: k, score: Math.sqrt(va * vb) });
  }
  shared.sort((x, y) => y.score - x.score || x.key.localeCompare(y.key));
  return shared.slice(0, limit).map((s) => s.key);
}

function titleCaseLabel(map: Map<string, number>, key: string, plays: PlayRecord[], field: "genre" | "mood"): string {
  void map;
  for (const p of plays) {
    const inf = inferGenreAndMood(p);
    if (inf[field].trim().toLowerCase() === key) return inf[field].trim();
  }
  return key;
}

export function buildTasteReasons(a: TasteVector, b: TasteVector, aPlays: PlayRecord[], bPlays: PlayRecord[]): TasteReason[] {
  const reasons: TasteReason[] = [];
  const genres = topShared(a.genres, b.genres, 2, true);
  const moods = topShared(a.moods, b.moods, 2, true);
  if (moods[0] && genres[0]) {
    reasons.push({
      kind: "shared_vibe",
      mood: titleCaseLabel(a.moods, moods[0], aPlays, "mood") || titleCaseLabel(b.moods, moods[0], bPlays, "mood"),
      genre: titleCaseLabel(a.genres, genres[0], aPlays, "genre"),
    });
  } else if (genres[0]) {
    reasons.push({ kind: "shared_genre", genre: titleCaseLabel(a.genres, genres[0], aPlays, "genre") });
  } else if (moods[0]) {
    reasons.push({ kind: "shared_mood", mood: titleCaseLabel(a.moods, moods[0], aPlays, "mood") });
  }
  const artists = topShared(a.artists, b.artists, 3).map((k) => a.artistLabels.get(k) ?? b.artistLabels.get(k) ?? k);
  if (artists.length > 0) reasons.push({ kind: "shared_artists", artists });
  const songs = topShared(a.tracks, b.tracks, 2).map((k) => (a.trackLabels.get(k) ?? b.trackLabels.get(k))?.title ?? k);
  if (songs.length > 0) reasons.push({ kind: "shared_songs", songs });
  if (reasons.length < 2 && genres[1]) {
    reasons.push({ kind: "shared_genre", genre: titleCaseLabel(a.genres, genres[1], aPlays, "genre") });
  }
  if (reasons.length < 2 && moods[1]) {
    reasons.push({ kind: "shared_mood", mood: titleCaseLabel(a.moods, moods[1], aPlays, "mood") });
  }
  if (reasons.length === 0) reasons.push({ kind: "different_worlds" });
  return reasons.slice(0, 3);
}

export type TasteMatchResult =
  | {
      status: "ready";
      score: number;
      reasons: TasteReason[];
      breakdown: { artists: number | null; tracks: number | null; genres: number | null; moods: number | null };
    }
  | {
      status: "insufficient";
      missing: "you" | "them" | "both";
    };

export function computeTasteMatch(
  mine: PlayRecord[],
  theirs: PlayRecord[],
  now: Date,
): TasteMatchResult {
  const a = buildTasteVector(mine, now);
  const b = buildTasteVector(theirs, now);
  const aOk = hasEnoughHistory(a);
  const bOk = hasEnoughHistory(b);
  if (!aOk || !bOk) {
    return { status: "insufficient", missing: !aOk && !bOk ? "both" : !aOk ? "you" : "them" };
  }
  const { similarity, parts } = combinedSimilarity(a, b);
  const pct = (x: number | null) => (x === null ? null : Math.round(x * 100));
  return {
    status: "ready",
    score: similarityToScore(similarity),
    reasons: buildTasteReasons(a, b, mine, theirs),
    breakdown: { artists: pct(parts.artists), tracks: pct(parts.tracks), genres: pct(parts.genres), moods: pct(parts.moods) },
  };
}

// ---------------------------------------------------------------------------
// Privacy
// ---------------------------------------------------------------------------

/**
 * Strict visibility for matching: same rules as viewing the music profile, plus
 * paused history excludes the person (their taste is frozen / opted out).
 */
export function canMatchMusicProfile(input: {
  visibility: MusicProfileVisibility;
  relation: "self" | "contact" | "stranger";
  blockedEitherWay: boolean;
  historyPaused: boolean;
}): boolean {
  if (input.blockedEitherWay) return false;
  if (input.relation === "self") return true;
  if (input.historyPaused) return false;
  if (input.visibility === "everyone") return true;
  if (input.visibility === "contacts") return input.relation === "contact";
  return false;
}

// ---------------------------------------------------------------------------
// Blend
// ---------------------------------------------------------------------------

export type BlendTrack = {
  trackKey: string;
  dedupeKey: string;
  source: string;
  videoId: string | null;
  sharedTrackId: string | null;
  title: string;
  artist: string;
  artworkUrl: string | null;
  durationMs: number | null;
};

export type BlendEntry = BlendTrack & {
  /** Which side contributed it: "a" / "b" for pairs, or the member userId for groups. */
  from: string;
  bucket: "shared" | "discovery";
  /** Member ids (groups) or sides that love this track. */
  lovedBy: string[];
};

export type ListenerLibrary = {
  id: string;
  plays: PlayRecord[];
};

type RankedTrack = BlendTrack & { weight: number; playCount: number };

export function rankLibrary(plays: PlayRecord[], now: Date): { ranked: RankedTrack[]; heard: Map<string, number> } {
  const cutoff = now.getTime() - TASTE_LOOKBACK_DAYS * 86_400_000;
  const byKey = new Map<string, RankedTrack>();
  const heard = new Map<string, number>();
  for (const p of plays) {
    const dk = tasteDedupeKey(p);
    heard.set(dk, (heard.get(dk) ?? 0) + 1);
    heard.set(p.trackKey, (heard.get(p.trackKey) ?? 0) + 1);
    if (p.playedAt.getTime() < cutoff) continue;
    const w = recencyWeight(p.playedAt, now);
    const key = dk;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        trackKey: p.trackKey,
        dedupeKey: dk,
        source: p.source,
        videoId: p.videoId ?? null,
        sharedTrackId: p.sharedTrackId ?? null,
        title: p.title,
        artist: p.artist,
        artworkUrl: p.artworkUrl ?? null,
        durationMs: p.durationMs ?? null,
        weight: w,
        playCount: 1,
      });
    } else {
      existing.weight += w;
      existing.playCount += 1;
      if (!existing.artworkUrl && p.artworkUrl) existing.artworkUrl = p.artworkUrl;
      // Prefer a playable identifier if an earlier record lacked one.
      if (!existing.videoId && p.videoId) existing.videoId = p.videoId;
      if (!existing.sharedTrackId && p.sharedTrackId) existing.sharedTrackId = p.sharedTrackId;
    }
  }
  const ranked = [...byKey.values()].sort(
    (x, y) => y.weight - x.weight || y.playCount - x.playCount || x.dedupeKey.localeCompare(y.dedupeKey),
  );
  return { ranked, heard };
}

function isPlayableTrack(t: BlendTrack): boolean {
  if (t.source === "youtube") return Boolean(t.videoId);
  if (t.source === "sophia") return Boolean(t.sharedTrackId);
  return false;
}

function heardCount(heard: Map<string, number>, t: BlendTrack): number {
  return Math.max(heard.get(t.dedupeKey) ?? 0, heard.get(t.trackKey) ?? 0);
}

function strip(t: RankedTrack): BlendTrack {
  const { weight: _w, playCount: _p, ...rest } = t;
  void _w;
  void _p;
  return rest;
}

/**
 * Pair blend: fair interleave of each person's discoveries (songs the other hasn't heard much)
 * with shared favorites. Pattern per cycle of 3: A-discovery, B-discovery, shared.
 */
export function buildPairBlend(
  a: ListenerLibrary,
  b: ListenerLibrary,
  now: Date,
  size = BLEND_SIZE_PAIR,
): BlendEntry[] {
  const la = rankLibrary(a.plays, now);
  const lb = rankLibrary(b.plays, now);

  const bKeySet = new Set(lb.ranked.map((t) => t.dedupeKey));
  const shared: BlendEntry[] = la.ranked
    .filter((t) => bKeySet.has(t.dedupeKey) && isPlayableTrack(t))
    .map((t) => {
      const other = lb.ranked.find((o) => o.dedupeKey === t.dedupeKey);
      const merged = { ...strip(t) };
      if (!merged.videoId && other?.videoId) merged.videoId = other.videoId;
      if (!merged.sharedTrackId && other?.sharedTrackId) merged.sharedTrackId = other.sharedTrackId;
      return { ...merged, from: "shared", bucket: "shared" as const, lovedBy: [a.id, b.id] };
    })
;
  // Sort shared by combined weight.
  const weightOf = (list: RankedTrack[], key: string) => list.find((t) => t.dedupeKey === key)?.weight ?? 0;
  shared.sort(
    (x, y) =>
      weightOf(la.ranked, y.dedupeKey) + weightOf(lb.ranked, y.dedupeKey) -
        (weightOf(la.ranked, x.dedupeKey) + weightOf(lb.ranked, x.dedupeKey)) ||
      x.dedupeKey.localeCompare(y.dedupeKey),
  );

  const discoveries = (mine: RankedTrack[], otherHeard: Map<string, number>, from: string) =>
    mine
      .filter((t) => isPlayableTrack(t) && heardCount(otherHeard, t) <= 1)
      .map((t) => ({ ...strip(t), from, bucket: "discovery" as const, lovedBy: [from === "a" ? a.id : b.id] }));
  const discA = discoveries(la.ranked, lb.heard, "a");
  const discB = discoveries(lb.ranked, la.heard, "b");

  const out: BlendEntry[] = [];
  const used = new Set<string>();
  const push = (e: BlendEntry | undefined) => {
    if (!e || used.has(e.dedupeKey) || out.length >= size) return false;
    used.add(e.dedupeKey);
    out.push(e);
    return true;
  };
  const nextFrom = (pool: BlendEntry[]) => pool.find((e) => !used.has(e.dedupeKey));

  // Alternate which side leads each week for extra fairness.
  const aFirst = Number(isoWeekKey(now).slice(-2)) % 2 === 0;
  const pattern: ("a" | "b" | "s")[] = aFirst ? ["a", "b", "s"] : ["b", "a", "s"];
  let guard = 0;
  while (out.length < size && guard < size * 6) {
    guard += 1;
    const slot = pattern[out.length % 3]!;
    let picked = false;
    if (slot === "s") picked = push(nextFrom(shared));
    else if (slot === "a") picked = push(nextFrom(discA));
    else picked = push(nextFrom(discB));
    if (!picked) {
      // Fill from whichever pool still has items, keeping balance between sides.
      const countA = out.filter((e) => e.from === "a").length;
      const countB = out.filter((e) => e.from === "b").length;
      const order: BlendEntry[][] =
        countA <= countB ? [discA, discB, shared] : [discB, discA, shared];
      for (const pool of order) {
        if (push(nextFrom(pool))) {
          picked = true;
          break;
        }
      }
      if (!picked) {
        // Last resort: favorites either person loves that the other knows well.
        const rest = [...la.ranked.map((t) => ({ t, from: "a" })), ...lb.ranked.map((t) => ({ t, from: "b" }))]
          .filter(({ t }) => isPlayableTrack(t) && !used.has(t.dedupeKey))
          .sort((x, y) => y.t.weight - x.t.weight);
        const first = rest[0];
        if (!first) break;
        push({ ...strip(first.t), from: first.from, bucket: "discovery", lovedBy: [first.from === "a" ? a.id : b.id] });
      }
    }
  }
  return out;
}

export type GroupBlendResult = {
  entries: BlendEntry[];
  contributions: Record<string, number>;
};

/**
 * Group blend: round-robin across members. Each member's turn picks their best track that
 * most other members haven't heard much; every third round prefers a group favorite
 * (loved by 2+ members).
 */
export function buildGroupBlend(members: ListenerLibrary[], now: Date, size = BLEND_SIZE_GROUP): GroupBlendResult {
  const libs = members.map((m) => ({ id: m.id, ...rankLibrary(m.plays, now) }));
  const contributions: Record<string, number> = {};
  for (const m of members) contributions[m.id] = 0;
  if (libs.length === 0) return { entries: [], contributions };

  const lovers = new Map<string, string[]>();
  for (const lib of libs) {
    for (const t of lib.ranked) {
      const arr = lovers.get(t.dedupeKey) ?? [];
      arr.push(lib.id);
      lovers.set(t.dedupeKey, arr);
    }
  }
  const heardByOthers = (t: BlendTrack, exceptId: string) =>
    libs.filter((l) => l.id !== exceptId && heardCount(l.heard, t) >= 2).length;

  const out: BlendEntry[] = [];
  const used = new Set<string>();
  const offset = Number(isoWeekKey(now).slice(-2)) % libs.length;
  const order = [...libs.slice(offset), ...libs.slice(0, offset)];

  let round = 0;
  let guard = 0;
  while (out.length < size && guard < size * libs.length * 3 + 10) {
    guard += 1;
    let addedThisRound = 0;
    for (const lib of order) {
      if (out.length >= size) break;
      const preferShared = round % 3 === 2;
      const candidates = lib.ranked.filter((t) => isPlayableTrack(t) && !used.has(t.dedupeKey));
      if (candidates.length === 0) continue;
      let pick: RankedTrack | undefined;
      if (preferShared) {
        pick = candidates.find((t) => (lovers.get(t.dedupeKey)?.length ?? 0) >= 2);
      }
      if (!pick) {
        pick = [...candidates].sort(
          (x, y) => heardByOthers(x, lib.id) - heardByOthers(y, lib.id) || y.weight - x.weight,
        )[0];
      }
      if (!pick) continue;
      const loved = lovers.get(pick.dedupeKey) ?? [lib.id];
      used.add(pick.dedupeKey);
      out.push({
        ...strip(pick),
        from: lib.id,
        bucket: loved.length >= 2 ? "shared" : "discovery",
        lovedBy: loved,
      });
      contributions[lib.id] = (contributions[lib.id] ?? 0) + 1;
      addedThisRound += 1;
    }
    if (addedThisRound === 0) break;
    round += 1;
  }
  return { entries: out, contributions };
}

export type GroupMatchSummary =
  | {
      status: "ready";
      score: number;
      pairs: number;
      reasons: TasteReason[];
      closestPair: { a: string; b: string; score: number } | null;
    }
  | { status: "insufficient"; membersWithHistory: number };

/** Average pairwise match across included members who have enough history. */
export function computeGroupMatch(
  members: { id: string; plays: PlayRecord[] }[],
  now: Date,
): GroupMatchSummary {
  const vectors = members.map((m) => ({ id: m.id, v: buildTasteVector(m.plays, now), plays: m.plays }));
  const eligible = vectors.filter((m) => hasEnoughHistory(m.v));
  if (eligible.length < 2) return { status: "insufficient", membersWithHistory: eligible.length };
  let total = 0;
  let pairs = 0;
  let best: { a: string; b: string; score: number } | null = null;
  for (let i = 0; i < eligible.length; i += 1) {
    for (let j = i + 1; j < eligible.length; j += 1) {
      const x = eligible[i]!;
      const y = eligible[j]!;
      const score = similarityToScore(combinedSimilarity(x.v, y.v).similarity);
      total += score;
      pairs += 1;
      if (!best || score > best.score) best = { a: x.id, b: y.id, score };
    }
  }
  // Group reasons: labels shared by the most members.
  const genreMembers = new Map<string, number>();
  const moodMembers = new Map<string, number>();
  const artistMembers = new Map<string, { count: number; label: string }>();
  for (const m of eligible) {
    for (const g of m.v.genres.keys()) genreMembers.set(g, (genreMembers.get(g) ?? 0) + 1);
    for (const g of m.v.moods.keys()) moodMembers.set(g, (moodMembers.get(g) ?? 0) + 1);
    for (const [k, label] of m.v.artistLabels) {
      if (!m.v.artists.has(k)) continue;
      const prev = artistMembers.get(k);
      artistMembers.set(k, { count: (prev?.count ?? 0) + 1, label });
    }
  }
  const allPlays = eligible.flatMap((m) => m.plays);
  const reasons: TasteReason[] = [];
  const topGenre = [...genreMembers.entries()].filter(([k, c]) => c >= 2 && !GENERIC_LABELS.has(k)).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
  const topMood = [...moodMembers.entries()].filter(([k, c]) => c >= 2 && !GENERIC_LABELS.has(k)).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
  if (topMood && topGenre) {
    reasons.push({
      kind: "shared_vibe",
      mood: titleCaseLabel(new Map(), topMood[0], allPlays, "mood"),
      genre: titleCaseLabel(new Map(), topGenre[0], allPlays, "genre"),
    });
  } else if (topGenre) {
    reasons.push({ kind: "shared_genre", genre: titleCaseLabel(new Map(), topGenre[0], allPlays, "genre") });
  }
  const topArtists = [...artistMembers.entries()]
    .filter(([, v]) => v.count >= 2)
    .sort((x, y) => y[1].count - x[1].count || x[0].localeCompare(y[0]))
    .slice(0, 3)
    .map(([, v]) => v.label);
  if (topArtists.length > 0) reasons.push({ kind: "shared_artists", artists: topArtists });
  if (reasons.length === 0) reasons.push({ kind: "different_worlds" });
  return { status: "ready", score: Math.round(total / pairs), pairs, reasons, closestPair: best };
}

export function blendWeekKey(now: Date): string {
  return isoWeekKey(now);
}

export function blendIsStale(input: { weekKey: string; generatedAt: Date; stamp: string }, now: Date, stamp: string): boolean {
  if (input.weekKey !== isoWeekKey(now)) return true;
  if (now.getTime() - input.generatedAt.getTime() >= BLEND_MAX_AGE_MS) return true;
  if (input.stamp !== stamp) return true;
  return false;
}

export function weekStartIso(now: Date): string {
  return startOfIsoWeekUtc(now).toISOString();
}
