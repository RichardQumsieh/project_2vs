import { Directory, File, Paths } from "expo-file-system";
import { API_URL } from "./api";
import { glowsApi } from "./glows-api";
import { GLOW_MUSIC_CLIP_MAX_MS, GLOW_MUSIC_CLIP_MIN_MS, type GlowMusic } from "./glows-model";
import { listSavedSongs, saveSong } from "./studio-library";
import { loadPlayerSnapshot, savePlayerSnapshot } from "./player/persistence";
import { toggleLiked } from "./player/queue-store";
import { isShareableTrack, mimeForAudioUri } from "./music-share";
import { trackFromSong } from "./player/track-map";
import type { PlayerTrack } from "./player/types";
import { localArrangement } from "./music-model";

export const CLIP_CHOICES_MS = [15_000, 20_000, 30_000] as const;

export function clampClip(startMs: number, clipMs: number, durationMs?: number) {
  const clip = Math.max(GLOW_MUSIC_CLIP_MIN_MS, Math.min(GLOW_MUSIC_CLIP_MAX_MS, Math.round(clipMs)));
  let start = Math.max(0, Math.round(startMs));
  if (durationMs && durationMs > clip) start = Math.min(start, durationMs - clip);
  return { clipStartMs: start, clipDurationMs: clip };
}

/** Start positions offered by the picker: every 5 s while a full clip still fits. */
export function clipStartOptions(durationMs: number | undefined, clipMs: number) {
  if (!durationMs || durationMs <= clipMs) return [0];
  const out: number[] = [];
  for (let start = 0; start <= durationMs - clipMs; start += 5000) out.push(start);
  const last = durationMs - clipMs;
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

export function formatClipTime(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

export function glowMusicFromTrack(track: PlayerTrack, clip: { clipStartMs: number; clipDurationMs: number }, placement: "full" | "sticker", trackId?: string): GlowMusic {
  if (track.source === "youtube") {
    return {
      source: "youtube",
      videoId: track.videoId,
      title: track.title.slice(0, 160) || "YouTube",
      artist: (track.artist || "YouTube").slice(0, 120),
      artworkUrl: track.artworkUrl || (track.videoId ? "https://i.ytimg.com/vi/" + track.videoId + "/hqdefault.jpg" : undefined),
      durationMs: track.durationMs,
      ...clip,
      placement,
    };
  }
  return {
    source: "generated",
    trackId,
    title: track.title.slice(0, 160) || "Sophia Studio",
    artist: (track.artist || "Sophia Studio").slice(0, 120),
    artworkUrl: track.artworkUrl && /^https?:/.test(track.artworkUrl) ? track.artworkUrl : undefined,
    durationMs: track.durationMs,
    ...clip,
    placement,
  };
}

/** Uploads a local generated track once so the Glow can reference it by id. */
const uploaded = new Map<string, string>();
export async function ensureSharedTrackId(track: PlayerTrack): Promise<string> {
  if (!track.uri) throw new Error("Render this track before sharing it.");
  if (/^https?:/.test(track.uri) && track.songId && /^[0-9a-f-]{36}$/i.test(track.songId)) return track.songId;
  const cached = uploaded.get(track.uri);
  if (cached) return cached;
  const { api } = await import("./api");
  const audioBase64 = await new File(track.uri).base64();
  const result = await api.uploadMusicTrack({
    title: track.title.slice(0, 160) || "Sophia Studio",
    artist: (track.artist || "Sophia Studio").slice(0, 120),
    durationMs: track.durationMs,
    mimeType: mimeForAudioUri(track.uri),
    audioBase64,
  });
  uploaded.set(track.uri, result.track.id);
  return result.track.id;
}

export async function glowMusicStreamUrl(glowId: string) {
  const result = await glowsApi.music(glowId);
  return result.url.startsWith("/") ? API_URL + result.url : result.url;
}

/** Songs the composer can attach: saved generated songs and liked Studio/YouTube tracks. */
export async function composerMusicChoices(): Promise<PlayerTrack[]> {
  const [songs, snapshot] = await Promise.all([listSavedSongs().catch(() => []), loadPlayerSnapshot().catch(() => null)]);
  const out: PlayerTrack[] = [];
  const seen = new Set<string>();
  for (const song of songs) {
    const track = trackFromSong(song);
    if (track && isShareableTrack(track) && !seen.has(track.id)) { seen.add(track.id); out.push(track); }
  }
  for (const track of snapshot?.liked ?? []) {
    if (isShareableTrack(track) && !seen.has(track.id)) { seen.add(track.id); out.push(track); }
  }
  return out;
}


/** Saves a Glow's song for this viewer: generated audio is downloaded while the Glow is live. */
export async function addGlowMusicToLibrary(glowId: string, music: GlowMusic): Promise<"saved" | "liked"> {
  if (music.source === "generated" && music.trackId) {
    const url = await glowMusicStreamUrl(glowId);
    const folder = new Directory(Paths.document, "sophia-songs");
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    const target = new File(folder, "glow-" + music.trackId + ".mp3");
    const downloaded = await File.downloadFileAsync(url, target, { idempotent: true });
    await saveSong({ title: music.title, arrangement: { ...localArrangement("en", music.title), title: music.title }, vocalUri: null, neuralUri: downloaded.uri, engine: "neural" });
    return "saved";
  }
  const snapshot = await loadPlayerSnapshot();
  const track: PlayerTrack = {
    id: "yt:" + music.videoId,
    source: "youtube",
    title: music.title,
    artist: music.artist,
    videoId: music.videoId,
    artworkUrl: music.artworkUrl,
    durationMs: music.durationMs,
  };
  if (!snapshot.liked.some((row) => row.id === track.id)) {
    await savePlayerSnapshot({ ...snapshot, liked: toggleLiked(snapshot.liked, track) });
  }
  return "liked";
}
