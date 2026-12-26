/**
 * Shared pinned messages in a chat (like WhatsApp): pure duration, expiry and ordering logic.
 * The server stores only message keys and times, never message text.
 */
import { request } from "./api";

export const MAX_ACTIVE_PINS = 3;

export const PIN_DURATIONS = ["24h", "7d", "30d", "forever"] as const;
export type PinDuration = (typeof PIN_DURATIONS)[number];

const HOUR = 3_600_000;
const PIN_DURATION_MS: Record<Exclude<PinDuration, "forever">, number> = {
  "24h": 24 * HOUR,
  "7d": 7 * 24 * HOUR,
  "30d": 30 * 24 * HOUR,
};

export type ChatPin = {
  id: string;
  conversationId: string;
  messageKey: string;
  pinnedByUserId: string;
  createdAt: string;
  /** Null means pinned forever. */
  expiresAt: string | null;
};

export function pinDurationMs(duration: PinDuration): number | null {
  return duration === "forever" ? null : PIN_DURATION_MS[duration];
}

/** ISO expiry for a duration chosen at `nowMs`, or null for forever. */
export function pinExpiryFor(duration: PinDuration, nowMs: number): string | null {
  const ms = pinDurationMs(duration);
  return ms === null ? null : new Date(nowMs + ms).toISOString();
}

export function isPinActive(pin: Pick<ChatPin, "expiresAt">, nowMs: number): boolean {
  if (pin.expiresAt === null || pin.expiresAt === undefined) return true;
  const at = Date.parse(pin.expiresAt);
  return Number.isFinite(at) ? at > nowMs : true;
}

/** Active pins only, newest first, never more than the shared limit. */
export function visiblePins(pins: readonly ChatPin[], nowMs: number): ChatPin[] {
  const seen = new Set<string>();
  return pins
    .filter((pin) => isPinActive(pin, nowMs))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .filter((pin) => (seen.has(pin.messageKey) ? false : (seen.add(pin.messageKey), true)))
    .slice(0, MAX_ACTIVE_PINS);
}

/** Milliseconds until the next pin expires, or null when nothing timed is pinned. */
export function msUntilNextExpiry(pins: readonly ChatPin[], nowMs: number): number | null {
  let next: number | null = null;
  for (const pin of pins) {
    if (!pin.expiresAt) continue;
    const at = Date.parse(pin.expiresAt);
    if (!Number.isFinite(at) || at <= nowMs) continue;
    const left = at - nowMs;
    if (next === null || left < next) next = left;
  }
  return next;
}

/** Index shown after tapping the bar: cycles through the pins and wraps around. */
export function nextPinIndex(current: number, count: number): number {
  if (count <= 0) return 0;
  return (Math.max(0, current) + 1) % count;
}

/** Keeps the shown index valid when pins expire or are removed. */
export function clampPinIndex(current: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(0, current), count - 1);
}

export type PinRemaining =
  | { kind: "forever" }
  | { kind: "days"; value: number }
  | { kind: "hours"; value: number }
  | { kind: "minutes"; value: number };

/** Coarse remaining time for the small label on the pinned bar. */
export function pinRemaining(pin: Pick<ChatPin, "expiresAt">, nowMs: number): PinRemaining {
  if (!pin.expiresAt) return { kind: "forever" };
  const left = Math.max(0, Date.parse(pin.expiresAt) - nowMs);
  if (left >= 24 * HOUR) return { kind: "days", value: Math.ceil(left / (24 * HOUR)) };
  if (left >= HOUR) return { kind: "hours", value: Math.ceil(left / HOUR) };
  return { kind: "minutes", value: Math.max(1, Math.ceil(left / 60_000)) };
}

export function isPinned(pins: readonly ChatPin[], messageKey: string, nowMs: number): boolean {
  return pins.some((pin) => pin.messageKey === messageKey && isPinActive(pin, nowMs));
}

// ---- realtime bridge: the thread's socket forwards "pins:updated" frames here ----
type PinsListener = (pins: ChatPin[] | null) => void;
const listeners = new Map<string, Set<PinsListener>>();

export function notePinsFrame(payload: { type?: string; conversationId?: string; pins?: unknown }): boolean {
  if (payload.type !== "pins:updated" || typeof payload.conversationId !== "string") return false;
  const pins = Array.isArray(payload.pins) ? (payload.pins as ChatPin[]).filter((pin) => pin && typeof pin.messageKey === "string") : null;
  listeners.get(payload.conversationId)?.forEach((listener) => listener(pins));
  return true;
}

export function onPinsUpdated(conversationId: string, listener: PinsListener): () => void {
  const set = listeners.get(conversationId) ?? new Set<PinsListener>();
  set.add(listener);
  listeners.set(conversationId, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(conversationId);
  };
}

// ---- API (ids and times only) ----
const base = (conversationId: string) => `/conversations/${encodeURIComponent(conversationId)}/pins`;

export const pinsApi = {
  list: (conversationId: string, cookie?: string | null) =>
    request<{ pins: ChatPin[]; serverNow?: string }>(base(conversationId), {}, cookie),
  pin: (conversationId: string, messageKey: string, duration: PinDuration, cookie?: string | null) =>
    request<{ pins: ChatPin[]; dropped?: string[] }>(base(conversationId), { method: "POST", body: JSON.stringify({ messageKey, duration }) }, cookie),
  unpin: (conversationId: string, messageKey: string, cookie?: string | null) =>
    request<{ pins: ChatPin[] }>(`${base(conversationId)}/${encodeURIComponent(messageKey)}`, { method: "DELETE" }, cookie),
};
