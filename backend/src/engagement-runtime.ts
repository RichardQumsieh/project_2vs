import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { currentMailConfig, mailEnabled, sendMail } from "./mailer.js";
import { engagementEmailsEnabled } from "./mail-config.js";
import {
  announceUpdate,
  engagementTick,
  type DigestSignalProvider,
  type EmailLevel,
  type EngagementDeps,
  type EngagementKind,
  type EngagementRepo,
  type EngUser,
  type SendRow,
} from "./engagement.js";

const userSelect = {
  id: true, username: true, displayName: true, email: true, emailVerifiedAt: true,
  emailPrefs: true, timezone: true, lastActiveAt: true, createdAt: true,
} satisfies Prisma.UserSelect;

function toRow(row: { id: string; userId: string; kind: string; dedupeKey: string; status: string; attempts: number; payload: Prisma.JsonValue | null; createdAt: Date }): SendRow {
  return {
    ...row,
    kind: row.kind as EngagementKind,
    payload: row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? (row.payload as Record<string, unknown>) : null,
  };
}

export const prismaEngagementRepo: EngagementRepo = {
  getUser: (id) => prisma.user.findUnique({ where: { id }, select: userSelect }),
  async enqueue({ userId, kind, dedupeKey, payload }) {
    try {
      const row = await prisma.emailSend.create({
        data: { userId, kind, dedupeKey, ...(payload ? { payload: payload as Prisma.InputJsonValue } : {}) },
      });
      return toRow(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
      throw error;
    }
  },
  async pending(limit) {
    const rows = await prisma.emailSend.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" }, take: limit });
    return rows.map(toRow);
  },
  async mark(id, patch) {
    await prisma.emailSend.update({ where: { id }, data: patch });
  },
  async lastSentAt(userId) {
    const row = await prisma.emailSend.findFirst({ where: { userId, status: "sent" }, orderBy: { sentAt: "desc" }, select: { sentAt: true } });
    return row?.sentAt ?? null;
  },
  async lastSentOfKind(userId, kind) {
    const row = await prisma.emailSend.findFirst({ where: { userId, kind, status: "sent" }, orderBy: { sentAt: "desc" }, select: { sentAt: true } });
    return row?.sentAt ?? null;
  },
  countSentSince(since) {
    return prisma.emailSend.count({ where: { status: "sent", sentAt: { gte: since } } });
  },
  async verifiedUsers(minLevel: EmailLevel, afterId, limit): Promise<EngUser[]> {
    const levels = minLevel === "all" ? ["all"] : ["essential", "all"];
    return prisma.user.findMany({
      where: { emailVerifiedAt: { not: null }, emailPrefs: { in: levels }, ...(afterId ? { id: { gt: afterId } } : {}) },
      orderBy: { id: "asc" },
      take: limit,
      select: userSelect,
    });
  },
};

/**
 * Digest signals. Chats are end-to-end encrypted, so the server only knows counts of its own records.
 * Other features (promise receipts, deal rooms, group consensus) can add their own with registerDigestSignal.
 */
const providers: DigestSignalProvider[] = [
  async (userId, now) => {
    const count = await prisma.task.count({ where: { ownerUserId: userId, status: "OPEN", dueAt: { lte: new Date(now.getTime() + 7 * 86_400_000) } } });
    return [{ count, singular: "task due soon", plural: "tasks due soon" }];
  },
  async (userId, now) => {
    const count = await prisma.integrationWriteApproval.count({ where: { ownerUserId: userId, status: "PENDING", expiresAt: { gt: now } } });
    return [{ count, singular: "action waiting for your OK", plural: "actions waiting for your OK" }];
  },
  async (userId) => {
    const state = await prisma.notificationState.findUnique({ where: { userId }, select: { badgeCount: true } });
    return [{ count: state?.badgeCount ?? 0, singular: "unseen notification", plural: "unseen notifications" }];
  },
];

export function registerDigestSignal(provider: DigestSignalProvider) {
  providers.push(provider);
}

export function engagementActive() {
  return mailEnabled() && engagementEmailsEnabled() && Boolean(env.API_PUBLIC_ORIGIN);
}

function dailyLimit() {
  const parsed = Number.parseInt(process.env.SOPHIA_EMAIL_DAILY_LIMIT ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 300;
}

export function defaultEngagementDeps(): EngagementDeps {
  return {
    repo: prismaEngagementRepo,
    now: () => new Date(),
    send: sendMail,
    enabled: engagementActive,
    appUrl: () => currentMailConfig()?.appUrl ?? env.FRONTEND_ORIGIN,
    apiOrigin: () => env.API_PUBLIC_ORIGIN ?? "",
    secret: () => env.JWT_SECRET,
    signals: () => providers,
    dailyLimit,
  };
}

/** For the update-notice work: queue and send a "new version available" email to everyone who allows product updates. */
export async function sendUpdateAnnouncement(version: string, notes: string[], url: string) {
  return announceUpdate(defaultEngagementDeps(), { version, notes, url });
}

let started = false;
const TICK_MS = 5 * 60_000;
const SCAN_EVERY_MS = 60 * 60_000;

/** Interval job. Idempotent by design (dedupe keys); a short Redis lock keeps two instances from doing the same tick. */
export function startEngagementScheduler(log: (fields: object) => void) {
  if (started) return;
  started = true;
  if (!engagementActive()) {
    log({ engagementEmails: "off", reason: !mailEnabled() ? "smtp not configured" : !engagementEmailsEnabled() ? "SOPHIA_ENGAGEMENT_EMAILS is not on" : "API_PUBLIC_ORIGIN is not set" });
    return;
  }
  let lastScan = 0;
  const run = async () => {
    try {
      const { redis } = await import("./redis.js");
      const locked = await redis.set("sophia:engagement:tick", String(process.pid), "EX", 240, "NX").catch(() => "OK");
      if (locked !== "OK") return;
      const scan = Date.now() - lastScan >= SCAN_EVERY_MS;
      if (scan) lastScan = Date.now();
      const result = await engagementTick(defaultEngagementDeps(), { scan });
      if (result && (result.queued || result.sent || result.failed)) log({ engagementEmails: result });
    } catch {
      log({ engagementEmails: "tick failed" });
    }
  };
  setTimeout(() => void run(), 30_000).unref?.();
  setInterval(() => void run(), TICK_MS).unref?.();
  log({ engagementEmails: "on" });
}
