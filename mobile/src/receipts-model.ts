/** Pure rules for ticks, the "New messages" divider and unread totals (no React, no network). */
import type { ReceiptView } from "./api";

export type Tick = "sent" | "delivered" | "read";

type Timed = { id: string; fromMe?: boolean; createdAt: string; plaintext?: string };

function ms(iso: string | null | undefined) {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

/** One tick: on the server. Two: on their phone. Two colored: they opened it (only if both share). */
export function tickFor(message: { fromMe?: boolean; createdAt: string }, receipts: ReceiptView | null | undefined, pending: boolean): Tick | null {
  if (!message.fromMe || pending) return null;
  const at = ms(message.createdAt);
  if (!receipts || Number.isNaN(at)) return "sent";
  if (ms(receipts.peerReadAt) >= at) return "read";
  if (ms(receipts.peerDeliveredAt) >= at) return "delivered";
  return "sent";
}

/** The newest incoming message time to report as read, or null when nothing new was read. */
export function readThroughFor(messages: readonly Timed[], readAt: string | null | undefined): string | null {
  let newest: Timed | null = null;
  for (const message of messages) {
    if (message.fromMe) continue;
    if (!newest || ms(message.createdAt) > ms(newest.createdAt)) newest = message;
  }
  if (!newest) return null;
  const current = ms(readAt);
  return Number.isNaN(current) || ms(newest.createdAt) > current ? newest.createdAt : null;
}

const SYSTEM = /^PM1(?:SYS|WAIT):/;

/**
 * Where the "New messages" divider goes: above the first message from someone else after the
 * read cursor. Without a cursor, the last unreadHint incoming messages count as new.
 */
export function firstUnreadId(messages: readonly Timed[], readAt: string | null | undefined, unreadHint: number): string | null {
  if (unreadHint <= 0) return null;
  const incoming = messages.filter((message) => !message.fromMe && !SYSTEM.test(message.plaintext ?? ""));
  const since = ms(readAt);
  if (!Number.isNaN(since)) return incoming.find((message) => ms(message.createdAt) > since)?.id ?? null;
  return incoming.length ? incoming[Math.max(0, incoming.length - unreadHint)]!.id : null;
}

/** Unread messages across all chats, for the Inbox tab. */
export function unreadTotal(conversations: readonly { unreadCount?: number }[]): number {
  return conversations.reduce((sum, row) => sum + Math.max(0, row.unreadCount ?? 0), 0);
}

export function badgeText(count: number) {
  return count > 99 ? "99+" : String(count);
}

/** Incoming messages that arrived after the one last seen (for the jump-to-latest count). */
export function arrivedIncoming(messages: readonly Timed[], lastSeenId: string | null): number {
  if (!lastSeenId) return 0;
  const index = messages.findIndex((message) => message.id === lastSeenId);
  const after = index === -1 ? messages.slice(-1) : messages.slice(index + 1);
  return after.filter((message) => !message.fromMe).length;
}
