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

export function youtubeSearchUrl(query: string, apiKey: string, pageToken?: string | null) {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    videoEmbeddable: "true",
    videoSyndicated: "true",
    maxResults: "12",
    q: query.trim().slice(0, 120),
    key: apiKey,
  });
  if (pageToken?.trim()) params.set("pageToken", pageToken.trim());
  return `https://www.googleapis.com/youtube/v3/search?${params.toString()}`;
}

export function youtubeVideosUrl(ids: string[], apiKey: string) {
  const params = new URLSearchParams({
    part: "contentDetails",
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
  const artist = (row.snippet?.channelTitle ?? "").trim() || "YouTube";
  const artworkUrl = row.snippet?.thumbnails?.high?.url
    ?? row.snippet?.thumbnails?.medium?.url
    ?? row.snippet?.thumbnails?.default?.url
    ?? "";
  return {
    videoId,
    title,
    artist,
    artworkUrl,
    publishedAt: row.snippet?.publishedAt ?? "",
    channelTitle: artist,
  };
}

async function attachDurations(tracks: YoutubeTrack[], apiKey: string, fetchImpl: typeof fetch): Promise<YoutubeTrack[]> {
  if (!tracks.length) return tracks;
  try {
    const response = await fetchImpl(youtubeVideosUrl(tracks.map((track) => track.videoId), apiKey));
    if (!response.ok) return tracks;
    const payload = await response.json() as { items?: Array<{ id?: string; contentDetails?: { duration?: string } }> };
    const durations = new Map((payload.items ?? []).map((item) => [item.id ?? "", parseIsoDurationMs(item.contentDetails?.duration)]));
    return tracks.map((track) => ({ ...track, durationMs: durations.get(track.videoId) || track.durationMs }));
  } catch {
    return tracks;
  }
}

export async function searchYoutubeMusic(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  pageToken?: string | null,
): Promise<YoutubeSearchResult> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed || !apiKey.trim()) return { query: trimmed, tracks: [], source: "youtube", nextPageToken: null };
  const response = await fetchImpl(youtubeSearchUrl(trimmed, apiKey.trim(), pageToken));
  if (!response.ok) return { query: trimmed, tracks: [], source: "youtube", nextPageToken: null };
  const payload = await response.json() as { items?: YoutubeSearchItem[]; nextPageToken?: string };
  const mapped = (payload.items ?? []).map(mapYoutubeTrack).filter((row): row is YoutubeTrack => Boolean(row)).slice(0, 12);
  const tracks = await attachDurations(mapped, apiKey.trim(), fetchImpl);
  return { query: trimmed, tracks, source: "youtube", nextPageToken: payload.nextPageToken ?? null };
}

export async function searchStudioMusic(
  query: string,
  options: { youtubeApiKey?: string | null; fetchImpl?: typeof fetch; pageToken?: string | null } = {},
): Promise<UnifiedMusicSearch> {
  const trimmed = query.trim().slice(0, 120);
  const key = (options.youtubeApiKey ?? "").trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  if (key) {
    try {
      const youtube = await searchYoutubeMusic(trimmed, key, fetchImpl, options.pageToken);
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
