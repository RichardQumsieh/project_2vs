import { prisma } from "./db.js";
import { directKeyFor } from "./util.js";

/**
 * Returns every userId that has a block relationship with userId (either direction).
 * Symmetric invisibility: blocked users cannot find, message, call, or view Glows of each other.
 */
export async function getBlockedUserIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.userBlock.findMany({
    where: {
      OR: [{ blockerUserId: userId }, { blockedUserId: userId }],
    },
    select: { blockerUserId: true, blockedUserId: true },
  });
  const set = new Set<string>();
  for (const row of rows) {
    if (row.blockerUserId !== userId) set.add(row.blockerUserId);
    if (row.blockedUserId !== userId) set.add(row.blockedUserId);
  }
  return set;
}

export async function isBlockedBetween(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const hit = await prisma.userBlock.findFirst({
    where: {
      OR: [
        { blockerUserId: a, blockedUserId: b },
        { blockerUserId: b, blockedUserId: a },
      ],
    },
    select: { blockerUserId: true },
  });
  return Boolean(hit);
}

export async function hasBlocked(blockerUserId: string, blockedUserId: string): Promise<boolean> {
  if (blockerUserId === blockedUserId) return false;
  const hit = await prisma.userBlock.findUnique({
    where: { blockerUserId_blockedUserId: { blockerUserId, blockedUserId } },
    select: { blockerUserId: true },
  });
  return Boolean(hit);
}

export async function blockUser(blockerUserId: string, blockedUserId: string): Promise<void> {
  await prisma.userBlock.upsert({
    where: { blockerUserId_blockedUserId: { blockerUserId, blockedUserId } },
    create: { blockerUserId, blockedUserId },
    update: {},
  });
  // Decline any pending direct message request between these two users.
  const key = directKeyFor(blockerUserId, blockedUserId);
  await prisma.conversation.updateMany({
    where: { directKey: key, requestStatus: "pending" },
    data: { requestStatus: "declined" },
  });
}

export async function unblockUser(blockerUserId: string, blockedUserId: string): Promise<void> {
  await prisma.userBlock.deleteMany({
    where: { blockerUserId, blockedUserId },
  });
}

export async function listMyBlockedUsers(blockerUserId: string) {
  const rows = await prisma.userBlock.findMany({
    where: { blockerUserId },
    include: {
      blocked: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          avatarConfig: true,
          greetingText: true,
          greetingAnimation: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({ user: row.blocked, blockedAt: row.createdAt.toISOString() }));
}
