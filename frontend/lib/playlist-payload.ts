export const PLAYLIST_PAYLOAD_PREFIX = "PM1PL:";

export type PlaylistCardPayload = {
  v: 1;
  playlistId: string;
  name: string;
  trackCount: number;
  coverArtworks: string[];
  creatorName?: string;
};

export function encodePlaylistPayload(payload: Omit<PlaylistCardPayload, "v">): string {
  const cleanArtworks = (payload.coverArtworks ?? [])
    .filter((u) => typeof u === "string" && /^https?:\/\//i.test(u.trim()))
    .map((u) => u.trim().slice(0, 500))
    .slice(0, 4);

  const wire: PlaylistCardPayload = {
    v: 1,
    playlistId: payload.playlistId,
    name: payload.name.trim().slice(0, 80) || "Playlist",
    trackCount: Math.max(0, Math.round(payload.trackCount || 0)),
    coverArtworks: cleanArtworks,
    ...(payload.creatorName?.trim()
      ? { creatorName: payload.creatorName.trim().slice(0, 80) }
      : {}),
  };
  return PLAYLIST_PAYLOAD_PREFIX + JSON.stringify(wire);
}

export function parsePlaylistPayload(plaintext: string): PlaylistCardPayload | null {
  if (!plaintext || !plaintext.startsWith(PLAYLIST_PAYLOAD_PREFIX)) return null;
  try {
    const raw = JSON.parse(plaintext.slice(PLAYLIST_PAYLOAD_PREFIX.length)) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.playlistId !== "string" || !raw.playlistId.trim()) return null;
    if (typeof raw.name !== "string" || !raw.name.trim()) return null;
    const coverArtworks = Array.isArray(raw.coverArtworks)
      ? raw.coverArtworks
          .filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u.trim()))
          .map((u) => u.trim().slice(0, 500))
          .slice(0, 4)
      : [];
    const trackCount =
      typeof raw.trackCount === "number" && Number.isFinite(raw.trackCount) && raw.trackCount >= 0
        ? Math.round(raw.trackCount)
        : 0;
    return {
      v: 1,
      playlistId: raw.playlistId.trim(),
      name: raw.name.trim().slice(0, 80),
      trackCount,
      coverArtworks,
      ...(typeof raw.creatorName === "string" && raw.creatorName.trim()
        ? { creatorName: raw.creatorName.trim().slice(0, 80) }
        : {}),
    };
  } catch {
    return null;
  }
}

export function isPlaylistPayload(plaintext: string): boolean {
  return plaintext.startsWith(PLAYLIST_PAYLOAD_PREFIX);
}
