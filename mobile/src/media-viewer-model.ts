import {
  parseChatPayload,
  type AlbumChatPayload,
  type ImageChatPayload,
  type VideoChatPayload,
} from "../../frontend/lib/chat-payload";
import type { LocalMessage } from "../../frontend/lib/crypto/types";

type MediaGalleryItemBase = {
  key: string;
  messageId: string;
  logicalMessageId?: string;
  conversationId: string;
  fromMe: boolean;
  senderName: string;
  createdAt: string;
  caption?: string;
  albumIndex?: number;
  albumTotal?: number;
};

export type MediaGalleryItem =
  | (MediaGalleryItemBase & { kind: "image"; payload: ImageChatPayload })
  | (MediaGalleryItemBase & { kind: "video"; payload: VideoChatPayload });

export type AlbumTileLayout = {
  visible: AlbumChatPayload["items"];
  overflowCount: number;
  mode: "single" | "pair" | "triple" | "quad";
};

/**
 * Flatten all photos, album items, and videos from a conversation's messages
 * in chronological order so the fullscreen viewer can swipe across an entire
 * album and seamlessly continue into neighboring media in the chat.
 */
export function extractChatMediaItems(
  messages: readonly Pick<LocalMessage, "id" | "logicalMessageId" | "plaintext" | "fromMe" | "senderUserId" | "createdAt">[],
  conversationId: string,
  senderNameFor: (msg: Pick<LocalMessage, "fromMe" | "senderUserId">) => string,
): MediaGalleryItem[] {
  const ordered = [...messages].sort((a, b) => {
    const ta = Date.parse(a.createdAt || "") || 0;
    const tb = Date.parse(b.createdAt || "") || 0;
    return ta - tb;
  });

  const result: MediaGalleryItem[] = [];
  for (const msg of ordered) {
    const payload = parseChatPayload(msg.plaintext);
    const senderName = senderNameFor(msg);
    if (payload.type === "image") {
      result.push({
        key: `${msg.id}:${payload.id}`,
        messageId: msg.id,
        logicalMessageId: msg.logicalMessageId ?? undefined,
        conversationId,
        kind: "image",
        payload,
        fromMe: Boolean(msg.fromMe),
        senderName,
        createdAt: msg.createdAt,
        caption: payload.caption?.trim() || undefined,
      });
    } else if (payload.type === "album") {
      const total = payload.items.length;
      payload.items.forEach((item, idx) => {
        result.push({
          key: `${msg.id}:${item.id}`,
          messageId: msg.id,
          logicalMessageId: msg.logicalMessageId ?? undefined,
          conversationId,
          kind: "image",
          payload: { type: "image", ...item },
          fromMe: Boolean(msg.fromMe),
          senderName,
          createdAt: msg.createdAt,
          caption: payload.caption?.trim() || undefined,
          albumIndex: idx,
          albumTotal: total,
        });
      });
    } else if (payload.type === "video") {
      result.push({
        key: `${msg.id}:${payload.id}`,
        messageId: msg.id,
        logicalMessageId: msg.logicalMessageId ?? undefined,
        conversationId,
        kind: "video",
        payload,
        fromMe: Boolean(msg.fromMe),
        senderName,
        createdAt: msg.createdAt,
        caption: payload.caption?.trim() || undefined,
      });
    }
  }
  return result;
}

export function findGalleryIndex(items: readonly MediaGalleryItem[], messageId: string, mediaId: string): number {
  const exact = items.findIndex((item) => item.messageId === messageId && item.payload.id === mediaId);
  if (exact >= 0) return exact;
  const byMedia = items.findIndex((item) => item.payload.id === mediaId);
  return byMedia >= 0 ? byMedia : 0;
}

export function formatMediaCounter(index: number, total: number): string {
  if (total <= 0) return "0/0";
  const clamped = Math.max(0, Math.min(total - 1, index));
  return `${clamped + 1}/${total}`;
}

export function formatVideoDuration(seconds: number | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const rounded = Math.max(1, Math.round(seconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

/**
 * Compact album grid: shows at most 4 tiles and reports overflowCount for "+N"
 * on the 4th tile when an album has more than 4 photos.
 */
export function computeAlbumTiles(items: AlbumChatPayload["items"]): AlbumTileLayout {
  if (items.length <= 1) {
    return { visible: items.slice(0, 1), overflowCount: 0, mode: "single" };
  }
  if (items.length === 2) {
    return { visible: items.slice(0, 2), overflowCount: 0, mode: "pair" };
  }
  if (items.length === 3) {
    return { visible: items.slice(0, 3), overflowCount: 0, mode: "triple" };
  }
  return {
    visible: items.slice(0, 4),
    overflowCount: Math.max(0, items.length - 4),
    mode: "quad",
  };
}

/**
 * True when a message is a standalone photo, video, or album with no caption,
 * so the bubble can drop its outer padding and overlay the timestamp on the media.
 */
export function isMediaOnlyMessage(plaintext: string): boolean {
  const payload = parseChatPayload(plaintext);
  if (payload.type === "image" || payload.type === "video" || payload.type === "album") {
    return !payload.caption?.trim();
  }
  return false;
}

export function aspectRatioForMedia(w?: number, h?: number, fallback = 4 / 3): number {
  if (!w || !h || w <= 0 || h <= 0) return fallback;
  return Math.max(0.62, Math.min(1.78, w / h));
}

export function closestAspectRatio(w?: number, h?: number): "1:1" | "16:9" | "9:16" | "4:3" | "3:4" {
  if (!w || !h || w <= 0 || h <= 0) return "1:1";
  const r = w / h;
  if (r >= 1.5) return "16:9";
  if (r >= 1.15) return "4:3";
  if (r <= 0.68) return "9:16";
  if (r <= 0.88) return "3:4";
  return "1:1";
}

export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: "image/jpeg" | "image/png" | "image/webp" } | null {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1] as "image/jpeg" | "image/png" | "image/webp";
  const b64 = match[2]!.replace(/\s+/g, "");
  try {
    const binary = globalThis.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, mime };
  } catch {
    return null;
  }
}
