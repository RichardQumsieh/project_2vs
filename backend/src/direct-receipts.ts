/**
 * Delivery and read receipts for one-to-one chats, plus their unread counts.
 *
 * The server stores two timestamps per member of a DIRECT chat: the newest message their apps have
 * received (directDeliveredAt) and the newest one they have opened (directReadAt). Message contents
 * are never involved. Read status is shown only when BOTH people have read receipts on: turning
 * them off stops sharing yours and stops showing theirs. Delivery ticks are always shown.
 */

/** Chats from before receipts shipped count unread messages from here, not from their first message. */
export const RECEIPTS_START = new Date("2026-12-16T00:00:00.000Z");
export const UNREAD_CAP = 999;

export type DirectMemberState = {
  userId: string;
  joinedAt: Date;
  directReadAt: Date | null;
  directDeliveredAt: Date | null;
  readReceipts: boolean;
};

export type ReceiptView = {
  /** The viewer's own setting. */
  enabled: boolean;
  myReadAt: string | null;
  peerDeliveredAt: string | null;
  /** Null unless both people have read receipts on. */
  peerReadAt: string | null;
};

export function laterOf(left: Date | null | undefined, right: Date | null | undefined): Date | null {
  if (!left) return right ?? null;
  if (!right) return left;
  return left.getTime() >= right.getTime() ? left : right;
}

/** Messages after this moment count as unread for the member. */
export function unreadSince(member: Pick<DirectMemberState, "directReadAt" | "joinedAt">): Date {
  return laterOf(member.directReadAt, laterOf(member.joinedAt, RECEIPTS_START))!;
}

export function receiptView(viewer: DirectMemberState, peer: DirectMemberState | undefined): ReceiptView {
  const share = Boolean(peer && viewer.readReceipts && peer.readReceipts);
  return {
    enabled: viewer.readReceipts,
    myReadAt: viewer.directReadAt?.toISOString() ?? null,
    peerDeliveredAt: laterOf(peer?.directDeliveredAt, share ? peer?.directReadAt : null)?.toISOString() ?? null,
    peerReadAt: share && peer?.directReadAt ? peer.directReadAt.toISOString() : null,
  };
}

/** The new read cursor: never in the future and never moving backwards. */
export function nextReadAt(current: Date | null, requested: Date | undefined, now: Date): Date {
  const target = requested && requested.getTime() < now.getTime() ? requested : now;
  return laterOf(current, target)!;
}

export type UnreadRow = { conversationId: string; logicalMessageId: string | null; id: string; createdAt: Date };

/** Unread messages per chat: one per logical message (envelopes fan out per device), capped. */
export function countUnread(rows: readonly UnreadRow[]): Map<string, { count: number; latest: Date }> {
  const seen = new Map<string, Set<string>>();
  const out = new Map<string, { count: number; latest: Date }>();
  for (const row of rows) {
    const keys = seen.get(row.conversationId) ?? new Set<string>();
    seen.set(row.conversationId, keys);
    const key = row.logicalMessageId ?? row.id;
    const entry = out.get(row.conversationId) ?? { count: 0, latest: row.createdAt };
    if (row.createdAt.getTime() > entry.latest.getTime()) entry.latest = row.createdAt;
    if (!keys.has(key)) {
      keys.add(key);
      entry.count = Math.min(UNREAD_CAP, entry.count + 1);
    }
    out.set(row.conversationId, entry);
  }
  return out;
}

export function memberState(member: {
  userId: string;
  joinedAt: Date;
  directReadAt?: Date | null;
  directDeliveredAt?: Date | null;
  user?: { readReceipts?: boolean | null } | null;
}): DirectMemberState {
  return {
    userId: member.userId,
    joinedAt: member.joinedAt,
    directReadAt: member.directReadAt ?? null,
    directDeliveredAt: member.directDeliveredAt ?? null,
    readReceipts: member.user?.readReceipts !== false,
  };
}
