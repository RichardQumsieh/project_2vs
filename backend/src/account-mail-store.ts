import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { MAX_ATTEMPTS, RESET_LOCK_MINUTES, type AccountMailRepo, type ChallengeRec, type ChallengePurpose, type UserRec } from "./account-mail.js";

const userSelect = {
  id: true,
  username: true,
  email: true,
  displayName: true,
  emailVerifiedAt: true,
  pendingEmail: true,
  totpSecret: true,
  emailPrefs: true,
  timezone: true,
  resetLockedUntil: true,
} satisfies Prisma.UserSelect;

function toChallenge(row: {
  id: string; userId: string; purpose: string; email: string; codeHash: string; linkHash: string | null;
  attempts: number; expiresAt: Date; consumedAt: Date | null; createdAt: Date;
}): ChallengeRec {
  return { ...row, purpose: row.purpose as ChallengePurpose };
}

class Rollback extends Error {}

export const prismaAccountMailRepo: AccountMailRepo = {
  findUserByIdentifier(identifier) {
    return prisma.user.findFirst({
      where: identifier.includes("@") ? { email: identifier } : { username: identifier },
      select: userSelect,
    });
  },
  findUserById(id) {
    return prisma.user.findUnique({ where: { id }, select: userSelect });
  },
  async emailTaken(email, exceptUserId) {
    const found = await prisma.user.findFirst({
      where: { email, NOT: { id: exceptUserId } },
      select: { id: true },
    });
    return Boolean(found);
  },
  async createChallenge(input) {
    const row = await prisma.$transaction(async (tx) => {
      await tx.emailChallenge.updateMany({
        where: { userId: input.userId, purpose: input.purpose, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.emailChallenge.create({ data: input });
    });
    return toChallenge(row);
  },
  async deleteChallenge(id) {
    await prisma.emailChallenge.deleteMany({ where: { id } });
  },
  async latestChallenge(userId, purpose) {
    const row = await prisma.emailChallenge.findFirst({ where: { userId, purpose }, orderBy: { createdAt: "desc" } });
    return row ? toChallenge(row) : null;
  },
  countChallengesSince(userId, purpose, since) {
    return prisma.emailChallenge.count({ where: { userId, purpose, createdAt: { gte: since } } });
  },
  async challengeByLink(linkHash) {
    const row = await prisma.emailChallenge.findUnique({ where: { linkHash } });
    return row ? toChallenge(row) : null;
  },
  async addAttempt(id) {
    const row = await prisma.emailChallenge.update({ where: { id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
    return row.attempts;
  },
  async setPendingEmail(userId, email) {
    await prisma.user.update({ where: { id: userId }, data: { pendingEmail: email } });
  },
  async verifyEmail({ userId, challengeId, email, now }) {
    try {
      return await prisma.$transaction(async (tx) => {
        const consumed = await tx.emailChallenge.updateMany({
          where: { id: challengeId, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: MAX_ATTEMPTS } },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) return "stale" as const;
        await tx.user.update({ where: { id: userId }, data: { email, emailVerifiedAt: now, pendingEmail: null } });
        return "ok" as const;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "conflict";
      throw error;
    }
  },
  countRecoveryCodes(userId) {
    return prisma.recoveryCode.count({ where: { userId, usedAt: null } });
  },
  async recoveryCodeExists(userId, codeHash) {
    const row = await prisma.recoveryCode.findFirst({ where: { userId, codeHash, usedAt: null }, select: { id: true } });
    return Boolean(row);
  },
  async replaceRecoveryCodes(userId, hashes) {
    await prisma.$transaction([
      prisma.recoveryCode.deleteMany({ where: { userId } }),
      prisma.recoveryCode.createMany({ data: hashes.map((codeHash) => ({ userId, codeHash })) }),
    ]);
  },
  async recordResetFailure(userId, now) {
    const user = await prisma.user.update({ where: { id: userId }, data: { resetFailures: { increment: 1 } }, select: { resetFailures: true } });
    if (user.resetFailures >= MAX_ATTEMPTS) {
      await prisma.user.update({
        where: { id: userId },
        data: { resetFailures: 0, resetLockedUntil: new Date(now.getTime() + RESET_LOCK_MINUTES * 60_000) },
      });
    }
  },
  async applyPasswordReset({ userId, passwordHash, now, challengeId, recoveryCodeHashes }) {
    try {
      await prisma.$transaction(async (tx) => {
        if (challengeId) {
          const consumed = await tx.emailChallenge.updateMany({
            where: { id: challengeId, consumedAt: null, expiresAt: { gt: now } },
            data: { consumedAt: now },
          });
          if (consumed.count !== 1) throw new Rollback();
        }
        for (const codeHash of recoveryCodeHashes) {
          const used = await tx.recoveryCode.updateMany({ where: { userId, codeHash, usedAt: null }, data: { usedAt: now } });
          if (used.count !== 1) throw new Rollback();
        }
        await tx.user.update({
          where: { id: userId },
          data: {
            passwordHash,
            vaultVersion: { increment: 1 },
            pendingTotpSecret: null,
            totpSetupExpiresAt: null,
            resetFailures: 0,
            resetLockedUntil: null,
          },
        });
        await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
        await tx.trustedBrowser.deleteMany({ where: { userId } });
        await tx.device.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
        await tx.emailChallenge.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: now } });
        await tx.authToken.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: now } });
      });
      return true;
    } catch (error) {
      if (error instanceof Rollback) return false;
      throw error;
    }
  },
};

export type { UserRec };
