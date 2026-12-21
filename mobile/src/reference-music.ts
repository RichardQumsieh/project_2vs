/** Licensed iTunes preview helpers and copyright badge copy. */

export type ReferenceTrack = {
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

export function copyrightNotice(year: string, artist: string) {
  const stamp = year.trim() || "—";
  const who = artist.trim() || "Unknown artist";
  return `© / ℗ ${stamp} ${who} — Copyrighted reference preview only`;
}

export function copyrightBadge(track: Pick<ReferenceTrack, "artist" | "album" | "year" | "copyright">) {
  return {
    label: "Copyright · Reference Only",
    line: `${track.artist} · ${track.album} · ${track.year}`,
    notice: track.copyright || copyrightNotice(track.year, track.artist),
  };
}

export function inspiredPrompt(track: Pick<ReferenceTrack, "title" | "artist" | "genre" | "album">) {
  const genre = track.genre || "cinematic";
  return `Compose a brand-new original piece inspired by the mood of ${genre} music like ${track.album || track.title}. Do not copy the melody.`;
}
