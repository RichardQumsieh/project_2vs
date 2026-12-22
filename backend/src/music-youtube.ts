/** Official YouTube Data API v3 music search. Falls back to iTunes when no key is set. */

import { searchItunesReference, type ItunesTrack, type ReferenceSearchResult } from "./music-reference.js";

export type YoutubeTrack = {
  videoId: string;
  title: string;
  artist: string;
  artworkUrl: string;
  publishedAt: string;
  channelTitle: string;
};

export type YoutubeSearchResult = {
  query: string;
  tracks: YoutubeTrack[];
  source: "youtube";
};

export type UnifiedMusicSearch = {
  query: string;
  source: "youtube" | "itunes";
  youtubeAvailable: boolean;
  fallbackNote: string | null;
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

export function youtubeSearchUrl(query: string, apiKey: string) {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    videoEmbeddable: "true",
    videoSyndicated: "true",
    maxResults: "8",
    q: query.trim().slice(0, 120),
    key: apiKey,
  });
  return `https://www.googleapis.com/youtube/v3/search?${params.toString()}`;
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

export async function searchYoutubeMusic(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<YoutubeSearchResult> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed || !apiKey.trim()) return { query: trimmed, tracks: [], source: "youtube" };
  const response = await fetchImpl(youtubeSearchUrl(trimmed, apiKey.trim()));
  if (!response.ok) return { query: trimmed, tracks: [], source: "youtube" };
  const payload = await response.json() as { items?: YoutubeSearchItem[] };
  const tracks = (payload.items ?? []).map(mapYoutubeTrack).filter((row): row is YoutubeTrack => Boolean(row)).slice(0, 8);
  return { query: trimmed, tracks, source: "youtube" };
}

export async function searchStudioMusic(
  query: string,
  options: { youtubeApiKey?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<UnifiedMusicSearch> {
  const trimmed = query.trim().slice(0, 120);
  const key = (options.youtubeApiKey ?? "").trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  if (key) {
    try {
      const youtube = await searchYoutubeMusic(trimmed, key, fetchImpl);
      if (youtube.tracks.length > 0) {
        return {
          query: trimmed,
          source: "youtube",
          youtubeAvailable: true,
          fallbackNote: null,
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
    tracks: itunes.tracks,
  };
}
