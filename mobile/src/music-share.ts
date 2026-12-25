import { File } from "expo-file-system";
import {
  encodeMusicPayload,
  type MusicChatPayload,
} from "../../frontend/lib/chat-payload";
import {
  encryptOutgoing,
  isUnlocked,
  storeSentMessage,
} from "../../frontend/lib/session";
import { API_URL, api, type Conversation } from "./api";
import type { PlayerTrack } from "./player/types";

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Cache of local neural audio URI -> uploaded backend SharedMusicTrack UUID. */
const uploadedTrackIds = new Map<string, string>();

export type ShareableMusicInput = {
  track: PlayerTrack;
  genre?: string;
  bpm?: number;
  key?: string;
  sharedTrackId?: string;
};

export function isShareableTrack(track: PlayerTrack | null | undefined): boolean {
  if (!track) return false;
  if (track.source === "youtube") {
    return Boolean(track.videoId && YOUTUBE_VIDEO_ID_RE.test(track.videoId));
  }
  if (track.source === "neural") {
    return Boolean(track.uri);
  }
  return false;
}

export function shareableMusicChats(conversations: Conversation[]): Conversation[] {
  return conversations
    .filter((c) => c.type === "DIRECT" && c.peer)
    .sort(
      (a, b) =>
        Date.parse(b.lastMessageAt ?? b.updatedAt) -
        Date.parse(a.lastMessageAt ?? a.updatedAt),
    );
}

export function resolveMusicStreamUrl(url: string): string {
  if (url.startsWith("https://") || url.startsWith("http://")) return url;
  if (url.startsWith("/")) return `${API_URL}${url}`;
  return `${API_URL}/${url}`;
}

export function mimeForAudioUri(uri: string): "audio/mpeg" | "audio/mp4" | "audio/wav" | "audio/ogg" | "audio/webm" {
  const lower = uri.toLowerCase();
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".webm")) return "audio/webm";
  return "audio/mpeg";
}

export function trackFromMusicPayload(
  payload: MusicChatPayload,
  resolvedStreamUrl?: string,
): PlayerTrack {
  if (payload.kind === "youtube") {
    return {
      id: `yt:${payload.videoId}`,
      source: "youtube",
      title: payload.title,
      artist: payload.artist || payload.channel || "YouTube",
      videoId: payload.videoId,
      artworkUrl:
        payload.artworkUrl ||
        `https://i.ytimg.com/vi/${payload.videoId}/hqdefault.jpg`,
      durationMs: payload.durationMs,
    };
  }
  return {
    id: `shared:${payload.trackId}`,
    source: "neural",
    title: payload.title,
    artist: payload.artist || "Sophia Studio",
    artworkUrl: payload.artworkUrl,
    uri: resolvedStreamUrl,
    durationMs: payload.durationMs,
    songId: payload.trackId,
  };
}

export async function shareTrackToChats(input: {
  track: PlayerTrack;
  conversationIds: string[];
  note?: string;
  genre?: string;
  bpm?: number;
  key?: string;
}): Promise<{ sentCount: number; trackId?: string }> {
  if (!isUnlocked()) throw new Error("locked");
  const conversationIds = [...new Set(input.conversationIds)].filter(Boolean);
  if (conversationIds.length === 0) throw new Error("Pick at least one chat.");

  const note = input.note?.trim() || undefined;
  const { track } = input;
  let plaintext: string;
  let sharedTrackId: string | undefined;

  if (track.source === "youtube") {
    if (!track.videoId || !YOUTUBE_VIDEO_ID_RE.test(track.videoId)) {
      throw new Error("This YouTube track cannot be shared.");
    }
    const validated = await api.validateMusicShare({
      kind: "youtube",
      videoId: track.videoId,
      title: track.title.trim().slice(0, 160) || "YouTube Track",
      artist: track.artist.trim().slice(0, 120) || "YouTube",
      channel: track.artist.trim().slice(0, 120) || "YouTube",
      artworkUrl: track.artworkUrl,
      durationMs: track.durationMs,
      conversationIds,
    });
    plaintext = encodeMusicPayload({
      kind: "youtube",
      videoId: validated.videoId,
      title: validated.title,
      artist: validated.artist,
      channel: validated.channel,
      artworkUrl: validated.artworkUrl,
      durationMs: validated.durationMs ?? track.durationMs,
      note,
    });
  } else if (track.source === "neural") {
    if (!track.uri) throw new Error("Render this track before sharing it.");
    const cachedId = uploadedTrackIds.get(track.uri);
    if (cachedId) {
      await api.shareMusicTrack(cachedId, conversationIds);
      sharedTrackId = cachedId;
    } else {
      const file = new File(track.uri);
      const audioBase64 = await file.base64();
      const uploaded = await api.uploadMusicTrack({
        title: track.title.trim().slice(0, 160) || "Sophia Studio Track",
        artist: track.artist.trim().slice(0, 120) || "Sophia Studio",
        durationMs: track.durationMs,
        genre: input.genre,
        bpm: input.bpm,
        key: input.key,
        mimeType: mimeForAudioUri(track.uri),
        audioBase64,
        conversationIds,
      });
      sharedTrackId = uploaded.track.id;
      uploadedTrackIds.set(track.uri, sharedTrackId);
    }
    plaintext = encodeMusicPayload({
      kind: "generated",
      trackId: sharedTrackId,
      title: track.title.trim().slice(0, 160) || "Sophia Studio Track",
      artist: track.artist.trim().slice(0, 120) || "Sophia Studio",
      durationMs: track.durationMs,
      artworkUrl: track.artworkUrl,
      genre: input.genre,
      bpm: input.bpm,
      key: input.key,
      note,
    });
  } else {
    throw new Error("Only Sophia Studio and YouTube tracks can be shared in chat.");
  }

  for (const conversationId of conversationIds) {
    const payload = await encryptOutgoing(conversationId, plaintext);
    const result = await api.sendMessage(conversationId, payload, { pushHint: "music" });
    await storeSentMessage({
      id: result.logicalMessageId,
      conversationId,
      plaintext,
      createdAt: result.createdAt,
    });
  }

  return { sentCount: conversationIds.length, trackId: sharedTrackId };
}
