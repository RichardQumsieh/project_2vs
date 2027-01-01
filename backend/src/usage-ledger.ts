/**
 * Reserve-then-settle usage ledger and per-user entitlements.
 *
 * Every long video job and chat turn estimates its worst-case cost up front,
 * reserves that budget before starting so it NEVER stops halfway, and settles
 * the real usage when done — refunding any unused reserve.
 *
 * Payment provider integration is intentionally NOT wired yet (see TODO hooks).
 */

import type { prisma } from "./db.js";
import { BILLING_PLANS, VIDEO_CREDITS_PER_SECOND, type FairUseDailyCap } from "./billing-constants.js";
import { billingEnabled } from "./env.js";
import { planIsEntitled } from "./plans.js";

type Db = typeof prisma;

export type UsageTier = "free" | "pro" | "studio";
export type VideoResolution = "480p" | "720p" | "1080p";

export const TIER_ENTITLEMENTS: Record<
  UsageTier,
  {
    label: string;
    maxVideoSeconds: number;
    monthlyGrantCredits: number;
    paid: boolean;
    videoAllowed: boolean;
    fairUseDaily: FairUseDailyCap;
  }
> = {
  free: {
    label: BILLING_PLANS.free.label,
    maxVideoSeconds: BILLING_PLANS.free.maxVideoSeconds,
    monthlyGrantCredits: BILLING_PLANS.free.monthlyGrantCredits,
    paid: BILLING_PLANS.free.paid,
    videoAllowed: BILLING_PLANS.free.videoAllowed,
    fairUseDaily: BILLING_PLANS.free.fairUseDaily,
  },
  pro: {
    label: BILLING_PLANS.pro.label,
    maxVideoSeconds: BILLING_PLANS.pro.maxVideoSeconds,
    monthlyGrantCredits: BILLING_PLANS.pro.monthlyGrantCredits,
    paid: BILLING_PLANS.pro.paid,
    videoAllowed: BILLING_PLANS.pro.videoAllowed,
    fairUseDaily: BILLING_PLANS.pro.fairUseDaily,
  },
  studio: {
    label: BILLING_PLANS.studio.label,
    maxVideoSeconds: BILLING_PLANS.studio.maxVideoSeconds,
    monthlyGrantCredits: BILLING_PLANS.studio.monthlyGrantCredits,
    paid: BILLING_PLANS.studio.paid,
    videoAllowed: BILLING_PLANS.studio.videoAllowed,
    fairUseDaily: BILLING_PLANS.studio.fairUseDaily,
  },
};

/**
 * Credit pricing table. Video rates are raised (18 / 28 / 42 cr/s) so heavy
 * video usage remains profitable after Play's 15% fee and upstream video API costs.
 */
export const USAGE_PRICING = {
  videoCreditsPerSecond: VIDEO_CREDITS_PER_SECOND as Record<VideoResolution, number>,
  chatInputCreditsPer1kTokens: 1,
  chatOutputCreditsPer1kTokens: 3,
  minChatTurnCredits: 1,
  maxClipSeconds: 10,
} as const;

const PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

export function normalizeTier(raw: string | null | undefined): UsageTier {
  if (raw === "pro" || raw === "studio") return raw;
  return "free";
}

export function normalizeResolution(raw: string | null | undefined): VideoResolution {
  if (raw === "720p" || raw === "1080p") return raw;
  return "480p";
}

export type VideoCostEstimate = {
  durationSeconds: number;
  resolution: VideoResolution;
  clipCount: number;
  perSecondCredits: number;
  estimatedCredits: number;
};

export function estimateVideoCost(input: {
  durationSeconds: number;
  resolution?: string | null;
  maxClipSeconds?: number;
}): VideoCostEstimate {
  const durationSeconds = Math.max(2, Math.min(3600, Math.round(input.durationSeconds)));
  const resolution = normalizeResolution(input.resolution);
  const maxClip = Math.max(2, Math.min(10, Math.round(input.maxClipSeconds ?? USAGE_PRICING.maxClipSeconds)));
  const clipCount = Math.max(1, Math.ceil(durationSeconds / maxClip));
  const perSecondCredits = USAGE_PRICING.videoCreditsPerSecond[resolution];
  const estimatedCredits = durationSeconds * perSecondCredits;
  return { durationSeconds, resolution, clipCount, perSecondCredits, estimatedCredits };
}

export function estimateChatTurnCost(input: {
  estimatedInputTokens: number;
  maxOutputTokens: number;
  maxContinuations?: number;
}): { estimatedCredits: number; maxTotalOutputTokens: number } {
  const inputTokens = Math.max(0, Math.round(input.estimatedInputTokens));
  const maxContinuations = Math.max(0, Math.round(input.maxContinuations ?? 2));
  const maxTotalOutputTokens = Math.max(200, Math.round(input.maxOutputTokens)) * (1 + maxContinuations);
  const inCredits = Math.ceil((inputTokens / 1000) * USAGE_PRICING.chatInputCreditsPer1kTokens);
  const outCredits = Math.ceil((maxTotalOutputTokens / 1000) * USAGE_PRICING.chatOutputCreditsPer1kTokens);
  return {
    estimatedCredits: Math.max(USAGE_PRICING.minChatTurnCredits, inCredits + outCredits),
    maxTotalOutputTokens,
  };
}

export function actualChatTurnCredits(input: { inputTokens: number; outputTokens: number }): number {
  const inCredits = Math.ceil((Math.max(0, input.inputTokens) / 1000) * USAGE_PRICING.chatInputCreditsPer1kTokens);
  const outCredits = Math.ceil((Math.max(0, input.outputTokens) / 1000) * USAGE_PRICING.chatOutputCreditsPer1kTokens);
  return Math.max(USAGE_PRICING.minChatTurnCredits, inCredits + outCredits);
}

export type UsageAccountSnapshot = {
  userId: string;
  tier: UsageTier;
  balanceCredits: number;
  reservedCredits: number;
  monthlyGrantCredits: number;
  maxVideoSeconds: number;
  periodStart: Date;
};

export type ReservationRecord = {
  id: string;
  userId: string;
  kind: "video" | "chat";
  referenceId: string;
  status: "reserved" | "settled" | "refunded";
  estimatedCredits: number;
  settledCredits: number | null;
  refundedCredits: number | null;
  metaJson: string | null;
  createdAt: Date;
  settledAt: Date | null;
};

export type FairUseCheckResult =
  | { ok: true; usedToday: number; dailyLimit: number }
  | { ok: false; code: "video_paid_only" | "fair_use_exceeded"; message: string; usedToday: number; dailyLimit: number; tier: UsageTier };

export type ReserveResult =
  | { ok: true; reservation: ReservationRecord; balanceAfter: number }
  | {
      ok: false;
      code: "insufficient_credits" | "duration_exceeds_tier" | "video_paid_only" | "fair_use_exceeded";
      message: string;
      availableCredits: number;
      requiredCredits: number;
      maxVideoSeconds: number;
      tier: UsageTier;
    };

export type SettleResult = {
  ok: true;
  alreadySettled: boolean;
  settledCredits: number;
  refundedCredits: number;
  balanceAfter: number;
};

/** Storage abstraction so unit tests can exercise reserve/settle/refund in memory without Postgres. */
export interface UsageLedgerStore {
  getOrCreateAccount(userId: string, now: Date): Promise<UsageAccountSnapshot>;
  reserve(input: {
    userId: string;
    kind: "video" | "chat";
    referenceId: string;
    estimatedCredits: number;
    requestedVideoSeconds?: number;
    meta?: Record<string, unknown>;
    now: Date;
  }): Promise<ReserveResult>;
  settle(input: {
    reservationId: string;
    actualCredits: number;
    status: "settled" | "refunded";
    summary: string;
    meta?: Record<string, unknown>;
    now: Date;
  }): Promise<SettleResult>;
  recentReservations(userId: string, limit?: number): Promise<ReservationRecord[]>;
  checkFairUseDaily?(userId: string, kind: "video" | "image", amount: number, now: Date): Promise<FairUseCheckResult>;
}

export class PrismaUsageLedgerStore implements UsageLedgerStore {
  constructor(private readonly db: Db) {}

  private async hasPaidWorkspace(userId: string): Promise<boolean> {
    try {
      const memberships = await this.db.workspaceMember.findMany({
        where: { userId },
        include: { workspace: { include: { billing: true } } },
        take: 10,
      });
      return memberships.some((m) => {
        const planId = m.workspace.planId ?? "FREE_FAMILY";
        const status = m.workspace.billing?.status ?? "comped";
        return planId !== "FREE_FAMILY" && planIsEntitled({ planId, billingStatus: status, billingEnabled });
      });
    } catch {
      return false;
    }
  }

  async getOrCreateAccount(userId: string, now: Date): Promise<UsageAccountSnapshot> {
    let row = await this.db.userUsageAccount.findUnique({ where: { userId } });
    if (!row) {
      const paidWorkspace = await this.hasPaidWorkspace(userId);
      const tier: UsageTier = paidWorkspace ? "pro" : "free";
      const grant = TIER_ENTITLEMENTS[tier].monthlyGrantCredits;
      row = await this.db.userUsageAccount.create({
        data: {
          userId,
          tier,
          balanceCredits: grant,
          reservedCredits: 0,
          monthlyGrantCredits: grant,
          periodStart: now,
        },
      });
      await this.db.usageLedgerEntry.create({
        data: {
          userId,
          kind: "grant",
          deltaCredits: grant,
          balanceAfter: grant,
          summary: `Monthly ${TIER_ENTITLEMENTS[tier].label} credit grant`,
        },
      });
    } else if (now.getTime() - row.periodStart.getTime() >= PERIOD_MS) {
      const tier = normalizeTier(row.tier);
      const grant = row.monthlyGrantCredits || TIER_ENTITLEMENTS[tier].monthlyGrantCredits;
      const topUp = Math.max(0, grant - row.balanceCredits);
      row = await this.db.userUsageAccount.update({
        where: { userId },
        data: {
          periodStart: now,
          ...(topUp > 0 ? { balanceCredits: { increment: topUp } } : {}),
        },
      });
      if (topUp > 0) {
        await this.db.usageLedgerEntry.create({
          data: {
            userId,
            kind: "grant",
            deltaCredits: topUp,
            balanceAfter: row.balanceCredits,
            summary: `Monthly ${TIER_ENTITLEMENTS[tier].label} allowance refresh`,
          },
        });
      }
    }
    const tier = normalizeTier(row.tier);
    const maxVideoSeconds = row.maxVideoSeconds ?? TIER_ENTITLEMENTS[tier].maxVideoSeconds;
    return {
      userId: row.userId,
      tier,
      balanceCredits: row.balanceCredits,
      reservedCredits: row.reservedCredits,
      monthlyGrantCredits: row.monthlyGrantCredits,
      maxVideoSeconds,
      periodStart: row.periodStart,
    };
  }

  async reserve(input: {
    userId: string;
    kind: "video" | "chat";
    referenceId: string;
    estimatedCredits: number;
    requestedVideoSeconds?: number;
    meta?: Record<string, unknown>;
    now: Date;
  }): Promise<ReserveResult> {
    const account = await this.getOrCreateAccount(input.userId, input.now);
    const estimated = Math.max(1, Math.round(input.estimatedCredits));

    if (input.kind === "video" && account.maxVideoSeconds <= 0) {
      return {
        ok: false,
        code: "video_paid_only",
        message: "Video generation is available on Pro and Studio plans. Upgrade in Plans & Credits to create videos.",
        availableCredits: account.balanceCredits,
        requiredCredits: estimated,
        maxVideoSeconds: 0,
        tier: account.tier,
      };
    }

    if (input.kind === "video" && input.requestedVideoSeconds !== undefined && input.requestedVideoSeconds > account.maxVideoSeconds) {
      return {
        ok: false,
        code: "duration_exceeds_tier",
        message: `Your ${TIER_ENTITLEMENTS[account.tier].label} plan allows videos up to ${account.maxVideoSeconds}s. Upgrade to Studio for longer videos.`,
        availableCredits: account.balanceCredits,
        requiredCredits: estimated,
        maxVideoSeconds: account.maxVideoSeconds,
        tier: account.tier,
      };
    }

    if (input.kind === "video" && input.requestedVideoSeconds !== undefined) {
      const fairUse = await this.checkFairUseDaily(input.userId, "video", input.requestedVideoSeconds, input.now);
      if (!fairUse.ok) {
        return {
          ok: false,
          code: fairUse.code,
          message: fairUse.message,
          availableCredits: account.balanceCredits,
          requiredCredits: estimated,
          maxVideoSeconds: account.maxVideoSeconds,
          tier: account.tier,
        };
      }
    }

    return await this.db.$transaction(async (tx) => {
      const fresh = await tx.userUsageAccount.findUnique({ where: { userId: input.userId } });
      if (!fresh) throw new Error("Usage account missing.");
      if (fresh.balanceCredits < estimated) {
        return {
          ok: false as const,
          code: "insufficient_credits" as const,
          message: `This needs ${estimated} credits up front so it finishes without stopping, and you have ${fresh.balanceCredits} available.`,
          availableCredits: fresh.balanceCredits,
          requiredCredits: estimated,
          maxVideoSeconds: fresh.maxVideoSeconds ?? TIER_ENTITLEMENTS[normalizeTier(fresh.tier)].maxVideoSeconds,
          tier: normalizeTier(fresh.tier),
        };
      }

      const updated = await tx.userUsageAccount.update({
        where: { userId: input.userId },
        data: {
          balanceCredits: { decrement: estimated },
          reservedCredits: { increment: estimated },
        },
      });

      const reservation = await tx.usageReservation.create({
        data: {
          userId: input.userId,
          kind: input.kind,
          referenceId: input.referenceId,
          status: "reserved",
          estimatedCredits: estimated,
          metaJson: input.meta ? JSON.stringify(input.meta) : null,
        },
      });

      await tx.usageLedgerEntry.create({
        data: {
          userId: input.userId,
          reservationId: reservation.id,
          kind: "reserve",
          deltaCredits: -estimated,
          balanceAfter: updated.balanceCredits,
          summary: `Reserved ${estimated} credits for ${input.kind} (${input.referenceId.slice(0, 8)})`,
        },
      });

      return {
        ok: true as const,
        reservation: reservation as ReservationRecord,
        balanceAfter: updated.balanceCredits,
      };
    });
  }

  async settle(input: {
    reservationId: string;
    actualCredits: number;
    status: "settled" | "refunded";
    summary: string;
    meta?: Record<string, unknown>;
    now: Date;
  }): Promise<SettleResult> {
    return await this.db.$transaction(async (tx) => {
      const existing = await tx.usageReservation.findUnique({ where: { id: input.reservationId } });
      if (!existing) throw new Error(`Reservation ${input.reservationId} not found.`);
      if (existing.status !== "reserved") {
        const acct = await tx.userUsageAccount.findUnique({ where: { userId: existing.userId } });
        return {
          ok: true as const,
          alreadySettled: true,
          settledCredits: existing.settledCredits ?? 0,
          refundedCredits: existing.refundedCredits ?? 0,
          balanceAfter: acct?.balanceCredits ?? 0,
        };
      }

      const cappedActual =
        input.status === "refunded"
          ? 0
          : Math.max(0, Math.min(existing.estimatedCredits, Math.round(input.actualCredits)));
      const refund = Math.max(0, existing.estimatedCredits - cappedActual);

      const acct = await tx.userUsageAccount.findUnique({ where: { userId: existing.userId } });
      const releaseReserve = Math.min(acct?.reservedCredits ?? existing.estimatedCredits, existing.estimatedCredits);
      const updated = await tx.userUsageAccount.update({
        where: { userId: existing.userId },
        data: {
          balanceCredits: { increment: refund },
          reservedCredits: { decrement: releaseReserve },
        },
      });

      const mergedMeta = {
        ...(existing.metaJson ? safeParseJson(existing.metaJson) : {}),
        ...(input.meta ?? {}),
      };

      await tx.usageReservation.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          settledCredits: cappedActual,
          refundedCredits: refund,
          metaJson: Object.keys(mergedMeta).length > 0 ? JSON.stringify(mergedMeta) : existing.metaJson,
          settledAt: input.now,
        },
      });

      if (cappedActual > 0) {
        // Deduct from unexpired top-up lots (FIFO) only when spend exceeds the monthly credit pool.
        const activeLots = await tx.playPurchase.findMany({
          where: {
            userId: existing.userId,
            kind: "topup",
            status: { not: "revoked" },
            remainingCredits: { gt: 0 },
            creditsExpireAt: { gt: input.now },
          },
          orderBy: { creditsExpireAt: "asc" },
        });
        const totalTopupRemaining = activeLots.reduce((sum, lot) => sum + lot.remainingCredits, 0);
        // Any deficit below totalTopupRemaining means top-up credits were consumed.
        let topupToConsume = Math.max(0, totalTopupRemaining - updated.balanceCredits);
        for (const lot of activeLots) {
          if (topupToConsume <= 0) break;
          const take = Math.min(lot.remainingCredits, topupToConsume);
          await tx.playPurchase.update({
            where: { id: lot.id },
            data: { remainingCredits: lot.remainingCredits - take },
          });
          topupToConsume -= take;
        }
        await tx.usageLedgerEntry.create({
          data: {
            userId: existing.userId,
            reservationId: existing.id,
            kind: "settle",
            deltaCredits: 0,
            balanceAfter: updated.balanceCredits,
            summary: input.summary,
          },
        });
      }

      if (refund > 0) {
        await tx.usageLedgerEntry.create({
          data: {
            userId: existing.userId,
            reservationId: existing.id,
            kind: "refund",
            deltaCredits: refund,
            balanceAfter: updated.balanceCredits,
            summary: `Refunded ${refund} unused credits (${input.summary})`,
          },
        });
      }

      return {
        ok: true as const,
        alreadySettled: false,
        settledCredits: cappedActual,
        refundedCredits: refund,
        balanceAfter: updated.balanceCredits,
      };
    });
  }

  async recentReservations(userId: string, limit = 12): Promise<ReservationRecord[]> {
    const rows = await this.db.usageReservation.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows as ReservationRecord[];
  }


/** Pure in-memory ledger store for deterministic unit tests. */
  async checkFairUseDaily(userId: string, kind: "video" | "image", amount: number, now: Date): Promise<FairUseCheckResult> {
    if (!this.db?.userUsageAccount?.findUnique) {
      return { ok: true, usedToday: 0, dailyLimit: Number.MAX_SAFE_INTEGER };
    }
    const account = await this.getOrCreateAccount(userId, now);
    const caps = TIER_ENTITLEMENTS[account.tier].fairUseDaily;
    const dailyLimit = kind === "video" ? caps.maxVideoSecondsPerDay : caps.maxImagesPerDay;
    if (kind === "video" && dailyLimit <= 0) {
      return {
        ok: false,
        code: "video_paid_only",
        message: "Video generation is available on Pro and Studio plans. Upgrade in Plans & Credits to create videos.",
        usedToday: 0,
        dailyLimit: 0,
        tier: account.tier,
      };
    }
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    let usedToday = 0;
    if (kind === "image") {
      usedToday = await this.db.sophiaMedia.count({
        where: { userId, kind: "image", createdAt: { gte: dayStart } },
      });
    } else {
      const [shortAgg, longAgg] = await Promise.all([
        this.db.sophiaMedia.aggregate({
          where: { userId, kind: "video", createdAt: { gte: dayStart } },
          _sum: { durationSeconds: true },
        }),
        this.db.longVideoJob.aggregate({
          where: { userId, status: { notIn: ["failed", "canceled"] }, createdAt: { gte: dayStart } },
          _sum: { requestedSeconds: true },
        }),
      ]);
      usedToday = (shortAgg._sum.durationSeconds ?? 0) + (longAgg._sum.requestedSeconds ?? 0);
    }
    if (usedToday + amount > dailyLimit) {
      return {
        ok: false,
        code: "fair_use_exceeded",
        message:
          kind === "video"
            ? `You've reached your ${TIER_ENTITLEMENTS[account.tier].label} daily video limit (${dailyLimit}s/day). Try again tomorrow or upgrade your plan.`
            : `You've reached your ${TIER_ENTITLEMENTS[account.tier].label} daily image limit (${dailyLimit}/day). Try again tomorrow or upgrade your plan.`,
        usedToday,
        dailyLimit,
        tier: account.tier,
      };
    }
    return { ok: true, usedToday, dailyLimit };
  }
}

export class MemoryUsageLedgerStore implements UsageLedgerStore {
  readonly accounts = new Map<string, UsageAccountSnapshot>();
  readonly reservations = new Map<string, ReservationRecord>();
  readonly ledger: Array<{ userId: string; reservationId?: string; kind: string; deltaCredits: number; balanceAfter: number; summary: string }> = [];
  readonly dailyUsage = new Map<string, number>();
  private seq = 0;

  seedAccount(userId: string, overrides: Partial<UsageAccountSnapshot> = {}): UsageAccountSnapshot {
    const tier = overrides.tier ?? "free";
    const ent = TIER_ENTITLEMENTS[tier];
    const acct: UsageAccountSnapshot = {
      userId,
      tier,
      balanceCredits: overrides.balanceCredits ?? ent.monthlyGrantCredits,
      reservedCredits: overrides.reservedCredits ?? 0,
      monthlyGrantCredits: overrides.monthlyGrantCredits ?? ent.monthlyGrantCredits,
      maxVideoSeconds: overrides.maxVideoSeconds ?? ent.maxVideoSeconds,
      periodStart: overrides.periodStart ?? new Date(),
    };
    this.accounts.set(userId, acct);
    return acct;
  }

  async getOrCreateAccount(userId: string, now: Date): Promise<UsageAccountSnapshot> {
    const existing = this.accounts.get(userId);
    if (existing) return { ...existing };
    return { ...this.seedAccount(userId, { periodStart: now }) };
  }

  async reserve(input: {
    userId: string;
    kind: "video" | "chat";
    referenceId: string;
    estimatedCredits: number;
    requestedVideoSeconds?: number;
    meta?: Record<string, unknown>;
    now: Date;
  }): Promise<ReserveResult> {
    const acct = this.accounts.get(input.userId) ?? this.seedAccount(input.userId, { periodStart: input.now });
    const estimated = Math.max(1, Math.round(input.estimatedCredits));
    if (input.kind === "video" && acct.maxVideoSeconds <= 0) {
      return {
        ok: false,
        code: "video_paid_only",
        message: "Video generation is available on Pro and Studio plans. Upgrade in Plans & Credits to create videos.",
        availableCredits: acct.balanceCredits,
        requiredCredits: estimated,
        maxVideoSeconds: 0,
        tier: acct.tier,
      };
    }
    if (input.kind === "video" && input.requestedVideoSeconds !== undefined && input.requestedVideoSeconds > acct.maxVideoSeconds) {
      return {
        ok: false,
        code: "duration_exceeds_tier",
        message: `Your ${TIER_ENTITLEMENTS[acct.tier].label} plan allows videos up to ${acct.maxVideoSeconds}s.`,
        availableCredits: acct.balanceCredits,
        requiredCredits: estimated,
        maxVideoSeconds: acct.maxVideoSeconds,
        tier: acct.tier,
      };
    }
    if (input.kind === "video" && input.requestedVideoSeconds !== undefined) {
      const fairUse = await this.checkFairUseDaily(input.userId, "video", input.requestedVideoSeconds, input.now);
      if (!fairUse.ok) {
        return {
          ok: false,
          code: fairUse.code,
          message: fairUse.message,
          availableCredits: acct.balanceCredits,
          requiredCredits: estimated,
          maxVideoSeconds: acct.maxVideoSeconds,
          tier: acct.tier,
        };
      }
      const key = `${input.userId}:video:${input.now.toISOString().slice(0, 10)}`;
      this.dailyUsage.set(key, (this.dailyUsage.get(key) ?? 0) + input.requestedVideoSeconds);
    }
    if (acct.balanceCredits < estimated) {
      return {
        ok: false,
        code: "insufficient_credits",
        message: `Needs ${estimated} credits; only ${acct.balanceCredits} available.`,
        availableCredits: acct.balanceCredits,
        requiredCredits: estimated,
        maxVideoSeconds: acct.maxVideoSeconds,
        tier: acct.tier,
      };
    }
    acct.balanceCredits -= estimated;
    acct.reservedCredits += estimated;
    const id = `res_${++this.seq}`;
    const reservation: ReservationRecord = {
      id,
      userId: input.userId,
      kind: input.kind,
      referenceId: input.referenceId,
      status: "reserved",
      estimatedCredits: estimated,
      settledCredits: null,
      refundedCredits: null,
      metaJson: input.meta ? JSON.stringify(input.meta) : null,
      createdAt: input.now,
      settledAt: null,
    };
    this.reservations.set(id, reservation);
    this.ledger.push({
      userId: input.userId,
      reservationId: id,
      kind: "reserve",
      deltaCredits: -estimated,
      balanceAfter: acct.balanceCredits,
      summary: `Reserved ${estimated} credits for ${input.kind}`,
    });
    return { ok: true, reservation: { ...reservation }, balanceAfter: acct.balanceCredits };
  }

  async settle(input: {
    reservationId: string;
    actualCredits: number;
    status: "settled" | "refunded";
    summary: string;
    meta?: Record<string, unknown>;
    now: Date;
  }): Promise<SettleResult> {
    const existing = this.reservations.get(input.reservationId);
    if (!existing) throw new Error(`Reservation ${input.reservationId} not found.`);
    const acct = this.accounts.get(existing.userId)!;
    if (existing.status !== "reserved") {
      return {
        ok: true,
        alreadySettled: true,
        settledCredits: existing.settledCredits ?? 0,
        refundedCredits: existing.refundedCredits ?? 0,
        balanceAfter: acct.balanceCredits,
      };
    }
    const cappedActual =
      input.status === "refunded"
        ? 0
        : Math.max(0, Math.min(existing.estimatedCredits, Math.round(input.actualCredits)));
    const refund = Math.max(0, existing.estimatedCredits - cappedActual);
    acct.balanceCredits += refund;
    acct.reservedCredits = Math.max(0, acct.reservedCredits - existing.estimatedCredits);
    existing.status = input.status;
    existing.settledCredits = cappedActual;
    existing.refundedCredits = refund;
    existing.settledAt = input.now;
    if (refund > 0) {
      this.ledger.push({
        userId: existing.userId,
        reservationId: existing.id,
        kind: "refund",
        deltaCredits: refund,
        balanceAfter: acct.balanceCredits,
        summary: `Refunded ${refund} credits (${input.summary})`,
      });
    }
    return {
      ok: true,
      alreadySettled: false,
      settledCredits: cappedActual,
      refundedCredits: refund,
      balanceAfter: acct.balanceCredits,
    };
  }

  async recentReservations(userId: string, limit = 12): Promise<ReservationRecord[]> {
    return [...this.reservations.values()]
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async checkFairUseDaily(userId: string, kind: "video" | "image", amount: number, now: Date): Promise<FairUseCheckResult> {
    const acct = this.accounts.get(userId) ?? this.seedAccount(userId, { periodStart: now });
    const caps = TIER_ENTITLEMENTS[acct.tier].fairUseDaily;
    const dailyLimit = kind === "video" ? caps.maxVideoSecondsPerDay : caps.maxImagesPerDay;
    if (kind === "video" && dailyLimit <= 0) {
      return {
        ok: false,
        code: "video_paid_only",
        message: "Video generation is available on Pro and Studio plans. Upgrade in Plans & Credits to create videos.",
        usedToday: 0,
        dailyLimit: 0,
        tier: acct.tier,
      };
    }
    const key = `${userId}:${kind}:${now.toISOString().slice(0, 10)}`;
    const usedToday = this.dailyUsage.get(key) ?? 0;
    if (usedToday + amount > dailyLimit) {
      return {
        ok: false,
        code: "fair_use_exceeded",
        message: `You've reached your ${TIER_ENTITLEMENTS[acct.tier].label} daily ${kind} limit (${dailyLimit}/day).`,
        usedToday,
        dailyLimit,
        tier: acct.tier,
      };
    }
    return { ok: true, usedToday, dailyLimit };
  }
}

export async function getUsageMeterView(store: UsageLedgerStore, userId: string, now = new Date()) {
  const account = await store.getOrCreateAccount(userId, now);
  const recent = await store.recentReservations(userId, 10);
  return {
    tier: account.tier,
    tierLabel: TIER_ENTITLEMENTS[account.tier].label,
    balanceCredits: account.balanceCredits,
    reservedCredits: account.reservedCredits,
    availableCredits: account.balanceCredits,
    monthlyGrantCredits: account.monthlyGrantCredits,
    maxVideoSeconds: account.maxVideoSeconds,
    videoAllowed: account.maxVideoSeconds > 0,
    fairUseDaily: TIER_ENTITLEMENTS[account.tier].fairUseDaily,
    pricing: USAGE_PRICING,
    recentReservations: recent.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      estimatedCredits: r.estimatedCredits,
      settledCredits: r.settledCredits,
      refundedCredits: r.refundedCredits,
      createdAt: r.createdAt.toISOString(),
      settledAt: r.settledAt ? r.settledAt.toISOString() : null,
    })),
  };
}

/**
 * TODO(billing): Wire to Stripe/PayPal/Apple/Google IAP when paid credit packs go live.
 * Intentionally returns a not-implemented stub so no real payments are processed yet.
 */
export async function createTopUpCheckoutTodo(_input: { userId: string; credits: number; tier?: UsageTier }) {
  return {
    ok: false as const,
    code: "payments_not_enabled" as const,
    message: "Paid credit top-ups are not connected to a payment provider yet.",
  };
}

/**
 * TODO(billing): Call from verified billing webhook to credit a user's UserUsageAccount
 * and append a "topup" UsageLedgerEntry.
 */
export async function applyPaymentWebhookTodo(_input: { userId: string; credits: number; providerRef: string }) {
  return {
    ok: false as const,
    code: "payments_not_enabled" as const,
  };
}

function safeParseJson(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
