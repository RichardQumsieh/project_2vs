/**
 * Forwarding a message to other chats, end to end encrypted.
 *
 * The forwarding phone already holds the decrypted message. It takes the plaintext, gives every
 * attachment a fresh key (see crypto/rekey.ts) uploaded into the destination chat, marks the copy
 * as forwarded and sends it like a new message, encrypted for each destination's members.
 *
 * The "forwarded" mark is readable by older apps without breaking them:
 *  - attachments, albums and locations: a "fwd": true field in their JSON (older apps drop it);
 *  - text: the invisible trailer from link-preview.ts with fwd: 1 (older apps show only the text).
 */
import { isExtrasPlaintext, isPollPlaintext } from "./chat-extras";
import {
  albumPayloadPrefix,
  filePayloadPrefix,
  imagePayloadPrefix,
  locationPayloadPrefix,
  parseChatPayload,
  videoPayloadPrefix,
  voicePayloadPrefix,
} from "./chat-payload";
import { attachTrailer, splitLinkPreview } from "./link-preview";

export type ForwardKind = "text" | "image" | "video" | "voice" | "file" | "album" | "location";
export const MAX_FORWARD_TARGETS = 10;

const JSON_PREFIXES = [imagePayloadPrefix, videoPayloadPrefix, voicePayloadPrefix, filePayloadPrefix, albumPayloadPrefix, locationPayloadPrefix];
/** Other structured payloads (mini-apps, deals, promises, calls...) belong to the chat they were sent in. */
const STRUCTURED = /^PM1[A-Z]+F?:/;

function jsonPrefix(plaintext: string) {
  return JSON_PREFIXES.find((prefix) => plaintext.startsWith(prefix)) ?? null;
}

/** What kind of message this is for forwarding, or null when it can't be forwarded. */
export function forwardKind(plaintext: string): ForwardKind | null {
  if (!plaintext || isExtrasPlaintext(plaintext) || isPollPlaintext(plaintext)) return null;
  const payload = parseChatPayload(plaintext);
  switch (payload.type) {
    case "text":
      if (!payload.text.trim()) return null;
      return STRUCTURED.test(payload.text) ? null : "text";
    case "reply":
      return payload.body.trim() ? "text" : null;
    case "image":
    case "video":
    case "voice":
    case "file":
    case "album":
    case "location":
      return payload.type;
    default:
      return null;
  }
}

/** The content to forward: replies lose their quote, text keeps its link preview. */
export function forwardContent(plaintext: string): string | null {
  const kind = forwardKind(plaintext);
  if (!kind) return null;
  const payload = parseChatPayload(plaintext);
  if (payload.type === "reply") return payload.body;
  return plaintext;
}

export function markForwarded(plaintext: string): string {
  const prefix = jsonPrefix(plaintext);
  if (prefix) {
    const body = JSON.parse(plaintext.slice(prefix.length)) as Record<string, unknown>;
    return prefix + JSON.stringify({ ...body, fwd: true });
  }
  const split = splitLinkPreview(plaintext);
  return attachTrailer(split.text, { preview: split.preview, forwarded: true });
}

export function isForwardedPlaintext(plaintext: string): boolean {
  const prefix = jsonPrefix(plaintext);
  if (prefix) {
    try {
      return (JSON.parse(plaintext.slice(prefix.length)) as { fwd?: unknown }).fwd === true;
    } catch {
      return false;
    }
  }
  return plaintext.includes("\u{E0001}") && splitLinkPreview(plaintext).forwarded;
}

export type MediaRef = { id: string; k: string; n: string; bytes: number };

/** The encrypted attachments a message points at (each lives in one chat's storage). */
export function mediaRefs(plaintext: string): MediaRef[] {
  const payload = parseChatPayload(plaintext);
  if (payload.type === "image" || payload.type === "video" || payload.type === "voice" || payload.type === "file") {
    return [{ id: payload.id, k: payload.k, n: payload.n, bytes: payload.bytes }];
  }
  if (payload.type === "album") return payload.items.map((item) => ({ id: item.id, k: item.k, n: item.n, bytes: item.bytes }));
  return [];
}

/** Points the message at re-keyed copies of its attachments (by the old attachment id). */
export function withMediaRefs(plaintext: string, replacements: ReadonlyMap<string, MediaRef>): string {
  const prefix = jsonPrefix(plaintext);
  if (!prefix || replacements.size === 0) return plaintext;
  const body = JSON.parse(plaintext.slice(prefix.length)) as Record<string, unknown> & { items?: Record<string, unknown>[] };
  const swap = (item: Record<string, unknown>) => {
    const next = typeof item.id === "string" ? replacements.get(item.id) : undefined;
    return next ? { ...item, id: next.id, k: next.k, n: next.n, bytes: next.bytes } : item;
  };
  const updated = Array.isArray(body.items) ? { ...body, items: body.items.map(swap) } : swap(body);
  return prefix + JSON.stringify(updated);
}
