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
  }
> = {
  free: {
    label: "Free",
    maxVideoSeconds: 10,
    monthlyGrantCredits: 500,
    paid: false,
  },
  pro: {
    label: "Pro",
    maxVideoSeconds: 3600, // 60 minutes
    monthlyGrantCredits: 5_000,
    paid: true,
  },
  studio: {
    label: "Studio",
    maxVideoSeconds: 3600, // 60 minutes
    monthlyGrantCredits: 25_000,
    paid: true,
  },
};

/**
 * Display credit pricing (100 credits = $1.00 reference unit).
 * Tune these once final provider rates and retail margins are decided.
 */
export const USAGE_PRICING = {
  videoCreditsPerSecond: {
    "480p": 10,
    "720p": 15,
    "1080p": 22,
  } as Record<VideoResolution, number>,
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

export type ReserveResult =
  | { ok: true; reservation: ReservationRecord; balanceAfter: number }
  | {
      ok: false;
      code: "insufficient_credits" | "duration_exceeds_tier";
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

    if (input.kind === "video" && input.requestedVideoSeconds !== undefined && input.requestedVideoSeconds > account.maxVideoSeconds) {
      return {
        ok: false,
        code: "duration_exceeds_tier",
        message: `Your ${TIER_ENTITLEMENTS[account.tier].label} plan allows videos up to ${account.maxVideoSeconds}s. Upgrade to Pro or Studio for videos up to 60 minutes.`,
        availableCredits: account.balanceCredits,
        requiredCredits: estimated,
        maxVideoSeconds: account.maxVideoSeconds,
        tier: account.tier,
      };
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
}

/** Pure in-memory ledger store for deterministic unit tests. */
export class MemoryUsageLedgerStore implements UsageLedgerStore {
  readonly accounts = new Map<string, UsageAccountSnapshot>();
  readonly reservations = new Map<string, ReservationRecord>();
  readonly ledger: Array<{ userId: string; reservationId?: string; kind: string; deltaCredits: number; balanceAfter: number; summary: string }> = [];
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
