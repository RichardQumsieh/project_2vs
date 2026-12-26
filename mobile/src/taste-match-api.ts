import { request } from "./api";
import type { TogetherMedia } from "./listen-together-sync";

export type TasteReason =
  | { kind: "shared_vibe"; mood: string; genre: string }
  | { kind: "shared_artists"; artists: string[] }
  | { kind: "shared_songs"; songs: string[] }
  | { kind: "shared_genre"; genre: string }
  | { kind: "shared_mood"; mood: string }
  | { kind: "different_worlds" };

export type TastePerson = { userId: string; username: string; displayName: string | null; avatarUrl: string | null };

export type TasteMatchResult =
  | {
      status: "ready";
      score: number;
      reasons: TasteReason[];
      breakdown: { artists: number | null; tracks: number | null; genres: number | null; moods: number | null };
    }
  | { status: "insufficient"; missing: "you" | "them" | "both" };

export type TasteMatchResponse =
  | { available: false; reason: "private" | "contacts_only" }
  | { available: true; match: TasteMatchResult; you: TastePerson | null; them: TastePerson | null };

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
  from: string;
  bucket: "shared" | "discovery";
  lovedBy: string[];
  playable: boolean;
  side?: "you" | "them" | "shared";
  contributor?: TastePerson | null;
};

export type PairBlendResponse =
  | { available: false; reason: "private" | "contacts_only" }
  | {
      available: true;
      weekKey: string;
      generatedAt?: string;
      refreshesAt?: string;
      reason?: "insufficient";
      blend: { tracks: BlendTrack[] } | null;
    };

export type GroupMatchSummary =
  | {
      status: "ready";
      score: number;
      pairs: number;
      reasons: TasteReason[];
      closestPair: { a: TastePerson | null; b: TastePerson | null; score: number } | null;
    }
  | { status: "insufficient"; membersWithHistory: number };

export type GroupBlendResponse = {
  conversationId: string;
  conversationType: "DIRECT" | "GROUP";
  memberCount: number;
  includedCount: number;
  includedWithHistory: number;
  included: TastePerson[];
  match: GroupMatchSummary;
  weekKey: string;
  generatedAt?: string;
  refreshesAt?: string;
  reason?: "insufficient";
  blend: { tracks: BlendTrack[] } | null;
};

export const tasteMatchApi = {
  match: (userId: string) =>
    request<TasteMatchResponse>("/users/" + encodeURIComponent(userId) + "/taste-match"),
  pairBlend: (userId: string) =>
    request<PairBlendResponse>("/users/" + encodeURIComponent(userId) + "/taste-blend"),
  groupBlend: (conversationId: string) =>
    request<GroupBlendResponse>("/conversations/" + encodeURIComponent(conversationId) + "/taste-blend"),
};

/** Turns a structured reason into localized text. Label translation is injected so this stays pure. */
export function formatTasteReason(
  reason: TasteReason,
  t: (key: string, vars?: Record<string, string | number>) => string,
  label: (value: string) => string = (v) => v,
  prefix = "tasteMatch",
): string {
  const join = (items: string[]) => {
    const mapped = items.map(label);
    if (mapped.length <= 1) return mapped.join("");
    return mapped.slice(0, -1).join(t(prefix + ".listSep")) + t(prefix + ".listAnd") + mapped[mapped.length - 1];
  };
  switch (reason.kind) {
    case "shared_vibe":
      return t(prefix + ".reasonVibe", { mood: label(reason.mood), genre: label(reason.genre) });
    case "shared_genre":
      return t(prefix + ".reasonGenre", { genre: label(reason.genre) });
    case "shared_mood":
      return t(prefix + ".reasonMood", { mood: label(reason.mood) });
    case "shared_artists":
      return t(prefix + ".reasonArtists", { artists: join(reason.artists) });
    case "shared_songs":
      return t(prefix + ".reasonSongs", { songs: join(reason.songs) });
    default:
      return t(prefix + ".reasonDifferent");
  }
}

export function scoreBand(score: number): "twin" | "high" | "mid" | "low" {
  if (score >= 85) return "twin";
  if (score >= 65) return "high";
  if (score >= 40) return "mid";
  return "low";
}

/** Playable queue for solo / together playback. */
export function playableBlendTracks(tracks: BlendTrack[] | undefined | null): BlendTrack[] {
  return (tracks ?? []).filter((t) => t.playable && (t.videoId || t.sharedTrackId));
}

export function nextBlendIndex(current: number, length: number): number | null {
  if (length <= 0) return null;
  return current + 1 < length ? current + 1 : null;
}

/** Converts a Blend track into Listen Together media, or null if it cannot be played live. */
export function blendTrackToTogetherMedia(track: BlendTrack): TogetherMedia | null {
  if (track.source === "youtube" && track.videoId) {
    return {
      kind: "youtube",
      videoId: track.videoId,
      title: track.title,
      artist: track.artist || "YouTube",
      ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
      ...(track.durationMs ? { durationMs: track.durationMs } : {}),
    };
  }
  if (track.source === "sophia" && track.sharedTrackId) {
    return {
      kind: "generated",
      trackId: track.sharedTrackId,
      title: track.title,
      artist: track.artist || "Sophia Studio",
      ...(track.artworkUrl ? { artworkUrl: track.artworkUrl } : {}),
      ...(track.durationMs ? { durationMs: track.durationMs } : {}),
    };
  }
  return null;
}

