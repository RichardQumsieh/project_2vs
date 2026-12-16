/** Database and realtime side of one-to-one receipts (pure rules live in direct-receipts.ts). */
import { prisma } from "./db.js";
import { redis } from "./redis.js";
import { countUnread } from "./direct-receipts.js";

/** At most this many envelope rows are scanned per inbox load. */
const UNREAD_SCAN_LIMIT = 20_000;

/** Unread counts for the viewer's DIRECT chats. Quiet messages (reactions, edits, votes) don't count. */
export async function directUnreadCounts(
  viewerUserId: string,
  chats: readonly { conversationId: string; since: Date }[],
): Promise<Map<string, { count: number; latest: Date }>> {
  if (chats.length === 0) return new Map();
  const rows = await prisma.message.findMany({
    where: {
      OR: chats.map((chat) => ({ conversationId: chat.conversationId, createdAt: { gt: chat.since } })),
      quiet: false,
      recipientDevice: { userId: viewerUserId },
      senderDevice: { userId: { not: viewerUserId } },
    },
    select: { conversationId: true, logicalMessageId: true, id: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: UNREAD_SCAN_LIMIT,
  });
  return countUnread(rows);
}

/** Tells the other person's apps to refresh this chat's ticks. Contents-free. */
export async function publishReceipt(conversationId: string, toUserIds: readonly string[]) {
  const payload = JSON.stringify({ type: "receipt", conversationId });
  await Promise.all(toUserIds.map((userId) => redis.publish("user:" + userId, payload).catch(() => undefined)));
}

/** Moves the member's delivered cursor forward to upTo (never back) and pings the other person. */
export async function markDelivered(conversationId: string, userId: string, upTo: Date) {
  const updated = await prisma.conversationMember.updateMany({
    where: {
      conversationId,
      userId,
      OR: [{ directDeliveredAt: null }, { directDeliveredAt: { lt: upTo } }],
    },
    data: { directDeliveredAt: upTo },
  });
  if (updated.count === 0) return;
  const others = await prisma.conversationMember.findMany({
    where: { conversationId, userId: { not: userId } },
    select: { userId: true },
  });
  await publishReceipt(conversationId, others.map((member: { userId: string }) => member.userId));
}

