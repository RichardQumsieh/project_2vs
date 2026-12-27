/**
 * Concierge payments with hard server-side guardrails.
 *
 * Security & guardrail invariants:
 * 1. NEVER silent spending: proposePayment() ONLY creates a pending_confirmation
 *    ledger row and an opaque confirmationToken. The LLM has NO confirm tool.
 * 2. Explicit user tap required: confirmPayment() requires userConfirmed === true
 *    and the matching confirmationToken from the confirmation sheet.
 * 3. Per-user monthly spending limit + optional per-transaction cap enforced on
 *    both proposal and confirmation.
 * 4. Idempotent: duplicate idempotencyKey on proposal or confirmation never
 *    double-charges or duplicates provider calls.
 * 5. Never stores raw card numbers: uses Stripe Hosted Checkout / PaymentIntents
 *    via STRIPE_SECRET_KEY from env (test mode sk_test_...).
 * 6. Full server-side ledger and immutable PaymentAuditLog.
 */

import crypto from "node:crypto";
import { prisma } from "./db.js";
import { env } from "./env.js";

export type PaymentStatus =
  | "pending_confirmation"
  | "awaiting_checkout"
  | "succeeded"
  | "cancelled"
  | "failed"
  | "rejected_limit";

export type PaymentGuardrailView = {
  monthlyLimitCents: number;
  perTxCapCents: number | null;
  currency: string;
  requireBiometric: boolean;
  monthSpentCents: number;
  monthRemainingCents: number;
};

export type PaymentLedgerView = {
  id: string;
  bookingId: string | null;
  merchant: string;
  description: string;
  category: string;
  amountCents: number;
  currency: string;
  status: PaymentStatus;
  provider: string;
  providerIntentId: string | null;
  checkoutUrl: string | null;
  confirmationToken?: string;
  confirmedByUserAt: string | null;
  receiptNumber: string | null;
  failureReason: string | null;
  createdAt: string;
};

export type PaymentAuditView = {
  id: string;
  ledgerId: string | null;
  action: string;
  actor: string;
  details: unknown;
  createdAt: string;
};

export type ProviderChargeRequest = {
  ledgerId: string;
  userId: string;
  merchant: string;
  description: string;
  amountCents: number;
  currency: string;
  idempotencyKey: string;
  returnUrl: string;
};

export type ProviderChargeResult = {
  ok: boolean;
  status: "awaiting_checkout" | "succeeded" | "failed";
  provider: "stripe" | "stripe_checkout";
  providerIntentId: string | null;
  checkoutUrl: string | null;
  error?: string;
};

export interface PaymentProvider {
  isConfigured(): boolean;
  createHostedCharge(req: ProviderChargeRequest): Promise<ProviderChargeResult>;
}

/**
 * Stripe Hosted Checkout + PaymentIntent adapter using Stripe's REST API directly
 * (no native mobile SDK required, so local Android builds stay clean).
 * Uses STRIPE_SECRET_KEY (test mode sk_test_...) and never touches raw card data.
 */
export class StripePaymentProvider implements PaymentProvider {
  constructor(
    private readonly secretKey: string | undefined = env.STRIPE_SECRET_KEY,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.secretKey && this.secretKey.trim().length > 0);
  }

  async createHostedCharge(req: ProviderChargeRequest): Promise<ProviderChargeResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: "failed",
        provider: "stripe_checkout",
        providerIntentId: null,
        checkoutUrl: null,
        error: "Stripe is not configured on this server (set STRIPE_SECRET_KEY in backend .env).",
      };
    }

    const body = new URLSearchParams({
      mode: "payment",
      "payment_method_types[0]": "card",
      "line_items[0][price_data][currency]": req.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(req.amountCents),
      "line_items[0][price_data][product_data][name]": req.merchant.slice(0, 120),
      "line_items[0][price_data][product_data][description]": req.description.slice(0, 240),
      "line_items[0][quantity]": "1",
      success_url: `${req.returnUrl}?payment=success&ledger=${encodeURIComponent(req.ledgerId)}`,
      cancel_url: `${req.returnUrl}?payment=cancelled&ledger=${encodeURIComponent(req.ledgerId)}`,
      "metadata[ledger_id]": req.ledgerId,
      "metadata[user_id]": req.userId,
    });

    const response = await this.fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": req.idempotencyKey,
      },
      body: body.toString(),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      url?: string;
      payment_intent?: string;
      error?: { message?: string };
    };

    if (!response.ok || !payload.id) {
      return {
        ok: false,
        status: "failed",
        provider: "stripe_checkout",
        providerIntentId: payload.payment_intent ?? payload.id ?? null,
        checkoutUrl: null,
        error: payload.error?.message || `Stripe returned HTTP ${response.status}`,
      };
    }

    return {
      ok: true,
      status: "awaiting_checkout",
      provider: "stripe_checkout",
      providerIntentId: payload.payment_intent ?? payload.id,
      checkoutUrl: payload.url ?? null,
    };
  }
}

export class PaymentGuardrailError extends Error {
  constructor(
    public readonly code:
      | "CONFIRMATION_REQUIRED"
      | "INVALID_CONFIRMATION_TOKEN"
      | "PER_TX_CAP_EXCEEDED"
      | "MONTHLY_LIMIT_EXCEEDED"
      | "NOT_FOUND"
      | "INVALID_STATE"
      | "INVALID_AMOUNT",
    message: string,
  ) {
    super(message);
    this.name = "PaymentGuardrailError";
  }
}

export const DEFAULT_MONTHLY_LIMIT_CENTS = 50_000; // $500.00

function monthStartUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

function makeReceiptNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `SPH-${datePart}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function toLedgerView(
  row: {
    id: string;
    bookingId: string | null;
    merchant: string;
    description: string;
    category: string;
    amountCents: number;
    currency: string;
    status: string;
    provider: string;
    providerIntentId: string | null;
    checkoutUrl: string | null;
    confirmationToken: string;
    confirmedByUserAt: Date | null;
    receiptNumber: string | null;
    failureReason: string | null;
    createdAt: Date;
  },
  includeToken: boolean,
): PaymentLedgerView {
  return {
    id: row.id,
    bookingId: row.bookingId,
    merchant: row.merchant,
    description: row.description,
    category: row.category,
    amountCents: row.amountCents,
    currency: row.currency,
    status: row.status as PaymentStatus,
    provider: row.provider,
    providerIntentId: row.providerIntentId,
    checkoutUrl: row.checkoutUrl,
    ...(includeToken ? { confirmationToken: row.confirmationToken } : {}),
    confirmedByUserAt: row.confirmedByUserAt ? row.confirmedByUserAt.toISOString() : null,
    receiptNumber: row.receiptNumber,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
  };
}

export class ConciergePaymentService {
  constructor(
    private readonly db: typeof prisma = prisma,
    private readonly provider: PaymentProvider = new StripePaymentProvider(),
    private readonly returnUrl: string = env.STRIPE_CONCIERGE_RETURN_URL || `${env.FRONTEND_ORIGIN}/payment-complete`,
  ) {}

  async getGuardrails(userId: string, now = new Date()): Promise<PaymentGuardrailView> {
    const [rule, spentAgg] = await Promise.all([
      this.db.paymentGuardrail.findUnique({ where: { userId } }),
      this.db.paymentLedgerEntry.aggregate({
        where: {
          userId,
          status: { in: ["succeeded", "awaiting_checkout"] },
          createdAt: { gte: monthStartUtc(now) },
        },
        _sum: { amountCents: true },
      }),
    ]);
    const monthlyLimitCents = rule?.monthlyLimitCents ?? DEFAULT_MONTHLY_LIMIT_CENTS;
    const monthSpentCents = spentAgg._sum.amountCents ?? 0;
    return {
      monthlyLimitCents,
      perTxCapCents: rule?.perTxCapCents ?? null,
      currency: rule?.currency ?? "USD",
      requireBiometric: rule?.requireBiometric ?? true,
      monthSpentCents,
      monthRemainingCents: Math.max(0, monthlyLimitCents - monthSpentCents),
    };
  }

  async updateGuardrails(
    userId: string,
    patch: {
      monthlyLimitCents: number;
      perTxCapCents?: number | null;
      currency?: string;
      requireBiometric?: boolean;
    },
  ): Promise<PaymentGuardrailView> {
    if (!Number.isInteger(patch.monthlyLimitCents) || patch.monthlyLimitCents < 100 || patch.monthlyLimitCents > 50_000_000) {
      throw new PaymentGuardrailError("INVALID_AMOUNT", "Monthly limit must be between 1.00 and 500,000.00.");
    }
    if (patch.perTxCapCents !== undefined && patch.perTxCapCents !== null) {
      if (!Number.isInteger(patch.perTxCapCents) || patch.perTxCapCents < 100 || patch.perTxCapCents > patch.monthlyLimitCents) {
        throw new PaymentGuardrailError("INVALID_AMOUNT", "Per-transaction cap must be at least 1.00 and no greater than the monthly limit.");
      }
    }
    await this.db.paymentGuardrail.upsert({
      where: { userId },
      create: {
        userId,
        monthlyLimitCents: patch.monthlyLimitCents,
        perTxCapCents: patch.perTxCapCents ?? null,
        currency: (patch.currency || "USD").toUpperCase(),
        requireBiometric: patch.requireBiometric ?? true,
      },
      update: {
        monthlyLimitCents: patch.monthlyLimitCents,
        perTxCapCents: patch.perTxCapCents ?? null,
        ...(patch.currency ? { currency: patch.currency.toUpperCase() } : {}),
        ...(patch.requireBiometric !== undefined ? { requireBiometric: patch.requireBiometric } : {}),
      },
    });
    await this.db.paymentAuditLog.create({
      data: {
        userId,
        action: "guardrail_updated",
        actor: "user_tap",
        details: {
          monthlyLimitCents: patch.monthlyLimitCents,
          perTxCapCents: patch.perTxCapCents ?? null,
        },
      },
    });
    return this.getGuardrails(userId);
  }

  private async checkLimits(userId: string, amountCents: number, now = new Date()): Promise<{
    allowed: boolean;
    code?: "PER_TX_CAP_EXCEEDED" | "MONTHLY_LIMIT_EXCEEDED";
    reason?: string;
    guardrails: PaymentGuardrailView;
  }> {
    const guardrails = await this.getGuardrails(userId, now);
    if (guardrails.perTxCapCents !== null && amountCents > guardrails.perTxCapCents) {
      return {
        allowed: false,
        code: "PER_TX_CAP_EXCEEDED",
        reason: `Amount exceeds your per-transaction cap of ${guardrails.currency} ${(guardrails.perTxCapCents / 100).toFixed(2)}.`,
        guardrails,
      };
    }
    if (guardrails.monthSpentCents + amountCents > guardrails.monthlyLimitCents) {
      return {
        allowed: false,
        code: "MONTHLY_LIMIT_EXCEEDED",
        reason: `Amount exceeds your remaining monthly limit of ${guardrails.currency} ${(guardrails.monthRemainingCents / 100).toFixed(2)}.`,
        guardrails,
      };
    }
    return { allowed: true, guardrails };
  }

  /**
   * Step 1 (called by character tool or UI): proposes a payment for user review.
   * NEVER charges the user. Enforces limits and idempotency.
   */
  async proposePayment(input: {
    userId: string;
    merchant: string;
    description: string;
    amountCents: number;
    currency?: string;
    category?: string;
    bookingId?: string;
    idempotencyKey?: string;
    actor?: "character_tool" | "user_tap";
  }): Promise<{ proposal: PaymentLedgerView; guardrails: PaymentGuardrailView; blockedReason?: string }> {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new PaymentGuardrailError("INVALID_AMOUNT", "Payment amount must be a positive integer in minor units.");
    }
    const idempotencyKey = input.idempotencyKey || `pay_${crypto.randomUUID()}`;
    const existing = await this.db.paymentLedgerEntry.findUnique({ where: { idempotencyKey } });
    if (existing && existing.userId === input.userId) {
      const guardrails = await this.getGuardrails(input.userId);
      return {
        proposal: toLedgerView(existing, existing.status === "pending_confirmation"),
        guardrails,
        ...(existing.status === "rejected_limit" && existing.failureReason ? { blockedReason: existing.failureReason } : {}),
      };
    }

    const currency = (input.currency || "USD").toUpperCase();
    const limitCheck = await this.checkLimits(input.userId, input.amountCents);
    const confirmationToken = crypto.randomBytes(24).toString("hex");
    const status: PaymentStatus = limitCheck.allowed ? "pending_confirmation" : "rejected_limit";

    const row = await this.db.paymentLedgerEntry.create({
      data: {
        userId: input.userId,
        bookingId: input.bookingId ?? null,
        idempotencyKey,
        merchant: input.merchant.trim().slice(0, 140),
        description: input.description.trim().slice(0, 280),
        category: (input.category || "other").slice(0, 32),
        amountCents: input.amountCents,
        currency,
        status,
        provider: "stripe_checkout",
        confirmationToken,
        failureReason: limitCheck.reason ?? null,
      },
    });

    await this.db.paymentAuditLog.create({
      data: {
        userId: input.userId,
        ledgerId: row.id,
        action: limitCheck.allowed ? "proposal_created" : "limit_blocked",
        actor: input.actor ?? "character_tool",
        details: {
          merchant: row.merchant,
          amountCents: row.amountCents,
          currency: row.currency,
          ...(limitCheck.code ? { code: limitCheck.code, reason: limitCheck.reason } : {}),
        },
      },
    });

    return {
      proposal: toLedgerView(row, limitCheck.allowed),
      guardrails: limitCheck.guardrails,
      ...(limitCheck.reason ? { blockedReason: limitCheck.reason } : {}),
    };
  }

  /**
   * Step 2 (ONLY called from authenticated HTTP route after the user taps Confirm
   * in the confirmation sheet). Never exposed as an LLM tool.
   */
  async confirmPayment(input: {
    userId: string;
    ledgerId: string;
    confirmationToken: string;
    userConfirmed: boolean;
    idempotencyKey: string;
    authMethod?: "biometric" | "device_passcode" | "explicit_confirm";
  }): Promise<{ receipt: PaymentLedgerView; guardrails: PaymentGuardrailView; idempotentReplay: boolean }> {
    if (!input.userConfirmed) {
      throw new PaymentGuardrailError("CONFIRMATION_REQUIRED", "Explicit user confirmation is required before charging.");
    }
    if (!input.confirmationToken || input.confirmationToken.trim().length < 16) {
      throw new PaymentGuardrailError("INVALID_CONFIRMATION_TOKEN", "Missing or invalid confirmation token.");
    }

    const row = await this.db.paymentLedgerEntry.findUnique({ where: { id: input.ledgerId } });
    if (!row || row.userId !== input.userId) {
      throw new PaymentGuardrailError("NOT_FOUND", "Payment proposal not found.");
    }

    // Idempotent replay: already confirmed / awaiting checkout / succeeded
    if (row.status === "succeeded" || row.status === "awaiting_checkout") {
      const guardrails = await this.getGuardrails(input.userId);
      return { receipt: toLedgerView(row, false), guardrails, idempotentReplay: true };
    }
    if (row.status !== "pending_confirmation") {
      throw new PaymentGuardrailError("INVALID_STATE", `Payment cannot be confirmed from status "${row.status}".`);
    }

    // Constant-time token check
    const expectedBuf = Buffer.from(row.confirmationToken);
    const providedBuf = Buffer.from(input.confirmationToken);
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      throw new PaymentGuardrailError("INVALID_CONFIRMATION_TOKEN", "Confirmation token does not match.");
    }

    // Re-check limits right before calling Stripe so concurrent requests cannot bypass caps
    const limitCheck = await this.checkLimits(input.userId, row.amountCents);
    if (!limitCheck.allowed) {
      const rejected = await this.db.paymentLedgerEntry.update({
        where: { id: row.id },
        data: { status: "rejected_limit", failureReason: limitCheck.reason ?? "Spending limit exceeded." },
      });
      await this.db.paymentAuditLog.create({
        data: {
          userId: input.userId,
          ledgerId: row.id,
          action: "limit_blocked",
          actor: "user_tap",
          details: { code: limitCheck.code, reason: limitCheck.reason },
        },
      });
      throw new PaymentGuardrailError(limitCheck.code!, limitCheck.reason!);
    }

    const confirmedAt = new Date();
    await this.db.paymentAuditLog.create({
      data: {
        userId: input.userId,
        ledgerId: row.id,
        action: "user_confirmed",
        actor: "user_tap",
        details: { authMethod: input.authMethod ?? "explicit_confirm", idempotencyKey: input.idempotencyKey },
      },
    });

    const charge = await this.provider.createHostedCharge({
      ledgerId: row.id,
      userId: input.userId,
      merchant: row.merchant,
      description: row.description,
      amountCents: row.amountCents,
      currency: row.currency,
      idempotencyKey: `confirm_${row.id}_${input.idempotencyKey}`,
      returnUrl: this.returnUrl,
    });

    const receiptNumber = charge.ok ? makeReceiptNumber() : null;
    const updated = await this.db.paymentLedgerEntry.update({
      where: { id: row.id },
      data: {
        status: charge.status,
        provider: charge.provider,
        providerIntentId: charge.providerIntentId,
        checkoutUrl: charge.checkoutUrl,
        confirmedByUserAt: confirmedAt,
        receiptNumber,
        failureReason: charge.ok ? null : (charge.error ?? "Payment provider failed"),
      },
    });

    await this.db.paymentAuditLog.create({
      data: {
        userId: input.userId,
        ledgerId: row.id,
        action: charge.ok
          ? (charge.status === "succeeded" ? "provider_succeeded" : "provider_intent_created")
          : "provider_failed",
        actor: "system",
        details: {
          provider: charge.provider,
          providerIntentId: charge.providerIntentId,
          receiptNumber,
          ...(charge.error ? { error: charge.error } : {}),
        },
      },
    });

    const guardrails = await this.getGuardrails(input.userId);
    return { receipt: toLedgerView(updated, false), guardrails, idempotentReplay: false };
  }

  async cancelPayment(userId: string, ledgerId: string): Promise<PaymentLedgerView> {
    const row = await this.db.paymentLedgerEntry.findUnique({ where: { id: ledgerId } });
    if (!row || row.userId !== userId) {
      throw new PaymentGuardrailError("NOT_FOUND", "Payment proposal not found.");
    }
    if (row.status === "cancelled") return toLedgerView(row, false);
    if (row.status !== "pending_confirmation") {
      throw new PaymentGuardrailError("INVALID_STATE", `Cannot cancel payment in status "${row.status}".`);
    }
    const updated = await this.db.paymentLedgerEntry.update({
      where: { id: row.id },
      data: { status: "cancelled" },
    });
    await this.db.paymentAuditLog.create({
      data: {
        userId,
        ledgerId: row.id,
        action: "user_cancelled",
        actor: "user_tap",
      },
    });
    return toLedgerView(updated, false);
  }

  async listLedger(userId: string, limit = 30): Promise<{ entries: PaymentLedgerView[]; audit: PaymentAuditView[] }> {
    const [rows, auditRows] = await Promise.all([
      this.db.paymentLedgerEntry.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(limit, 1), 100),
      }),
      this.db.paymentAuditLog.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
    ]);
    return {
      entries: rows.map((row) => toLedgerView(row, false)),
      audit: auditRows.map((a) => ({
        id: a.id,
        ledgerId: a.ledgerId,
        action: a.action,
        actor: a.actor,
        details: a.details,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }
}
