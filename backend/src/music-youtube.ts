/** Official YouTube Data API v3 music search. Falls back to iTunes when no key is set. */

import { searchItunesReference, type ItunesTrack, type ReferenceSearchResult } from "./music-reference.js";

export type YoutubeTrack = {
  videoId: string;
  title: string;
  artist: string;
  artworkUrl: string;
  publishedAt: string;
  channelTitle: string;
  durationMs?: number;
};

export type YoutubeSearchResult = {
  query: string;
  tracks: YoutubeTrack[];
  source: "youtube";
  nextPageToken: string | null;
};

export type UnifiedMusicSearch = {
  query: string;
  source: "youtube" | "itunes";
  youtubeAvailable: boolean;
  fallbackNote: string | null;
  nextPageToken: string | null;
  tracks: Array<YoutubeTrack | ItunesTrack>;
};

type YoutubeSearchItem = {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
  };
};

/**
 * "music" keeps the Studio music search (Music category only).
 * "watch" searches like youtube.com does: every category, relevance order, so
 * freshly uploaded videos that are not filed under Music still show up.
 */
export type YoutubeSearchScope = "music" | "watch";

export function youtubeSearchUrl(
  query: string,
  apiKey: string,
  pageToken?: string | null,
  scope: YoutubeSearchScope = "music",
) {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    ...(scope === "music" ? { videoCategoryId: "10" } : { order: "relevance", safeSearch: "moderate" }),
    videoEmbeddable: "true",
    videoSyndicated: "true",
    maxResults: scope === "watch" ? "25" : "12",
    q: query.trim().slice(0, 120),
    key: apiKey,
  });
  if (pageToken?.trim()) params.set("pageToken", pageToken.trim());
  return `https://www.googleapis.com/youtube/v3/search?${params.toString()}`;
}

export function youtubeVideosUrl(ids: string[], apiKey: string, withStatus = false) {
  const params = new URLSearchParams({
    part: withStatus ? "contentDetails,status" : "contentDetails",
    id: ids.join(","),
    key: apiKey,
  });
  return `https://www.googleapis.com/youtube/v3/videos?${params.toString()}`;
}

export function parseIsoDurationMs(iso: string | undefined): number {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? "");
  if (!match) return 0;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return ((hours * 3600) + (minutes * 60) + seconds) * 1000;
}

export function mapYoutubeTrack(row: YoutubeSearchItem): YoutubeTrack | null {
  const videoId = row.id?.videoId?.trim() ?? "";
  const title = row.snippet?.title?.trim() ?? "";
  if (!videoId || !title) return null;
  const artist = decodeHtmlEntities((row.snippet?.channelTitle ?? "").trim()) || "YouTube";
  const artworkUrl = row.snippet?.thumbnails?.high?.url
    ?? row.snippet?.thumbnails?.medium?.url
    ?? row.snippet?.thumbnails?.default?.url
    ?? "";
  return {
    videoId,
    title: decodeHtmlEntities(title),
    artist,
    artworkUrl,
    publishedAt: row.snippet?.publishedAt ?? "",
    channelTitle: artist,
  };
}

/** YouTube search snippets are HTML-escaped (&amp;, &#39;, &quot;). */
export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => safeCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => safeCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function safeCodePoint(code: number): string {
  try {
    return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
  } catch {
    return "";
  }
}

type VideoDetailsItem = {
  id?: string;
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string };
};

/**
 * Adds durations and, for watch scope, drops videos that cannot play in the embedded
 * player (embedding disabled, not public, not processed, or removed). videos.list costs 1 unit.
 */
async function attachDurations(
  tracks: YoutubeTrack[],
  apiKey: string,
  fetchImpl: typeof fetch,
  filterUnplayable = false,
): Promise<YoutubeTrack[]> {
  if (!tracks.length) return tracks;
  try {
    const response = await fetchImpl(youtubeVideosUrl(tracks.map((track) => track.videoId), apiKey, filterUnplayable));
    if (!response.ok) return tracks;
    const payload = await response.json() as { items?: VideoDetailsItem[] };
    const items = payload.items ?? [];
    const byId = new Map(items.map((item) => [item.id ?? "", item]));
    const withDurations = tracks.map((track) => ({
      ...track,
      durationMs: parseIsoDurationMs(byId.get(track.videoId)?.contentDetails?.duration) || track.durationMs,
    }));
    if (!filterUnplayable || items.length === 0) return withDurations;
    return withDurations.filter((track) => {
      const item = byId.get(track.videoId);
      // Missing from videos.list means private, deleted, or otherwise unavailable.
      if (!item) return false;
      const status = item.status;
      if (!status) return true;
      if (status.embeddable === false) return false;
      if (status.privacyStatus && status.privacyStatus !== "public") return false;
      if (status.uploadStatus && status.uploadStatus !== "processed") return false;
      return true;
    });
  } catch {
    return tracks;
  }
}

export async function searchYoutubeMusic(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  pageToken?: string | null,
  scope: YoutubeSearchScope = "music",
): Promise<YoutubeSearchResult> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed || !apiKey.trim()) return { query: trimmed, tracks: [], source: "youtube", nextPageToken: null };
  const response = await fetchImpl(youtubeSearchUrl(trimmed, apiKey.trim(), pageToken, scope));
  if (!response.ok) return { query: trimmed, tracks: [], source: "youtube", nextPageToken: null };
  const payload = await response.json() as { items?: YoutubeSearchItem[]; nextPageToken?: string };
  const mapped = (payload.items ?? []).map(mapYoutubeTrack).filter((row): row is YoutubeTrack => Boolean(row)).slice(0, scope === "watch" ? 25 : 12);
  const tracks = await attachDurations(mapped, apiKey.trim(), fetchImpl, scope === "watch");
  return { query: trimmed, tracks, source: "youtube", nextPageToken: payload.nextPageToken ?? null };
}

/**
 * Short in-memory cache for watch-scope searches. search.list costs 100 quota units,
 * so repeated identical searches (retyping, reopening the sheet, several people in a
 * chat) reuse a result for a few minutes. The TTL stays short so new uploads appear.
 */
export const WATCH_SEARCH_CACHE_TTL_MS = 3 * 60 * 1000;
const WATCH_SEARCH_CACHE_MAX = 300;
const watchSearchCache = new Map<string, { at: number; value: YoutubeSearchResult }>();

export function clearWatchSearchCache() {
  watchSearchCache.clear();
}

export async function searchYoutubeWatch(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  pageToken?: string | null,
  nowMs: number = Date.now(),
): Promise<YoutubeSearchResult> {
  const trimmed = query.trim().slice(0, 120);
  const cacheKey = trimmed.toLowerCase() + "|" + (pageToken?.trim() ?? "");
  const hit = watchSearchCache.get(cacheKey);
  if (hit && nowMs - hit.at < WATCH_SEARCH_CACHE_TTL_MS) return hit.value;
  const result = await searchYoutubeMusic(trimmed, apiKey, fetchImpl, pageToken, "watch");
  if (result.tracks.length > 0) {
    if (watchSearchCache.size >= WATCH_SEARCH_CACHE_MAX) {
      const oldest = watchSearchCache.keys().next().value;
      if (oldest !== undefined) watchSearchCache.delete(oldest);
    }
    watchSearchCache.delete(cacheKey);
    watchSearchCache.set(cacheKey, { at: nowMs, value: result });
  }
  return result;
}

export async function searchStudioMusic(
  query: string,
  options: { youtubeApiKey?: string | null; fetchImpl?: typeof fetch; pageToken?: string | null; scope?: YoutubeSearchScope } = {},
): Promise<UnifiedMusicSearch> {
  const trimmed = query.trim().slice(0, 120);
  const key = (options.youtubeApiKey ?? "").trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  if (key) {
    try {
      const youtube = options.scope === "watch"
        ? await searchYoutubeWatch(trimmed, key, fetchImpl, options.pageToken)
        : await searchYoutubeMusic(trimmed, key, fetchImpl, options.pageToken);
      if (youtube.tracks.length > 0) {
        return {
          query: trimmed,
          source: "youtube",
          youtubeAvailable: true,
          fallbackNote: null,
          nextPageToken: youtube.nextPageToken,
          tracks: youtube.tracks,
        };
      }
    } catch {
      /* fall through to iTunes */
    }
  }
  const itunes: ReferenceSearchResult = await searchItunesReference(trimmed, fetchImpl);
  return {
    query: trimmed,
    source: "itunes",
    youtubeAvailable: Boolean(key),
    fallbackNote: key
      ? "YouTube search returned no embeddable music videos. Showing iTunes 30-second previews."
      : "YouTube full-song search needs YOUTUBE_API_KEY. Showing iTunes 30-second previews.",
    nextPageToken: null,
    tracks: itunes.tracks,
  };
}
