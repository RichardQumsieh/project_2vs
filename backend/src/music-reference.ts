/** Public iTunes Search API adapter for licensed 30-second reference previews. */

export type ItunesTrack = {
  trackId: number;
  title: string;
  artist: string;
  album: string;
  year: string;
  artworkUrl: string;
  previewUrl: string;
  trackViewUrl: string;
  genre: string;
  copyright: string;
};

export type ReferenceSearchResult = {
  query: string;
  tracks: ItunesTrack[];
  source: "itunes";
};

type ItunesRow = {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  releaseDate?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackViewUrl?: string;
  primaryGenreName?: string;
};

export function copyrightNotice(year: string, artist: string) {
  const stamp = year.trim() || "—";
  const who = artist.trim() || "Unknown artist";
  return `© / ℗ ${stamp} ${who} — Copyrighted reference preview only`;
}

export function mapItunesTrack(row: ItunesRow): ItunesTrack | null {
  if (!row.previewUrl || !row.trackName || !row.artistName) return null;
  const year = typeof row.releaseDate === "string" && row.releaseDate.length >= 4 ? row.releaseDate.slice(0, 4) : "";
  const artist = row.artistName.trim();
  return {
    trackId: typeof row.trackId === "number" ? row.trackId : 0,
    title: row.trackName.trim(),
    artist,
    album: (row.collectionName ?? "").trim(),
    year,
    artworkUrl: (row.artworkUrl100 ?? "").replace("100x100bb", "300x300bb"),
    previewUrl: row.previewUrl,
    trackViewUrl: row.trackViewUrl ?? "",
    genre: (row.primaryGenreName ?? "").trim(),
    copyright: copyrightNotice(year, artist),
  };
}

export function itunesSearchUrl(query: string) {
  const term = encodeURIComponent(query.trim().slice(0, 120));
  return `https://itunes.apple.com/search?media=music&entity=song&limit=6&term=${term}`;
}

export async function searchItunesReference(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReferenceSearchResult> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed) return { query: "", tracks: [], source: "itunes" };
  const response = await fetchImpl(itunesSearchUrl(trimmed));
  if (!response.ok) return { query: trimmed, tracks: [], source: "itunes" };
  const payload = await response.json() as { results?: ItunesRow[] };
  const tracks = (payload.results ?? []).map(mapItunesTrack).filter((row): row is ItunesTrack => Boolean(row)).slice(0, 6);
  return { query: trimmed, tracks, source: "itunes" };
}
