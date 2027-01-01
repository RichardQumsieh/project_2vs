import { z } from "zod";

export const MUSIC_SOURCES = ["youtube", "sophia", "device"] as const;
export type MusicSource = (typeof MUSIC_SOURCES)[number];

export const MUSIC_SURFACES = ["studio", "chat_card", "listen_together"] as const;
export type MusicSurface = (typeof MUSIC_SURFACES)[number];

export const MUSIC_VISIBILITY = ["everyone", "contacts", "only_me"] as const;
export type MusicProfileVisibility = (typeof MUSIC_VISIBILITY)[number];

export const MUSIC_RANGES = ["4w", "all"] as const;
export type MusicProfileRange = (typeof MUSIC_RANGES)[number];

export const PLAY_MIN_THRESHOLD_MS = 30_000;
export const PLAY_MIN_SHORT_TRACK_MS = 5_000;
export const PLAY_DEDUPE_WINDOW_MS = 60_000;
export const NOW_PLAYING_TTL_MS = 6 * 60_000;
export const MAX_PLAY_BATCH = 50;

export const playEventInputSchema = z.object({
  clientEventId: z.string().trim().min(1).max(80).optional(),
  source: z.enum(MUSIC_SOURCES),
  surface: z.enum(MUSIC_SURFACES),
  trackKey: z.string().trim().min(1).max(180).optional(),
  videoId: z.string().trim().min(1).max(32).optional().nullable(),
  sharedTrackId: z.string().trim().min(1).max(64).optional().nullable(),
  title: z.string().trim().min(1).max(160),
  artist: z.string().trim().min(1).max(120).default("Unknown Artist"),
  artworkUrl: z.string().trim().url().max(512).refine((value) => /^https?:\/\//i.test(value), "URL must use http or https").optional().nullable(),
  genre: z.string().trim().min(1).max(48).optional().nullable(),
  mood: z.string().trim().min(1).max(48).optional().nullable(),
  durationMs: z.number().int().min(0).max(12 * 3_600_000).optional().nullable(),
  playedMs: z.number().int().min(0).max(12 * 3_600_000),
  playedAt: z.string().datetime().optional(),
});

export type PlayEventInput = z.infer<typeof playEventInputSchema>;

export const batchPlaysSchema = z.object({
  plays: z.array(playEventInputSchema).min(1).max(MAX_PLAY_BATCH),
});

export const nowPlayingSchema = z.object({
  playing: z.boolean(),
  source: z.enum(MUSIC_SOURCES).optional(),
  videoId: z.string().trim().min(1).max(32).optional().nullable(),
  title: z.string().trim().min(1).max(160).optional(),
  artist: z.string().trim().min(1).max(120).optional(),
  artworkUrl: z.string().trim().url().max(512).refine((value) => /^https?:\/\//i.test(value), "URL must use http or https").optional().nullable(),
});

export const updateMusicProfileSettingsSchema = z.object({
  historyPaused: z.boolean().optional(),
  profileVisibility: z.enum(MUSIC_VISIBILITY).optional(),
  shareNowPlaying: z.boolean().optional(),
});

export const pinSongSchema = z.object({
  trackKey: z.string().trim().min(1).max(180).optional(),
  source: z.enum(MUSIC_SOURCES),
  videoId: z.string().trim().min(1).max(32).optional().nullable(),
  sharedTrackId: z.string().trim().min(1).max(64).optional().nullable(),
  title: z.string().trim().min(1).max(160),
  artist: z.string().trim().min(1).max(120).default("Unknown Artist"),
  artworkUrl: z.string().trim().url().max(512).refine((value) => /^https?:\/\//i.test(value), "URL must use http or https").optional().nullable(),
  note: z.string().trim().max(160).optional().nullable(),
});

export function normalizeVisibility(value: string | null | undefined): MusicProfileVisibility {
  if (value === "everyone" || value === "contacts" || value === "only_me") return value;
  return "contacts";
}

export function normalizeRange(value: string | null | undefined): MusicProfileRange {
  return value === "all" ? "all" : "4w";
}

/**
 * Canonical track key so identical tracks from different surfaces aggregate cleanly.
 */
export function buildTrackKey(input: {
  trackKey?: string | null;
  source: MusicSource;
  videoId?: string | null;
  sharedTrackId?: string | null;
  title: string;
  artist: string;
}): string {
  if (input.trackKey && input.trackKey.trim().length > 0) {
    return input.trackKey.trim().slice(0, 180);
  }
  if (input.source === "youtube" && input.videoId) {
    return `yt:${input.videoId.trim()}`.slice(0, 180);
  }
  if (input.source === "sophia" && input.sharedTrackId) {
    return `sophia:${input.sharedTrackId.trim()}`.slice(0, 180);
  }
  const cleanTitle = input.title.trim().toLowerCase().replace(/\s+/g, " ");
  const cleanArtist = input.artist.trim().toLowerCase().replace(/\s+/g, " ");
  return `${input.source}:${cleanTitle}::${cleanArtist}`.slice(0, 180);
}

/**
 * A play counts after ~30s, or after 50% of the track for shorter tracks (minimum 5s).
 */
export function shouldCountPlay(playedMs: number, durationMs?: number | null): boolean {
  if (!Number.isFinite(playedMs) || playedMs < PLAY_MIN_SHORT_TRACK_MS) return false;
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    const threshold = Math.max(PLAY_MIN_SHORT_TRACK_MS, Math.min(PLAY_MIN_THRESHOLD_MS, Math.round(durationMs * 0.5)));
    return playedMs >= threshold;
  }
  return playedMs >= PLAY_MIN_THRESHOLD_MS;
}

/**
 * Returns true when two plays of the same track are within the dedupe window.
 */
export function isDuplicatePlay(
  candidate: { trackKey: string; playedAt: Date; clientEventId?: string | null },
  existing: { trackKey: string; playedAt: Date; clientEventId?: string | null }[],
  windowMs = PLAY_DEDUPE_WINDOW_MS,
): boolean {
  for (const prev of existing) {
    if (candidate.clientEventId && prev.clientEventId && candidate.clientEventId === prev.clientEventId) {
      return true;
    }
    if (prev.trackKey === candidate.trackKey) {
      const diff = Math.abs(candidate.playedAt.getTime() - prev.playedAt.getTime());
      if (diff <= windowMs) return true;
    }
  }
  return false;
}

/**
 * Visibility check for viewing another user's music profile.
 */
export function canViewMusicProfile(input: {
  visibility: MusicProfileVisibility;
  relation: "self" | "contact" | "stranger";
  blocked: boolean;
}): { visible: boolean; reason?: "blocked" | "private" | "contacts_only" } {
  if (input.blocked) return { visible: false, reason: "blocked" };
  if (input.relation === "self") return { visible: true };
  if (input.visibility === "everyone") return { visible: true };
  if (input.visibility === "contacts") {
    return input.relation === "contact" ? { visible: true } : { visible: false, reason: "contacts_only" };
  }
  return { visible: false, reason: "private" };
}

export function isNowPlayingLive(updatedAt: Date | null | undefined, now = new Date()): boolean {
  if (!updatedAt) return false;
  const age = now.getTime() - updatedAt.getTime();
  return age >= 0 && age <= NOW_PLAYING_TTL_MS;
}

export type PlayRecord = {
  trackKey: string;
  source: string;
  surface: string;
  videoId?: string | null;
  sharedTrackId?: string | null;
  title: string;
  artist: string;
  artworkUrl?: string | null;
  genre?: string | null;
  mood?: string | null;
  durationMs?: number | null;
  playedMs: number;
  playedAt: Date;
};

export type TopSongSummary = {
  trackKey: string;
  source: string;
  videoId: string | null;
  sharedTrackId: string | null;
  title: string;
  artist: string;
  artworkUrl: string | null;
  playCount: number;
  totalPlayedMs: number;
};

export type TopArtistSummary = {
  artist: string;
  playCount: number;
  totalPlayedMs: number;
  topTrackTitle: string;
  artworkUrl: string | null;
};

export type TasteItem = {
  label: string;
  percent: number;
  count: number;
};

export type TasteSummary = {
  genres: TasteItem[];
  moods: TasteItem[];
  topVibe: string | null;
};

export type ListeningStreak = {
  currentDays: number;
  longestDays: number;
  activeDays: number;
};

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayDiffUtc(aKey: string, bKey: string): number {
  const a = Date.parse(`${aKey}T00:00:00.000Z`);
  const b = Date.parse(`${bKey}T00:00:00.000Z`);
  return Math.round((b - a) / 86_400_000);
}

export function computeListeningStreak(playedDates: Date[], now = new Date()): ListeningStreak {
  if (playedDates.length === 0) {
    return { currentDays: 0, longestDays: 0, activeDays: 0 };
  }
  const uniqueDays = [...new Set(playedDates.map(utcDayKey))].sort();
  let longest = 1;
  let run = 1;
  for (let i = 1; i < uniqueDays.length; i += 1) {
    if (dayDiffUtc(uniqueDays[i - 1]!, uniqueDays[i]!) === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  const todayKey = utcDayKey(now);
  const yesterdayKey = utcDayKey(new Date(now.getTime() - 86_400_000));
  const lastDay = uniqueDays[uniqueDays.length - 1]!;
  let current = 0;
  if (lastDay === todayKey || lastDay === yesterdayKey) {
    current = 1;
    for (let i = uniqueDays.length - 2; i >= 0; i -= 1) {
      if (dayDiffUtc(uniqueDays[i]!, uniqueDays[i + 1]!) === 1) {
        current += 1;
      } else {
        break;
      }
    }
  }

  return {
    currentDays: current,
    longestDays: longest,
    activeDays: uniqueDays.length,
  };
}

const GENRE_RULES: readonly { genre: string; pattern: RegExp }[] = [
  { genre: "Worship", pattern: /\b(worship|gospel|praise|hymn|hillsong|elevation|bethel|maverick city|jesus|christian|ترنيمة|ترانيم|تسبيح)\b/i },
  { genre: "Arabic", pattern: /\b(arabic|tarab|oud|fairouz|fairuz|amr diab|elissa|nancy ajram|tamer hosny|shereen|dabke|عربي|طرب|فيروز|عمرو دياب)\b/i },
  { genre: "Lo-Fi & Chill", pattern: /\b(lo-?fi|chillhop|study beats|ambient|rain|sleep|downtempo|chillout)\b/i },
  { genre: "Hip-Hop & R&B", pattern: /\b(hip-?hop|rap|trap|r&b|rnb|drake|kendrick|weeknd|sza|metro boomin|drill)\b/i },
  { genre: "Electronic", pattern: /\b(edm|electronic|house|techno|synthwave|trance|dubstep|dnb|remix|club mix)\b/i },
  { genre: "Acoustic & Indie", pattern: /\b(acoustic|indie|folk|unplugged|singer-songwriter|guitar)\b/i },
  { genre: "Classical & Piano", pattern: /\b(classical|piano|orchestra|symphony|violin|cello|chopin|beethoven|mozart|cinematic|soundtrack|score|ost)\b/i },
  { genre: "Jazz & Soul", pattern: /\b(jazz|soul|blues|funk|sax|bossa nova)\b/i },
  { genre: "Rock", pattern: /\b(rock|metal|punk|grunge|alternative|coldplay|imagine dragons)\b/i },
  { genre: "Pop", pattern: /\b(pop|official video|official music video|lyrics|taylor|billie|dua lipa|ed sheeran|adele|bruno mars)\b/i },
];

const MOOD_RULES: readonly { mood: string; pattern: RegExp }[] = [
  { mood: "Uplifting", pattern: /\b(worship|praise|joy|happy|sunshine|uplifting|hope|celebrate|alive|morning)\b/i },
  { mood: "Chill", pattern: /\b(chill|lo-?fi|calm|ambient|soft|peace|quiet|relax|sleep|acoustic|piano)\b/i },
  { mood: "Energetic", pattern: /\b(workout|gym|hype|party|dance|club|remix|fast|energy|trap|rock|edm)\b/i },
  { mood: "Emotional", pattern: /\b(sad|heartbreak|ballad|tears|cry|slowed|reverb|emotional|soul|miss you|love)\b/i },
  { mood: "Focused", pattern: /\b(focus|study|deep work|coding|instrumental|soundtrack|score|classical|jazz)\b/i },
  { mood: "Night Drive", pattern: /\b(night|midnight|drive|synthwave|after hours|neon|late night|moon)\b/i },
];

export function inferGenreAndMood(play: Pick<PlayRecord, "genre" | "mood" | "title" | "artist" | "source">): {
  genre: string;
  mood: string;
} {
  const haystack = `${play.title} ${play.artist}`;
  let genre = play.genre?.trim() || "";
  if (!genre) {
    for (const rule of GENRE_RULES) {
      if (rule.pattern.test(haystack)) {
        genre = rule.genre;
        break;
      }
    }
    if (!genre) {
      genre = play.source === "sophia" ? "Sophia Studio" : "Pop & Mix";
    }
  }

  let mood = play.mood?.trim() || "";
  if (!mood) {
    for (const rule of MOOD_RULES) {
      if (rule.pattern.test(haystack)) {
        mood = rule.mood;
        break;
      }
    }
    if (!mood) {
      mood = play.source === "sophia" ? "Creative" : "Balanced";
    }
  }

  return { genre, mood };
}

export function computeTasteSummary(plays: PlayRecord[]): TasteSummary {
  if (plays.length === 0) {
    return { genres: [], moods: [], topVibe: null };
  }
  const genreCounts = new Map<string, number>();
  const moodCounts = new Map<string, number>();
  for (const play of plays) {
    const { genre, mood } = inferGenreAndMood(play);
    genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
    moodCounts.set(mood, (moodCounts.get(mood) ?? 0) + 1);
  }
  const total = plays.length;
  const toList = (map: Map<string, number>): TasteItem[] =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([label, count]) => ({
        label,
        count,
        percent: Math.max(1, Math.round((count / total) * 100)),
      }));

  const genres = toList(genreCounts);
  const moods = toList(moodCounts);
  const topVibe = genres[0] && moods[0] ? `${moods[0].label} ${genres[0].label}` : genres[0]?.label ?? moods[0]?.label ?? null;
  return { genres, moods, topVibe };
}

export function aggregateTopSongs(plays: PlayRecord[], limit = 5): TopSongSummary[] {
  const byKey = new Map<string, TopSongSummary & { latestAt: number }>();
  for (const p of plays) {
    const existing = byKey.get(p.trackKey);
    const ts = p.playedAt.getTime();
    if (!existing) {
      byKey.set(p.trackKey, {
        trackKey: p.trackKey,
        source: p.source,
        videoId: p.videoId ?? null,
        sharedTrackId: p.sharedTrackId ?? null,
        title: p.title,
        artist: p.artist,
        artworkUrl: p.artworkUrl ?? null,
        playCount: 1,
        totalPlayedMs: p.playedMs,
        latestAt: ts,
      });
    } else {
      existing.playCount += 1;
      existing.totalPlayedMs += p.playedMs;
      if (ts >= existing.latestAt) {
        existing.latestAt = ts;
        if (p.artworkUrl) existing.artworkUrl = p.artworkUrl;
      }
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.playCount - a.playCount || b.totalPlayedMs - a.totalPlayedMs || a.title.localeCompare(b.title))
    .slice(0, limit)
    .map(({ latestAt: _latestAt, ...rest }) => rest);
}

export function aggregateTopArtists(plays: PlayRecord[], limit = 5): TopArtistSummary[] {
  const byArtist = new Map<
    string,
    {
      display: string;
      playCount: number;
      totalPlayedMs: number;
      tracks: Map<string, { title: string; count: number; artworkUrl: string | null }>;
      artworkUrl: string | null;
    }
  >();

  for (const p of plays) {
    const artistName = p.artist.trim() || "Unknown Artist";
    const norm = artistName.toLowerCase();
    let entry = byArtist.get(norm);
    if (!entry) {
      entry = {
        display: artistName,
        playCount: 0,
        totalPlayedMs: 0,
        tracks: new Map(),
        artworkUrl: p.artworkUrl ?? null,
      };
      byArtist.set(norm, entry);
    }
    entry.playCount += 1;
    entry.totalPlayedMs += p.playedMs;
    if (!entry.artworkUrl && p.artworkUrl) entry.artworkUrl = p.artworkUrl;
    const t = entry.tracks.get(p.trackKey);
    if (!t) {
      entry.tracks.set(p.trackKey, { title: p.title, count: 1, artworkUrl: p.artworkUrl ?? null });
    } else {
      t.count += 1;
    }
  }

  return [...byArtist.values()]
    .sort((a, b) => b.playCount - a.playCount || b.totalPlayedMs - a.totalPlayedMs || a.display.localeCompare(b.display))
    .slice(0, limit)
    .map((entry) => {
      const bestTrack = [...entry.tracks.values()].sort((a, b) => b.count - a.count)[0];
      return {
        artist: entry.display,
        playCount: entry.playCount,
        totalPlayedMs: entry.totalPlayedMs,
        topTrackTitle: bestTrack?.title ?? "",
        artworkUrl: bestTrack?.artworkUrl ?? entry.artworkUrl,
      };
    });
}

/**
 * ISO week bounds (Monday 00:00:00.000Z to Sunday 23:59:59.999Z).
 */
export function startOfIsoWeekUtc(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return d;
}

export function isoWeekKey(date: Date): string {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function parseIsoWeekKey(weekKey: string): { start: Date; end: Date } | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1Mon = startOfIsoWeekUtc(jan4);
  const start = new Date(week1Mon.getTime() + (week - 1) * 7 * 86_400_000);
  const end = new Date(start.getTime() + 7 * 86_400_000 - 1);
  return { start, end };
}

export function previousCompletedWeekBounds(now = new Date()): { weekKey: string; start: Date; end: Date } {
  const thisMon = startOfIsoWeekUtc(now);
  const prevMon = new Date(thisMon.getTime() - 7 * 86_400_000);
  const prevSunEnd = new Date(thisMon.getTime() - 1);
  return { weekKey: isoWeekKey(prevMon), start: prevMon, end: prevSunEnd };
}

export function isYearlyRecapAvailable(year: number, now = new Date()): boolean {
  const currentYear = now.getUTCFullYear();
  if (year < currentYear) return year >= 2020;
  if (year > currentYear) return false;
  // Available starting Dec 1 (month index 11) of the current year
  return now.getUTCMonth() >= 11;
}

export type SharedFriendSummary = {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  shareCount: number;
};

export type QuarterlyTastePoint = {
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  topGenre: string | null;
  topMood: string | null;
  minutes: number;
  plays: number;
};

export type WeeklyRecapPayload = {
  kind: "weekly";
  weekKey: string;
  periodStart: string;
  periodEnd: string;
  totalPlays: number;
  totalMinutes: number;
  uniqueTracks: number;
  topSongs: TopSongSummary[];
  topArtists: TopArtistSummary[];
  streak: ListeningStreak;
  taste: TasteSummary;
  mostSharedFriend: SharedFriendSummary | null;
  totalShares: number;
  peakDay: string | null;
};

export type YearlyRecapPayload = {
  kind: "yearly";
  year: number;
  available: true;
  totalPlays: number;
  totalMinutes: number;
  uniqueTracks: number;
  topSongs: TopSongSummary[];
  topArtists: TopArtistSummary[];
  streak: ListeningStreak;
  taste: TasteSummary;
  mostSharedFriend: SharedFriendSummary | null;
  totalShares: number;
  firstSongOfYear: {
    title: string;
    artist: string;
    source: string;
    artworkUrl: string | null;
    playedAt: string;
  } | null;
  tasteEvolution: QuarterlyTastePoint[];
};

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function buildWeeklyRecap(input: {
  weekKey: string;
  start: Date;
  end: Date;
  plays: PlayRecord[];
  allTimeDates: Date[];
  mostSharedFriend: SharedFriendSummary | null;
  totalShares: number;
  now?: Date;
}): WeeklyRecapPayload {
  const totalPlayedMs = input.plays.reduce((sum, p) => sum + p.playedMs, 0);
  const uniqueTracks = new Set(input.plays.map((p) => p.trackKey)).size;

  const dayCounts = new Map<number, number>();
  for (const p of input.plays) {
    const d = p.playedAt.getUTCDay();
    dayCounts.set(d, (dayCounts.get(d) ?? 0) + 1);
  }
  let peakDay: string | null = null;
  let bestCount = 0;
  for (const [day, count] of dayCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      peakDay = WEEKDAY_NAMES[day] ?? null;
    }
  }

  return {
    kind: "weekly",
    weekKey: input.weekKey,
    periodStart: input.start.toISOString(),
    periodEnd: input.end.toISOString(),
    totalPlays: input.plays.length,
    totalMinutes: Math.round(totalPlayedMs / 60_000),
    uniqueTracks,
    topSongs: aggregateTopSongs(input.plays, 5),
    topArtists: aggregateTopArtists(input.plays, 5),
    streak: computeListeningStreak(input.allTimeDates, input.now ?? new Date()),
    taste: computeTasteSummary(input.plays),
    mostSharedFriend: input.mostSharedFriend,
    totalShares: input.totalShares,
    peakDay,
  };
}

export function buildYearlyRecap(input: {
  year: number;
  plays: PlayRecord[];
  mostSharedFriend: SharedFriendSummary | null;
  totalShares: number;
  now?: Date;
}): YearlyRecapPayload {
  const sortedAsc = [...input.plays].sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime());
  const first = sortedAsc[0] ?? null;
  const totalPlayedMs = sortedAsc.reduce((sum, p) => sum + p.playedMs, 0);
  const uniqueTracks = new Set(sortedAsc.map((p) => p.trackKey)).size;

  const quarters: ("Q1" | "Q2" | "Q3" | "Q4")[] = ["Q1", "Q2", "Q3", "Q4"];
  const byQuarter: Record<"Q1" | "Q2" | "Q3" | "Q4", PlayRecord[]> = {
    Q1: [],
    Q2: [],
    Q3: [],
    Q4: [],
  };
  for (const p of sortedAsc) {
    const qIdx = Math.floor(p.playedAt.getUTCMonth() / 3);
    const q = quarters[Math.min(3, Math.max(0, qIdx))]!;
    byQuarter[q].push(p);
  }

  const tasteEvolution: QuarterlyTastePoint[] = quarters.map((quarter) => {
    const list = byQuarter[quarter];
    const qTaste = computeTasteSummary(list);
    const ms = list.reduce((sum, p) => sum + p.playedMs, 0);
    return {
      quarter,
      topGenre: qTaste.genres[0]?.label ?? null,
      topMood: qTaste.moods[0]?.label ?? null,
      minutes: Math.round(ms / 60_000),
      plays: list.length,
    };
  });

  return {
    kind: "yearly",
    year: input.year,
    available: true,
    totalPlays: sortedAsc.length,
    totalMinutes: Math.round(totalPlayedMs / 60_000),
    uniqueTracks,
    topSongs: aggregateTopSongs(sortedAsc, 5),
    topArtists: aggregateTopArtists(sortedAsc, 5),
    streak: computeListeningStreak(
      sortedAsc.map((p) => p.playedAt),
      input.now ?? new Date(),
    ),
    taste: computeTasteSummary(sortedAsc),
    mostSharedFriend: input.mostSharedFriend,
    totalShares: input.totalShares,
    firstSongOfYear: first
      ? {
          title: first.title,
          artist: first.artist,
          source: first.source,
          artworkUrl: first.artworkUrl ?? null,
          playedAt: first.playedAt.toISOString(),
        }
      : null,
    tasteEvolution,
  };
}
