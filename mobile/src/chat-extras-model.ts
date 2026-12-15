/**
 * Pure helpers for the chat extras on mobile: what a catch-up summary reads, in-chat search, and
 * the starred-message list. Kept free of React Native so they run under vitest.
 */
import { assistantVisibleText, isSystemPlaintext, isWaitingPlaintext, messagePreviewText } from "../../frontend/lib/chat-payload";
import { isOverlayPlaintext, messageKey, type FoldableMessage } from "../../frontend/lib/chat-extras";

/** The catch-up pill appears once this many messages arrived since you last spoke. */
export const catchUpMinimum = 8;
/** At most this many of the newest unread messages go into one summary. */
export const catchUpMaxLines = 120;
export const maxStarred = 200;

export type CatchUpLine = { from: string; text: string };

function readable(message: FoldableMessage) {
  return !isOverlayPlaintext(message.plaintext) && !isSystemPlaintext(message.plaintext) && !isWaitingPlaintext(message.plaintext);
}

/**
 * Messages from other people since my last message (or the last unreadCount messages, if the server
 * said more were unread when the chat opened). Oldest first.
 */
export function catchUpMessages<T extends FoldableMessage>(messages: readonly T[], unreadHint = 0): T[] {
  const readableMessages = messages.filter(readable);
  let lastMine = -1;
  for (let index = readableMessages.length - 1; index >= 0; index -= 1) {
    if (readableMessages[index]!.fromMe) { lastMine = index; break; }
  }
  const sinceMine = readableMessages.slice(lastMine + 1).filter((message) => !message.fromMe);
  const hinted = unreadHint > 0 ? readableMessages.slice(-unreadHint).filter((message) => !message.fromMe) : [];
  const chosen = hinted.length > sinceMine.length ? hinted : sinceMine;
  return chosen.slice(-catchUpMaxLines);
}

/** The lines sent for a summary: words only (media becomes "Photo", "Voice note", ...). */
export function catchUpLines(messages: readonly FoldableMessage[], nameOf: (message: FoldableMessage) => string): CatchUpLine[] {
  return messages.flatMap((message) => {
    const text = assistantVisibleText(message.plaintext).trim();
    return text ? [{ from: nameOf(message), text: text.slice(0, 1000) }] : [];
  });
}

/** Lower-case, strip Arabic diacritics and tatweel, and fold common Arabic letter variants. */
export function normalizeForSearch(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

export type SearchHit<T> = { message: T; key: string; text: string; snippet: string };

function snippetAround(text: string, normalized: string, token: string) {
  const at = Math.max(0, normalized.indexOf(token));
  // Normalizing can only drop characters, so the original index is at least as far in.
  const start = Math.max(0, Math.min(text.length, at) - 40);
  const clipped = text.slice(start, start + 140).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + clipped + (start + 140 < text.length ? "…" : "");
}

/** Every word of the query must appear. Newest first. Overlays and system lines are skipped. */
export function searchMessages<T extends FoldableMessage>(messages: readonly T[], query: string, limit = 100): SearchHit<T>[] {
  const tokens = normalizeForSearch(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const hits: SearchHit<T>[] = [];
  for (let index = messages.length - 1; index >= 0 && hits.length < limit; index -= 1) {
    const message = messages[index]!;
    if (!readable(message)) continue;
    const text = messagePreviewText(message.plaintext);
    const normalized = normalizeForSearch(text);
    if (!tokens.every((token) => normalized.includes(token))) continue;
    hits.push({ message, key: messageKey(message), text, snippet: snippetAround(text, normalized, tokens[0]!) });
  }
  return hits;
}

/** Starred messages, newest first, from the ones loaded in the thread. */
export function starredMessages<T extends FoldableMessage>(messages: readonly T[], starred: readonly string[]): SearchHit<T>[] {
  const wanted = new Set(starred);
  const hits: SearchHit<T>[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const key = messageKey(message);
    if (!wanted.has(key) || !readable(message)) continue;
    const text = messagePreviewText(message.plaintext);
    hits.push({ message, key, text, snippet: text.slice(0, 140) });
  }
  return hits;
}

export function toggleStar(current: readonly string[], key: string): string[] {
  if (current.includes(key)) return current.filter((item) => item !== key);
  return [key, ...current].slice(0, maxStarred);
}

export function parseStarred(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length <= 120).slice(0, maxStarred) : [];
  } catch {
    return [];
  }
}

/** SecureStore keys allow only [A-Za-z0-9._-]. */
export function starredStorageKey(conversationId: string) {
  return "sophia_starred_" + conversationId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
}
