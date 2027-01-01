/**
 * Google Play Billing entitlement & credit engine.
 *
 * Handles:
 * - Subscription purchase verification (subscriptionsv2.get) + acknowledgement
 * - Consumable credit top-up verification (products.get) + acknowledgement + consumption
 * - Real-time Developer Notifications (RTDN via Cloud Pub/Sub push):
 *   renewals, cancellations, grace period, on-hold, pause, expiry, revocations/refunds
 *   (with unused-credit clawback), and Pro <-> Studio plan changes
 * - Monthly credit grant sweep for Free accounts and active yearly subscribers,
 *   plus 12-month top-up credit expiration sweep.
 */

import type { prisma } from "./db.js";
import {
  addMonthsUtc,
  BILLING_PLANS,
  MONTHLY_CYCLE_DAYS,
  tierForPlayProductId,
  TOPUP_EXPIRY_MONTHS,
  topupPackForProductId,
  type BillingTier,
} from "./billing-constants.js";
import {
  GooglePlayApiError,
  type GooglePlayApiClient,
  type PlaySubscriptionPurchaseV2,
} from "./google-play-client.js";
import { normalizeTier, type UsageTier } from "./usage-ledger.js";

type Db = typeof prisma;

const CYCLE_MS = MONTHLY_CYCLE_DAYS * 24 * 60 * 60 * 1000;

export type PlayPurchaseKind = "subscription" | "topup";
export type PlayPurchaseStatus =
  | "active"
  | "in_grace_period"
  | "on_hold"
  | "paused"
  | "canceled"
  | "expired"
  | "revoked"
  | "consumed";

export type PlayPurchaseRecord = {
  id: string;
  userId: string;
  kind: PlayPurchaseKind;
  productId: string;
  basePlanId: string | null;
  offerId: string | null;
  purchaseToken: string;
  orderId: string | null;
  status: PlayPurchaseStatus;
  acknowledged: boolean;
  autoRenewing: boolean;
  creditsGranted: number;
  remainingCredits: number;
  expiryTime: Date | null;
  creditsExpireAt: Date | null;
  lastGrantedCycleKey: string | null;
  rawStateJson: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type UserBillingAccountState = {
  userId: string;
  tier: UsageTier;
  balanceCredits: number;
  reservedCredits: number;
  monthlyGrantCredits: number;
  maxVideoSeconds: number;
  periodStart: Date;
  subscriptionStatus: string;
  subscriptionExpiresAt: Date | null;
  subscriptionAutoRenew: boolean;
  activeProductId: string | null;
  activeBasePlanId: string | null;
};

export interface PlayBillingStore {
  getPurchaseByToken(purchaseToken: string): Promise<PlayPurchaseRecord | null>;
  listUserPurchases(userId: string, limit?: number): Promise<PlayPurchaseRecord[]>;
  upsertPurchase(input: Omit<PlayPurchaseRecord, "id" | "createdAt" | "updatedAt">): Promise<PlayPurchaseRecord>;
  getActiveTopupCredits(userId: string, now: Date): Promise<{ totalRemaining: number; nextExpiry: Date | null }>;
  getOrCreateAccount(userId: string, now: Date): Promise<UserBillingAccountState>;
  applySubscriptionGrant(input: {
    userId: string;
    tier: UsageTier;
    status: PlayPurchaseStatus;
    productId: string;
    basePlanId: string | null;
    expiryTime: Date | null;
    autoRenewing: boolean;
    grantMonthlyCredits: boolean;
    cycleKey: string;
    summary: string;
    now: Date;
  }): Promise<UserBillingAccountState>;
  applySubscriptionStatusChange(input: {
    userId: string;
    tier: UsageTier;
    status: PlayPurchaseStatus;
    productId: string | null;
    basePlanId: string | null;
    expiryTime: Date | null;
    autoRenewing: boolean;
    clawbackCredits?: number;
    summary?: string;
    now: Date;
  }): Promise<{ account: UserBillingAccountState; clawedBack: number }>;
  applyTopupGrant(input: {
    userId: string;
    credits: number;
    summary: string;
    now: Date;
  }): Promise<UserBillingAccountState>;
  applyTopupClawback(input: {
    userId: string;
    purchaseToken: string;
    summary: string;
    now: Date;
  }): Promise<{ account: UserBillingAccountState; clawedBack: number }>;
  hasProcessedRtdn(messageId: string): Promise<boolean>;
  recordRtdnEvent(input: {
    messageId: string;
    notificationType: number;
    purchaseToken: string | null;
    productId: string | null;
    status: string;
    detail?: string;
  }): Promise<void>;
  sweepExpiredTopupsAndMonthlyGrants(now: Date): Promise<{
    expiredTopups: number;
    expiredCredits: number;
    freeRenewals: number;
    yearlyRenewals: number;
  }>;
}

export class PlayBillingError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PlayBillingError";
  }
}

function mapPlaySubscriptionState(state: PlaySubscriptionPurchaseV2["subscriptionState"]): PlayPurchaseStatus {
  switch (state) {
    case "SUBSCRIPTION_STATE_ACTIVE":
      return "active";
    case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD":
      return "in_grace_period";
    case "SUBSCRIPTION_STATE_ON_HOLD":
      return "on_hold";
    case "SUBSCRIPTION_STATE_PAUSED":
      return "paused";
    case "SUBSCRIPTION_STATE_CANCELED":
      return "canceled";
    case "SUBSCRIPTION_STATE_EXPIRED":
    case "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED":
      return "expired";
    default:
      return "expired";
  }
}

function isEntitledStatus(status: PlayPurchaseStatus, expiryTime: Date | null, now: Date): boolean {
  if (status === "active" || status === "in_grace_period") return true;
  if (status === "canceled" && expiryTime && expiryTime.getTime() > now.getTime()) return true;
  return false;
}

/**
 * RTDN Subscription Notification types (Google Play Developer API).
 * https://developer.android.com/google/play/billing/rtdn-reference
 */
export const RTDN_SUBSCRIPTION_TYPE = {
  RECOVERED: 1,
  RENEWED: 2,
  CANCELED: 3,
  PURCHASED: 4,
  ON_HOLD: 5,
  IN_GRACE_PERIOD: 6,
  RESTARTED: 7,
  PRICE_CHANGE_CONFIRMED: 8,
  DEFERRED: 9,
  PAUSED: 10,
  PAUSE_SCHEDULE_CHANGED: 11,
  REVOKED: 12,
  EXPIRED: 13,
  PENDING_PURCHASE_CANCELED: 20,
} as const;

export const RTDN_ONE_TIME_TYPE = {
  PURCHASED: 1,
  CANCELED: 2,
} as const;

export type DeveloperNotificationPayload = {
  version?: string;
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: {
    version?: string;
    notificationType: number;
    purchaseToken: string;
    subscriptionId?: string;
  };
  oneTimeProductNotification?: {
    version?: string;
    notificationType: number;
    purchaseToken: string;
    sku: string;
  };
  voidedPurchaseNotification?: {
    purchaseToken: string;
    orderId?: string;
    productType?: number; // 1 = SUBSCRIPTION, 2 = ONE_TIME
    refundType?: number;
  };
  testNotification?: {
    version?: string;
  };
};

export type PlayBillingServiceDeps = {
  store: PlayBillingStore;
  playClient: GooglePlayApiClient | null;
  packageName: string;
  now?: () => Date;
};

export class GooglePlayBillingService {
  private readonly now: () => Date;

  constructor(private readonly deps: PlayBillingServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private requirePlayClient(): GooglePlayApiClient {
    if (!this.deps.playClient) {
      throw new PlayBillingError(
        503,
        "play_billing_unconfigured",
        "Google Play Billing verification is not configured on the server.",
      );
    }
    return this.deps.playClient;
  }

  async verifyAndGrantSubscription(input: {
    userId: string;
    productId: string;
    purchaseToken: string;
    basePlanId?: string;
  }): Promise<{
    alreadyGranted: boolean;
    purchase: PlayPurchaseRecord;
    account: UserBillingAccountState;
  }> {
    const client = this.requirePlayClient();
    const now = this.now();

    const existing = await this.deps.store.getPurchaseByToken(input.purchaseToken);
    if (existing && existing.userId !== input.userId) {
      throw new PlayBillingError(409, "purchase_token_owned_by_another_user", "This purchase belongs to another account.");
    }

    let playSub: PlaySubscriptionPurchaseV2;
    try {
      playSub = await client.getSubscriptionV2(this.deps.packageName, input.purchaseToken);
    } catch (error) {
      if (error instanceof GooglePlayApiError) {
        throw new PlayBillingError(error.status === 404 || error.status === 410 ? 400 : 502, error.code, error.message);
      }
      throw error;
    }

    const lineItem = playSub.lineItems?.[0];
    const resolvedProductId = lineItem?.productId || input.productId;
    const tier = tierForPlayProductId(resolvedProductId);
    if (!tier || tier === "free") {
      throw new PlayBillingError(400, "unknown_product", `Unknown subscription product: ${resolvedProductId}`);
    }

    const status = mapPlaySubscriptionState(playSub.subscriptionState);
    const expiryTime = lineItem?.expiryTime ? new Date(lineItem.expiryTime) : null;
    const entitled = isEntitledStatus(status, expiryTime, now);
    if (!entitled) {
      throw new PlayBillingError(402, "subscription_not_active", `Subscription is currently ${status}.`);
    }

    const basePlanId = lineItem?.offerDetails?.basePlanId ?? input.basePlanId ?? null;
    const offerId = lineItem?.offerDetails?.offerId ?? null;
    const autoRenewing = Boolean(lineItem?.autoRenewingPlan?.autoRenewEnabled);
    const orderId = playSub.latestOrderId ?? null;
    const cycleKey = orderId || (expiryTime ? expiryTime.toISOString() : `sub:${input.purchaseToken}`);

    // Idempotency: if this exact cycle was already granted, do NOT double-credit.
    const alreadyGranted = Boolean(existing && existing.lastGrantedCycleKey === cycleKey);

    let acknowledged = existing?.acknowledged ?? (playSub.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED");
    if (!acknowledged) {
      await client.acknowledgeSubscription(this.deps.packageName, resolvedProductId, input.purchaseToken);
      acknowledged = true;
    }

    const plan = BILLING_PLANS[tier];
    const account = await this.deps.store.applySubscriptionGrant({
      userId: input.userId,
      tier,
      status,
      productId: resolvedProductId,
      basePlanId,
      expiryTime,
      autoRenewing,
      grantMonthlyCredits: !alreadyGranted,
      cycleKey,
      summary: `Google Play ${plan.label} subscription (${basePlanId ?? resolvedProductId})`,
      now,
    });

    const purchase = await this.deps.store.upsertPurchase({
      userId: input.userId,
      kind: "subscription",
      productId: resolvedProductId,
      basePlanId,
      offerId,
      purchaseToken: input.purchaseToken,
      orderId,
      status,
      acknowledged,
      autoRenewing,
      creditsGranted: plan.monthlyGrantCredits,
      remainingCredits: 0,
      expiryTime,
      creditsExpireAt: null,
      lastGrantedCycleKey: cycleKey,
      rawStateJson: JSON.stringify(playSub),
    });

    return { alreadyGranted, purchase, account };
  }

  async verifyAndGrantTopup(input: {
    userId: string;
    productId: string;
    purchaseToken: string;
  }): Promise<{
    alreadyGranted: boolean;
    purchase: PlayPurchaseRecord;
    account: UserBillingAccountState;
  }> {
    const pack = topupPackForProductId(input.productId);
    if (!pack) {
      throw new PlayBillingError(400, "unknown_product", `Unknown top-up product: ${input.productId}`);
    }

    const existing = await this.deps.store.getPurchaseByToken(input.purchaseToken);
    if (existing) {
      if (existing.userId !== input.userId) {
        throw new PlayBillingError(409, "purchase_token_owned_by_another_user", "This purchase belongs to another account.");
      }
      const account = await this.deps.store.getOrCreateAccount(input.userId, this.now());
      return { alreadyGranted: true, purchase: existing, account };
    }

    const client = this.requirePlayClient();
    const now = this.now();

    let playProd;
    try {
      playProd = await client.getProductPurchase(this.deps.packageName, input.productId, input.purchaseToken);
    } catch (error) {
      if (error instanceof GooglePlayApiError) {
        throw new PlayBillingError(error.status === 404 || error.status === 410 ? 400 : 502, error.code, error.message);
      }
      throw error;
    }

    if (playProd.purchaseState !== 0) {
      throw new PlayBillingError(
        402,
        playProd.purchaseState === 2 ? "purchase_pending" : "purchase_canceled",
        playProd.purchaseState === 2
          ? "Purchase is still pending on Google Play."
          : "Purchase was canceled on Google Play.",
      );
    }

    if (playProd.acknowledgementState !== 1) {
      await client.acknowledgeProduct(this.deps.packageName, input.productId, input.purchaseToken);
    }
    if (playProd.consumptionState !== 1) {
      await client.consumeProduct(this.deps.packageName, input.productId, input.purchaseToken);
    }

    const creditsExpireAt = addMonthsUtc(now, TOPUP_EXPIRY_MONTHS);
    const purchase = await this.deps.store.upsertPurchase({
      userId: input.userId,
      kind: "topup",
      productId: input.productId,
      basePlanId: null,
      offerId: null,
      purchaseToken: input.purchaseToken,
      orderId: playProd.orderId ?? null,
      status: "consumed",
      acknowledged: true,
      autoRenewing: false,
      creditsGranted: pack.credits,
      remainingCredits: pack.credits,
      expiryTime: null,
      creditsExpireAt,
      lastGrantedCycleKey: playProd.orderId ?? input.purchaseToken,
      rawStateJson: JSON.stringify(playProd),
    });

    const account = await this.deps.store.applyTopupGrant({
      userId: input.userId,
      credits: pack.credits,
      summary: `Google Play top-up: ${pack.label} (+${pack.credits} credits, expires ${creditsExpireAt.toISOString().slice(0, 10)})`,
      now,
    });

    return { alreadyGranted: false, purchase, account };
  }

  async restorePurchases(input: {
    userId: string;
    purchases: { productId: string; purchaseToken: string; kind: PlayPurchaseKind; basePlanId?: string }[];
  }): Promise<{
    restoredSubscriptions: number;
    restoredTopups: number;
    skipped: number;
    account: UserBillingAccountState;
  }> {
    let restoredSubscriptions = 0;
    let restoredTopups = 0;
    let skipped = 0;

    for (const item of input.purchases) {
      try {
        if (item.kind === "subscription") {
          await this.verifyAndGrantSubscription({
            userId: input.userId,
            productId: item.productId,
            purchaseToken: item.purchaseToken,
            basePlanId: item.basePlanId,
          });
          restoredSubscriptions += 1;
        } else {
          const res = await this.verifyAndGrantTopup({
            userId: input.userId,
            productId: item.productId,
            purchaseToken: item.purchaseToken,
          });
          if (!res.alreadyGranted) restoredTopups += 1;
          else skipped += 1;
        }
      } catch {
        skipped += 1;
      }
    }

    const account = await this.deps.store.getOrCreateAccount(input.userId, this.now());
    return { restoredSubscriptions, restoredTopups, skipped, account };
  }

  /**
   * Process a verified Google Cloud Pub/Sub Real-time Developer Notification.
   */
  async handleRtdnPush(input: { messageId: string; dataBase64: string }): Promise<{
    ok: true;
    duplicate?: boolean;
    action: string;
    clawedBack?: number;
  }> {
    if (await this.deps.store.hasProcessedRtdn(input.messageId)) {
      return { ok: true, duplicate: true, action: "duplicate_ignored" };
    }

    let payload: DeveloperNotificationPayload;
    try {
      const json = Buffer.from(input.dataBase64, "base64").toString("utf8");
      payload = JSON.parse(json) as DeveloperNotificationPayload;
    } catch {
      throw new PlayBillingError(400, "invalid_rtdn_payload", "Could not decode Pub/Sub notification data.");
    }

    if (payload.packageName && payload.packageName !== this.deps.packageName) {
      await this.deps.store.recordRtdnEvent({
        messageId: input.messageId,
        notificationType: 0,
        purchaseToken: null,
        productId: null,
        status: "ignored",
        detail: `Package mismatch: ${payload.packageName}`,
      });
      return { ok: true, action: "package_mismatch_ignored" };
    }

    if (payload.testNotification) {
      await this.deps.store.recordRtdnEvent({
        messageId: input.messageId,
        notificationType: 0,
        purchaseToken: null,
        productId: null,
        status: "processed",
        detail: "testNotification",
      });
      return { ok: true, action: "test_notification" };
    }

    if (payload.subscriptionNotification) {
      return this.handleSubscriptionRtdn(input.messageId, payload.subscriptionNotification);
    }

    if (payload.voidedPurchaseNotification) {
      return this.handleVoidedRtdn(input.messageId, payload.voidedPurchaseNotification);
    }

    if (payload.oneTimeProductNotification) {
      return this.handleOneTimeRtdn(input.messageId, payload.oneTimeProductNotification);
    }

    await this.deps.store.recordRtdnEvent({
      messageId: input.messageId,
      notificationType: 0,
      purchaseToken: null,
      productId: null,
      status: "ignored",
      detail: "unrecognized_notification",
    });
    return { ok: true, action: "ignored" };
  }

  private async handleSubscriptionRtdn(
    messageId: string,
    notif: NonNullable<DeveloperNotificationPayload["subscriptionNotification"]>,
  ): Promise<{ ok: true; action: string; clawedBack?: number }> {
    const now = this.now();
    const existing = await this.deps.store.getPurchaseByToken(notif.purchaseToken);
    if (!existing) {
      await this.deps.store.recordRtdnEvent({
        messageId,
        notificationType: notif.notificationType,
        purchaseToken: notif.purchaseToken,
        productId: notif.subscriptionId ?? null,
        status: "unknown_token",
        detail: "No local user associated with purchaseToken yet",
      });
      return { ok: true, action: "unknown_token" };
    }

    const client = this.requirePlayClient();
    const playSub = await client.getSubscriptionV2(this.deps.packageName, notif.purchaseToken);
    const lineItem = playSub.lineItems?.[0];
    const resolvedProductId = lineItem?.productId || existing.productId;
    const resolvedTier = tierForPlayProductId(resolvedProductId) ?? "free";
    const basePlanId = lineItem?.offerDetails?.basePlanId ?? existing.basePlanId;
    const expiryTime = lineItem?.expiryTime ? new Date(lineItem.expiryTime) : existing.expiryTime;
    const autoRenewing = Boolean(lineItem?.autoRenewingPlan?.autoRenewEnabled);
    const orderId = playSub.latestOrderId ?? existing.orderId;
    const cycleKey = orderId || (expiryTime ? expiryTime.toISOString() : existing.lastGrantedCycleKey || notif.purchaseToken);

    let action = "updated";
    let clawedBack = 0;

    if (notif.notificationType === RTDN_SUBSCRIPTION_TYPE.REVOKED) {
      // Refund / revocation: immediately downgrade to Free and claw back unused cycle credits.
      const res = await this.deps.store.applySubscriptionStatusChange({
        userId: existing.userId,
        tier: "free",
        status: "revoked",
        productId: null,
        basePlanId: null,
        expiryTime: now,
        autoRenewing: false,
        clawbackCredits: existing.creditsGranted,
        summary: `Subscription revoked/refunded (${resolvedProductId})`,
        now,
      });
      clawedBack = res.clawedBack;
      await this.deps.store.upsertPurchase({
        ...existing,
        productId: resolvedProductId,
        basePlanId,
        orderId,
        status: "revoked",
        autoRenewing: false,
        expiryTime: now,
        rawStateJson: JSON.stringify(playSub),
      });
      action = "subscription_revoked_clawback";
    } else if (
      notif.notificationType === RTDN_SUBSCRIPTION_TYPE.ON_HOLD ||
      notif.notificationType === RTDN_SUBSCRIPTION_TYPE.PAUSED ||
      notif.notificationType === RTDN_SUBSCRIPTION_TYPE.EXPIRED ||
      notif.notificationType === RTDN_SUBSCRIPTION_TYPE.PENDING_PURCHASE_CANCELED
    ) {
      const status: PlayPurchaseStatus =
        notif.notificationType === RTDN_SUBSCRIPTION_TYPE.ON_HOLD
          ? "on_hold"
          : notif.notificationType === RTDN_SUBSCRIPTION_TYPE.PAUSED
            ? "paused"
            : "expired";
      await this.deps.store.applySubscriptionStatusChange({
        userId: existing.userId,
        tier: "free",
        status,
        productId: status === "expired" ? null : resolvedProductId,
        basePlanId: status === "expired" ? null : basePlanId,
        expiryTime,
        autoRenewing: false,
        now,
      });
      await this.deps.store.upsertPurchase({
        ...existing,
        productId: resolvedProductId,
        basePlanId,
        orderId,
        status,
        autoRenewing: false,
        expiryTime,
        rawStateJson: JSON.stringify(playSub),
      });
      action = `subscription_${status}`;
    } else if (notif.notificationType === RTDN_SUBSCRIPTION_TYPE.CANCELED) {
      // User canceled auto-renew, but retains access until expiryTime.
      const stillEntitled = expiryTime !== null && expiryTime.getTime() > now.getTime();
      await this.deps.store.applySubscriptionStatusChange({
        userId: existing.userId,
        tier: stillEntitled ? resolvedTier : "free",
        status: stillEntitled ? "canceled" : "expired",
        productId: stillEntitled ? resolvedProductId : null,
        basePlanId: stillEntitled ? basePlanId : null,
        expiryTime,
        autoRenewing: false,
        now,
      });
      await this.deps.store.upsertPurchase({
        ...existing,
        productId: resolvedProductId,
        basePlanId,
        orderId,
        status: stillEntitled ? "canceled" : "expired",
        autoRenewing: false,
        expiryTime,
        rawStateJson: JSON.stringify(playSub),
      });
      action = "subscription_canceled";
    } else if (notif.notificationType === RTDN_SUBSCRIPTION_TYPE.IN_GRACE_PERIOD) {
      await this.deps.store.applySubscriptionStatusChange({
        userId: existing.userId,
        tier: resolvedTier,
        status: "in_grace_period",
        productId: resolvedProductId,
        basePlanId,
        expiryTime,
        autoRenewing,
        now,
      });
      await this.deps.store.upsertPurchase({
        ...existing,
        productId: resolvedProductId,
        basePlanId,
        orderId,
        status: "in_grace_period",
        autoRenewing,
        expiryTime,
        rawStateJson: JSON.stringify(playSub),
      });
      action = "subscription_grace_period";
    } else {
      // RENEWED (2), RECOVERED (1), PURCHASED (4), RESTARTED (7), DEFERRED (9), etc.
      const shouldGrant =
        existing.lastGrantedCycleKey !== cycleKey &&
        resolvedTier !== "free" &&
        (notif.notificationType === RTDN_SUBSCRIPTION_TYPE.RENEWED ||
          notif.notificationType === RTDN_SUBSCRIPTION_TYPE.RECOVERED ||
          notif.notificationType === RTDN_SUBSCRIPTION_TYPE.PURCHASED ||
          notif.notificationType === RTDN_SUBSCRIPTION_TYPE.RESTARTED);

      const plan = BILLING_PLANS[resolvedTier];
      await this.deps.store.applySubscriptionGrant({
        userId: existing.userId,
        tier: resolvedTier,
        status: mapPlaySubscriptionState(playSub.subscriptionState),
        productId: resolvedProductId,
        basePlanId,
        expiryTime,
        autoRenewing,
        grantMonthlyCredits: shouldGrant,
        cycleKey,
        summary: `Google Play ${plan.label} renewal (${cycleKey})`,
        now,
      });
      await this.deps.store.upsertPurchase({
        ...existing,
        productId: resolvedProductId,
        basePlanId,
        orderId,
        status: mapPlaySubscriptionState(playSub.subscriptionState),
        autoRenewing,
        creditsGranted: shouldGrant ? plan.monthlyGrantCredits : existing.creditsGranted,
        expiryTime,
        lastGrantedCycleKey: shouldGrant ? cycleKey : existing.lastGrantedCycleKey,
        rawStateJson: JSON.stringify(playSub),
      });
      action = shouldGrant ? "subscription_renewed_granted" : "subscription_synced";
    }

    await this.deps.store.recordRtdnEvent({
      messageId,
      notificationType: notif.notificationType,
      purchaseToken: notif.purchaseToken,
      productId: resolvedProductId,
      status: "processed",
      detail: action,
    });
    return { ok: true, action, ...(clawedBack > 0 ? { clawedBack } : {}) };
  }

  private async handleOneTimeRtdn(
    messageId: string,
    notif: NonNullable<DeveloperNotificationPayload["oneTimeProductNotification"]>,
  ): Promise<{ ok: true; action: string; clawedBack?: number }> {
    const now = this.now();
    const existing = await this.deps.store.getPurchaseByToken(notif.purchaseToken);
    if (!existing) {
      await this.deps.store.recordRtdnEvent({
        messageId,
        notificationType: notif.notificationType,
        purchaseToken: notif.purchaseToken,
        productId: notif.sku,
        status: "unknown_token",
      });
      return { ok: true, action: "unknown_token" };
    }

    if (notif.notificationType === RTDN_ONE_TIME_TYPE.CANCELED) {
      const res = await this.deps.store.applyTopupClawback({
        userId: existing.userId,
        purchaseToken: notif.purchaseToken,
        summary: `Top-up canceled/refunded (${existing.productId})`,
        now,
      });
      await this.deps.store.recordRtdnEvent({
        messageId,
        notificationType: notif.notificationType,
        purchaseToken: notif.purchaseToken,
        productId: existing.productId,
        status: "processed",
        detail: `topup_clawback:${res.clawedBack}`,
      });
      return { ok: true, action: "topup_revoked_clawback", clawedBack: res.clawedBack };
    }

    await this.deps.store.recordRtdnEvent({
      messageId,
      notificationType: notif.notificationType,
      purchaseToken: notif.purchaseToken,
      productId: existing.productId,
      status: "processed",
      detail: "one_time_noop",
    });
    return { ok: true, action: "one_time_noop" };
  }

  private async handleVoidedRtdn(
    messageId: string,
    notif: NonNullable<DeveloperNotificationPayload["voidedPurchaseNotification"]>,
  ): Promise<{ ok: true; action: string; clawedBack?: number }> {
    const now = this.now();
    const existing = await this.deps.store.getPurchaseByToken(notif.purchaseToken);
    if (!existing) {
      await this.deps.store.recordRtdnEvent({
        messageId,
        notificationType: 99,
        purchaseToken: notif.purchaseToken,
        productId: null,
        status: "unknown_token",
      });
      return { ok: true, action: "unknown_token" };
    }

    if (existing.kind === "topup") {
      const res = await this.deps.store.applyTopupClawback({
        userId: existing.userId,
        purchaseToken: notif.purchaseToken,
        summary: `Voided top-up refund (${existing.productId})`,
        now,
      });
      await this.deps.store.recordRtdnEvent({
        messageId,
        notificationType: 99,
        purchaseToken: notif.purchaseToken,
        productId: existing.productId,
        status: "processed",
        detail: `voided_topup_clawback:${res.clawedBack}`,
      });
      return { ok: true, action: "voided_topup_clawback", clawedBack: res.clawedBack };
    }

    // Voided subscription
    const res = await this.deps.store.applySubscriptionStatusChange({
      userId: existing.userId,
      tier: "free",
      status: "revoked",
      productId: null,
      basePlanId: null,
      expiryTime: now,
      autoRenewing: false,
      clawbackCredits: existing.creditsGranted,
      summary: `Voided subscription refund (${existing.productId})`,
      now,
    });
    await this.deps.store.upsertPurchase({
      ...existing,
      status: "revoked",
      autoRenewing: false,
      expiryTime: now,
    });
    await this.deps.store.recordRtdnEvent({
      messageId,
      notificationType: 99,
      purchaseToken: notif.purchaseToken,
      productId: existing.productId,
      status: "processed",
      detail: `voided_subscription_clawback:${res.clawedBack}`,
    });
    return { ok: true, action: "voided_subscription_clawback", clawedBack: res.clawedBack };
  }

  async runMonthlyGrantSweep(): Promise<{
    expiredTopups: number;
    expiredCredits: number;
    freeRenewals: number;
    yearlyRenewals: number;
  }> {
    return this.deps.store.sweepExpiredTopupsAndMonthlyGrants(this.now());
  }
}

function toPurchaseRecord(row: {
  id: string;
  userId: string;
  kind: string;
  productId: string;
  basePlanId: string | null;
  offerId: string | null;
  purchaseToken: string;
  orderId: string | null;
  status: string;
  acknowledged: boolean;
  autoRenewing: boolean;
  creditsGranted: number;
  remainingCredits: number;
  expiryTime: Date | null;
  creditsExpireAt: Date | null;
  lastGrantedCycleKey: string | null;
  rawStateJson: string | null;
  createdAt: Date;
  updatedAt: Date;
}): PlayPurchaseRecord {
  return {
    ...row,
    kind: row.kind === "topup" ? "topup" : "subscription",
    status: row.status as PlayPurchaseStatus,
  };
}

export class PrismaPlayBillingStore implements PlayBillingStore {
  constructor(private readonly db: Db) {}

  async getPurchaseByToken(purchaseToken: string): Promise<PlayPurchaseRecord | null> {
    const row = await this.db.playPurchase.findUnique({ where: { purchaseToken } });
    return row ? toPurchaseRecord(row) : null;
  }

  async listUserPurchases(userId: string, limit = 20): Promise<PlayPurchaseRecord[]> {
    const rows = await this.db.playPurchase.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.map(toPurchaseRecord);
  }

  async upsertPurchase(input: Omit<PlayPurchaseRecord, "id" | "createdAt" | "updatedAt">): Promise<PlayPurchaseRecord> {
    const row = await this.db.playPurchase.upsert({
      where: { purchaseToken: input.purchaseToken },
      create: { ...input },
      update: {
        productId: input.productId,
        basePlanId: input.basePlanId,
        offerId: input.offerId,
        orderId: input.orderId,
        status: input.status,
        acknowledged: input.acknowledged,
        autoRenewing: input.autoRenewing,
        creditsGranted: input.creditsGranted,
        remainingCredits: input.remainingCredits,
        expiryTime: input.expiryTime,
        creditsExpireAt: input.creditsExpireAt,
        lastGrantedCycleKey: input.lastGrantedCycleKey,
        rawStateJson: input.rawStateJson,
      },
    });
    return toPurchaseRecord(row);
  }

  async getActiveTopupCredits(userId: string, now: Date): Promise<{ totalRemaining: number; nextExpiry: Date | null }> {
    const lots = await this.db.playPurchase.findMany({
      where: {
        userId,
        kind: "topup",
        status: { not: "revoked" },
        remainingCredits: { gt: 0 },
        creditsExpireAt: { gt: now },
      },
      orderBy: { creditsExpireAt: "asc" },
    });
    let totalRemaining = 0;
    for (const lot of lots) totalRemaining += lot.remainingCredits;
    return { totalRemaining, nextExpiry: lots[0]?.creditsExpireAt ?? null };
  }

  async getOrCreateAccount(userId: string, now: Date): Promise<UserBillingAccountState> {
    let row = await this.db.userUsageAccount.findUnique({ where: { userId } });
    if (!row) {
      const freePlan = BILLING_PLANS.free;
      row = await this.db.userUsageAccount.create({
        data: {
          userId,
          tier: "free",
          balanceCredits: freePlan.monthlyGrantCredits,
          reservedCredits: 0,
          monthlyGrantCredits: freePlan.monthlyGrantCredits,
          periodStart: now,
        },
      });
    }
    const tier = normalizeTier(row.tier);
    return {
      userId: row.userId,
      tier,
      balanceCredits: row.balanceCredits,
      reservedCredits: row.reservedCredits,
      monthlyGrantCredits: row.monthlyGrantCredits,
      maxVideoSeconds: row.maxVideoSeconds ?? BILLING_PLANS[tier].maxVideoSeconds,
      periodStart: row.periodStart,
      subscriptionStatus: row.subscriptionStatus,
      subscriptionExpiresAt: row.subscriptionExpiresAt,
      subscriptionAutoRenew: row.subscriptionAutoRenew,
      activeProductId: row.activeProductId,
      activeBasePlanId: row.activeBasePlanId,
    };
  }

  async applySubscriptionGrant(input: {
    userId: string;
    tier: UsageTier;
    status: PlayPurchaseStatus;
    productId: string;
    basePlanId: string | null;
    expiryTime: Date | null;
    autoRenewing: boolean;
    grantMonthlyCredits: boolean;
    cycleKey: string;
    summary: string;
    now: Date;
  }): Promise<UserBillingAccountState> {
    const plan = BILLING_PLANS[input.tier];
    const current = await this.getOrCreateAccount(input.userId, input.now);
    const activeTopups = await this.getActiveTopupCredits(input.userId, input.now);

    const nextBalance = input.grantMonthlyCredits
      ? plan.monthlyGrantCredits + activeTopups.totalRemaining
      : current.balanceCredits;

    const updated = await this.db.userUsageAccount.update({
      where: { userId: input.userId },
      data: {
        tier: input.tier,
        monthlyGrantCredits: plan.monthlyGrantCredits,
        maxVideoSeconds: null, // use tier default
        balanceCredits: nextBalance,
        periodStart: input.grantMonthlyCredits ? input.now : current.periodStart,
        subscriptionStatus: input.status,
        subscriptionExpiresAt: input.expiryTime,
        subscriptionAutoRenew: input.autoRenewing,
        activeProductId: input.productId,
        activeBasePlanId: input.basePlanId,
      },
    });

    if (input.grantMonthlyCredits) {
      await this.db.usageLedgerEntry.create({
        data: {
          userId: input.userId,
          kind: "grant",
          deltaCredits: nextBalance - current.balanceCredits,
          balanceAfter: nextBalance,
          summary: `${input.summary} (cycle reset to ${plan.monthlyGrantCredits} + ${activeTopups.totalRemaining} top-up)`,
        },
      });
    }

    return {
      userId: updated.userId,
      tier: normalizeTier(updated.tier),
      balanceCredits: updated.balanceCredits,
      reservedCredits: updated.reservedCredits,
      monthlyGrantCredits: updated.monthlyGrantCredits,
      maxVideoSeconds: updated.maxVideoSeconds ?? plan.maxVideoSeconds,
      periodStart: updated.periodStart,
      subscriptionStatus: updated.subscriptionStatus,
      subscriptionExpiresAt: updated.subscriptionExpiresAt,
      subscriptionAutoRenew: updated.subscriptionAutoRenew,
      activeProductId: updated.activeProductId,
      activeBasePlanId: updated.activeBasePlanId,
    };
  }

  async applySubscriptionStatusChange(input: {
    userId: string;
    tier: UsageTier;
    status: PlayPurchaseStatus;
    productId: string | null;
    basePlanId: string | null;
    expiryTime: Date | null;
    autoRenewing: boolean;
    clawbackCredits?: number;
    summary?: string;
    now: Date;
  }): Promise<{ account: UserBillingAccountState; clawedBack: number }> {
    const plan = BILLING_PLANS[input.tier];
    const current = await this.getOrCreateAccount(input.userId, input.now);
    const activeTopups = await this.getActiveTopupCredits(input.userId, input.now);

    let clawedBack = 0;
    let nextBalance = current.balanceCredits;
    if (input.clawbackCredits && input.clawbackCredits > 0) {
      // Only claw back unused subscription/monthly credits; preserve unrelated active top-ups.
      const removableMonthly = Math.max(0, current.balanceCredits - activeTopups.totalRemaining);
      clawedBack = Math.min(removableMonthly, input.clawbackCredits);
      nextBalance = Math.max(0, current.balanceCredits - clawedBack);
    }

    const updated = await this.db.userUsageAccount.update({
      where: { userId: input.userId },
      data: {
        tier: input.tier,
        monthlyGrantCredits: plan.monthlyGrantCredits,
        maxVideoSeconds: null,
        balanceCredits: nextBalance,
        subscriptionStatus: input.status,
        subscriptionExpiresAt: input.expiryTime,
        subscriptionAutoRenew: input.autoRenewing,
        activeProductId: input.productId,
        activeBasePlanId: input.basePlanId,
      },
    });

    if (clawedBack > 0) {
      await this.db.usageLedgerEntry.create({
        data: {
          userId: input.userId,
          kind: "clawback",
          deltaCredits: -clawedBack,
          balanceAfter: nextBalance,
          summary: input.summary || `Clawed back ${clawedBack} unused credits`,
        },
      });
    }

    return {
      clawedBack,
      account: {
        userId: updated.userId,
        tier: normalizeTier(updated.tier),
        balanceCredits: updated.balanceCredits,
        reservedCredits: updated.reservedCredits,
        monthlyGrantCredits: updated.monthlyGrantCredits,
        maxVideoSeconds: updated.maxVideoSeconds ?? plan.maxVideoSeconds,
        periodStart: updated.periodStart,
        subscriptionStatus: updated.subscriptionStatus,
        subscriptionExpiresAt: updated.subscriptionExpiresAt,
        subscriptionAutoRenew: updated.subscriptionAutoRenew,
        activeProductId: updated.activeProductId,
        activeBasePlanId: updated.activeBasePlanId,
      },
    };
  }

  async applyTopupGrant(input: {
    userId: string;
    credits: number;
    summary: string;
    now: Date;
  }): Promise<UserBillingAccountState> {
    const current = await this.getOrCreateAccount(input.userId, input.now);
    const nextBalance = current.balanceCredits + input.credits;
    const updated = await this.db.userUsageAccount.update({
      where: { userId: input.userId },
      data: { balanceCredits: nextBalance },
    });
    await this.db.usageLedgerEntry.create({
      data: {
        userId: input.userId,
        kind: "topup",
        deltaCredits: input.credits,
        balanceAfter: nextBalance,
        summary: input.summary,
      },
    });
    const tier = normalizeTier(updated.tier);
    return {
      userId: updated.userId,
      tier,
      balanceCredits: updated.balanceCredits,
      reservedCredits: updated.reservedCredits,
      monthlyGrantCredits: updated.monthlyGrantCredits,
      maxVideoSeconds: updated.maxVideoSeconds ?? BILLING_PLANS[tier].maxVideoSeconds,
      periodStart: updated.periodStart,
      subscriptionStatus: updated.subscriptionStatus,
      subscriptionExpiresAt: updated.subscriptionExpiresAt,
      subscriptionAutoRenew: updated.subscriptionAutoRenew,
      activeProductId: updated.activeProductId,
      activeBasePlanId: updated.activeBasePlanId,
    };
  }

  async applyTopupClawback(input: {
    userId: string;
    purchaseToken: string;
    summary: string;
    now: Date;
  }): Promise<{ account: UserBillingAccountState; clawedBack: number }> {
    const lot = await this.db.playPurchase.findUnique({ where: { purchaseToken: input.purchaseToken } });
    const current = await this.getOrCreateAccount(input.userId, input.now);
    const removable = lot && lot.status !== "revoked" ? Math.max(0, lot.remainingCredits) : 0;
    const clawedBack = Math.min(current.balanceCredits, removable);
    const nextBalance = Math.max(0, current.balanceCredits - clawedBack);

    if (lot) {
      await this.db.playPurchase.update({
        where: { purchaseToken: input.purchaseToken },
        data: { status: "revoked", remainingCredits: 0 },
      });
    }
    const updated = await this.db.userUsageAccount.update({
      where: { userId: input.userId },
      data: { balanceCredits: nextBalance },
    });
    if (clawedBack > 0) {
      await this.db.usageLedgerEntry.create({
        data: {
          userId: input.userId,
          kind: "clawback",
          deltaCredits: -clawedBack,
          balanceAfter: nextBalance,
          summary: input.summary,
        },
      });
    }
    const tier = normalizeTier(updated.tier);
    return {
      clawedBack,
      account: {
        userId: updated.userId,
        tier,
        balanceCredits: updated.balanceCredits,
        reservedCredits: updated.reservedCredits,
        monthlyGrantCredits: updated.monthlyGrantCredits,
        maxVideoSeconds: updated.maxVideoSeconds ?? BILLING_PLANS[tier].maxVideoSeconds,
        periodStart: updated.periodStart,
        subscriptionStatus: updated.subscriptionStatus,
        subscriptionExpiresAt: updated.subscriptionExpiresAt,
        subscriptionAutoRenew: updated.subscriptionAutoRenew,
        activeProductId: updated.activeProductId,
        activeBasePlanId: updated.activeBasePlanId,
      },
    };
  }

  async hasProcessedRtdn(messageId: string): Promise<boolean> {
    const row = await this.db.playRtdnEvent.findUnique({ where: { messageId }, select: { id: true } });
    return Boolean(row);
  }

  async recordRtdnEvent(input: {
    messageId: string;
    notificationType: number;
    purchaseToken: string | null;
    productId: string | null;
    status: string;
    detail?: string;
  }): Promise<void> {
    await this.db.playRtdnEvent.upsert({
      where: { messageId: input.messageId },
      create: {
        messageId: input.messageId,
        notificationType: input.notificationType,
        purchaseToken: input.purchaseToken,
        productId: input.productId,
        status: input.status,
        detail: input.detail ?? null,
      },
      update: {},
    });
  }

  async sweepExpiredTopupsAndMonthlyGrants(now: Date): Promise<{
    expiredTopups: number;
    expiredCredits: number;
    freeRenewals: number;
    yearlyRenewals: number;
  }> {
    let expiredTopups = 0;
    let expiredCredits = 0;
    let freeRenewals = 0;
    let yearlyRenewals = 0;

    // 1. Expire top-up lots older than 12 months
    const dueExpired = await this.db.playPurchase.findMany({
      where: {
        kind: "topup",
        status: { not: "revoked" },
        remainingCredits: { gt: 0 },
        creditsExpireAt: { lte: now },
      },
      take: 200,
    });
    for (const lot of dueExpired) {
      const acct = await this.getOrCreateAccount(lot.userId, now);
      const deduct = Math.min(acct.balanceCredits, lot.remainingCredits);
      await this.db.playPurchase.update({ where: { id: lot.id }, data: { remainingCredits: 0 } });
      if (deduct > 0) {
        const nextBalance = Math.max(0, acct.balanceCredits - deduct);
        await this.db.userUsageAccount.update({
          where: { userId: lot.userId },
          data: { balanceCredits: nextBalance },
        });
        await this.db.usageLedgerEntry.create({
          data: {
            userId: lot.userId,
            kind: "expire",
            deltaCredits: -deduct,
            balanceAfter: nextBalance,
            summary: `Expired ${deduct} unused top-up credits after 12 months (${lot.productId})`,
          },
        });
        expiredCredits += deduct;
      }
      expiredTopups += 1;
    }

    // 2. Monthly grant reset for Free accounts and active Yearly subscribers
    const cutoff = new Date(now.getTime() - CYCLE_MS);
    const dueAccounts = await this.db.userUsageAccount.findMany({
      where: { periodStart: { lte: cutoff } },
      take: 500,
    });
    for (const row of dueAccounts) {
      const tier = normalizeTier(row.tier);
      const activeTopups = await this.getActiveTopupCredits(row.userId, now);

      if (tier === "free") {
        const grant = BILLING_PLANS.free.monthlyGrantCredits;
        const nextBalance = grant + activeTopups.totalRemaining;
        await this.db.userUsageAccount.update({
          where: { userId: row.userId },
          data: { balanceCredits: nextBalance, monthlyGrantCredits: grant, periodStart: now },
        });
        await this.db.usageLedgerEntry.create({
          data: {
            userId: row.userId,
            kind: "grant",
            deltaCredits: nextBalance - row.balanceCredits,
            balanceAfter: nextBalance,
            summary: `Monthly Free credit grant (${grant} credits)`,
          },
        });
        freeRenewals += 1;
      } else if (
        (row.subscriptionStatus === "active" || row.subscriptionStatus === "in_grace_period" || row.subscriptionStatus === "canceled") &&
        row.subscriptionExpiresAt &&
        row.subscriptionExpiresAt.getTime() > now.getTime()
      ) {
        const grant = BILLING_PLANS[tier].monthlyGrantCredits;
        const nextBalance = grant + activeTopups.totalRemaining;
        await this.db.userUsageAccount.update({
          where: { userId: row.userId },
          data: { balanceCredits: nextBalance, monthlyGrantCredits: grant, periodStart: now },
        });
        await this.db.usageLedgerEntry.create({
          data: {
            userId: row.userId,
            kind: "grant",
            deltaCredits: nextBalance - row.balanceCredits,
            balanceAfter: nextBalance,
            summary: `Monthly ${BILLING_PLANS[tier].label} cycle grant (${grant} credits)`,
          },
        });
        yearlyRenewals += 1;
      }
    }

    return { expiredTopups, expiredCredits, freeRenewals, yearlyRenewals };
  }
}

/**
 * In-memory PlayBillingStore for fast, deterministic unit tests.
 */
export class MemoryPlayBillingStore implements PlayBillingStore {
  public readonly accounts = new Map<string, UserBillingAccountState>();
  public readonly purchases = new Map<string, PlayPurchaseRecord>();
  public readonly rtdnEvents = new Map<string, { notificationType: number; status: string; detail?: string }>();
  public readonly ledger: { userId: string; kind: string; deltaCredits: number; balanceAfter: number; summary: string }[] = [];
  private seq = 0;

  async getPurchaseByToken(purchaseToken: string): Promise<PlayPurchaseRecord | null> {
    return this.purchases.get(purchaseToken) ?? null;
  }

  async listUserPurchases(userId: string, limit = 20): Promise<PlayPurchaseRecord[]> {
    return [...this.purchases.values()]
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async upsertPurchase(input: Omit<PlayPurchaseRecord, "id" | "createdAt" | "updatedAt">): Promise<PlayPurchaseRecord> {
    const existing = this.purchases.get(input.purchaseToken);
    const now = new Date();
    const record: PlayPurchaseRecord = {
      ...input,
      id: existing?.id ?? `play_${++this.seq}`,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.purchases.set(input.purchaseToken, record);
    return record;
  }

  async getActiveTopupCredits(userId: string, now: Date): Promise<{ totalRemaining: number; nextExpiry: Date | null }> {
    const lots = [...this.purchases.values()]
      .filter(
        (p) =>
          p.userId === userId &&
          p.kind === "topup" &&
          p.status !== "revoked" &&
          p.remainingCredits > 0 &&
          p.creditsExpireAt &&
          p.creditsExpireAt.getTime() > now.getTime(),
      )
      .sort((a, b) => a.creditsExpireAt!.getTime() - b.creditsExpireAt!.getTime());
    const totalRemaining = lots.reduce((sum, l) => sum + l.remainingCredits, 0);
    return { totalRemaining, nextExpiry: lots[0]?.creditsExpireAt ?? null };
  }

  async getOrCreateAccount(userId: string, now: Date): Promise<UserBillingAccountState> {
    let acct = this.accounts.get(userId);
    if (!acct) {
      const free = BILLING_PLANS.free;
      acct = {
        userId,
        tier: "free",
        balanceCredits: free.monthlyGrantCredits,
        reservedCredits: 0,
        monthlyGrantCredits: free.monthlyGrantCredits,
        maxVideoSeconds: free.maxVideoSeconds,
        periodStart: now,
        subscriptionStatus: "none",
        subscriptionExpiresAt: null,
        subscriptionAutoRenew: false,
        activeProductId: null,
        activeBasePlanId: null,
      };
      this.accounts.set(userId, acct);
    }
    return { ...acct };
  }

  /** Simulate spending credits (monthly pool first, then oldest active top-ups FIFO). */
  spendCredits(userId: string, credits: number, now: Date) {
    const acct = this.accounts.get(userId);
    if (!acct) return;
    const spent = Math.min(acct.balanceCredits, Math.max(0, credits));
    const activeTopups = [...this.purchases.values()]
      .filter(
        (p) =>
          p.userId === userId &&
          p.kind === "topup" &&
          p.status !== "revoked" &&
          p.remainingCredits > 0 &&
          p.creditsExpireAt &&
          p.creditsExpireAt.getTime() > now.getTime(),
      )
      .sort((a, b) => a.creditsExpireAt!.getTime() - b.creditsExpireAt!.getTime());
    const topupTotal = activeTopups.reduce((s, l) => s + l.remainingCredits, 0);
    const monthlyPool = Math.max(0, acct.balanceCredits - topupTotal);
    let fromTopups = Math.max(0, spent - monthlyPool);
    for (const lot of activeTopups) {
      if (fromTopups <= 0) break;
      const take = Math.min(lot.remainingCredits, fromTopups);
      lot.remainingCredits -= take;
      fromTopups -= take;
    }
    acct.balanceCredits = Math.max(0, acct.balanceCredits - spent);
  }

  async applySubscriptionGrant(input: {
    userId: string;
    tier: UsageTier;
    status: PlayPurchaseStatus;
    productId: string;
    basePlanId: string | null;
    expiryTime: Date | null;
    autoRenewing: boolean;
    grantMonthlyCredits: boolean;
    cycleKey: string;
    summary: string;
    now: Date;
  }): Promise<UserBillingAccountState> {
    await this.getOrCreateAccount(input.userId, input.now);
    const acct = this.accounts.get(input.userId)!;
    const plan = BILLING_PLANS[input.tier];
    const activeTopups = await this.getActiveTopupCredits(input.userId, input.now);
    const prev = acct.balanceCredits;

    acct.tier = input.tier;
    acct.monthlyGrantCredits = plan.monthlyGrantCredits;
    acct.maxVideoSeconds = plan.maxVideoSeconds;
    acct.subscriptionStatus = input.status;
    acct.subscriptionExpiresAt = input.expiryTime;
    acct.subscriptionAutoRenew = input.autoRenewing;
    acct.activeProductId = input.productId;
    acct.activeBasePlanId = input.basePlanId;
    if (input.grantMonthlyCredits) {
      acct.balanceCredits = plan.monthlyGrantCredits + activeTopups.totalRemaining;
      acct.periodStart = input.now;
      this.ledger.push({
        userId: input.userId,
        kind: "grant",
        deltaCredits: acct.balanceCredits - prev,
        balanceAfter: acct.balanceCredits,
        summary: input.summary,
      });
    }
    return { ...acct };
  }

  async applySubscriptionStatusChange(input: {
    userId: string;
    tier: UsageTier;
    status: PlayPurchaseStatus;
    productId: string | null;
    basePlanId: string | null;
    expiryTime: Date | null;
    autoRenewing: boolean;
    clawbackCredits?: number;
    summary?: string;
    now: Date;
  }): Promise<{ account: UserBillingAccountState; clawedBack: number }> {
    await this.getOrCreateAccount(input.userId, input.now);
    const acct = this.accounts.get(input.userId)!;
    const plan = BILLING_PLANS[input.tier];
    const activeTopups = await this.getActiveTopupCredits(input.userId, input.now);

    let clawedBack = 0;
    if (input.clawbackCredits && input.clawbackCredits > 0) {
      const removableMonthly = Math.max(0, acct.balanceCredits - activeTopups.totalRemaining);
      clawedBack = Math.min(removableMonthly, input.clawbackCredits);
      acct.balanceCredits = Math.max(0, acct.balanceCredits - clawedBack);
      if (clawedBack > 0) {
        this.ledger.push({
          userId: input.userId,
          kind: "clawback",
          deltaCredits: -clawedBack,
          balanceAfter: acct.balanceCredits,
          summary: input.summary || "Subscription clawback",
        });
      }
    }

    acct.tier = input.tier;
    acct.monthlyGrantCredits = plan.monthlyGrantCredits;
    acct.maxVideoSeconds = plan.maxVideoSeconds;
    acct.subscriptionStatus = input.status;
    acct.subscriptionExpiresAt = input.expiryTime;
    acct.subscriptionAutoRenew = input.autoRenewing;
    acct.activeProductId = input.productId;
    acct.activeBasePlanId = input.basePlanId;
    return { account: { ...acct }, clawedBack };
  }

  async applyTopupGrant(input: {
    userId: string;
    credits: number;
    summary: string;
    now: Date;
  }): Promise<UserBillingAccountState> {
    await this.getOrCreateAccount(input.userId, input.now);
    const acct = this.accounts.get(input.userId)!;
    acct.balanceCredits += input.credits;
    this.ledger.push({
      userId: input.userId,
      kind: "topup",
      deltaCredits: input.credits,
      balanceAfter: acct.balanceCredits,
      summary: input.summary,
    });
    return { ...acct };
  }

  async applyTopupClawback(input: {
    userId: string;
    purchaseToken: string;
    summary: string;
    now: Date;
  }): Promise<{ account: UserBillingAccountState; clawedBack: number }> {
    await this.getOrCreateAccount(input.userId, input.now);
    const acct = this.accounts.get(input.userId)!;
    const lot = this.purchases.get(input.purchaseToken);
    const removable = lot && lot.status !== "revoked" ? Math.max(0, lot.remainingCredits) : 0;
    const clawedBack = Math.min(acct.balanceCredits, removable);
    if (lot) {
      lot.status = "revoked";
      lot.remainingCredits = 0;
    }
    acct.balanceCredits = Math.max(0, acct.balanceCredits - clawedBack);
    if (clawedBack > 0) {
      this.ledger.push({
        userId: input.userId,
        kind: "clawback",
        deltaCredits: -clawedBack,
        balanceAfter: acct.balanceCredits,
        summary: input.summary,
      });
    }
    return { account: { ...acct }, clawedBack };
  }

  async hasProcessedRtdn(messageId: string): Promise<boolean> {
    return this.rtdnEvents.has(messageId);
  }

  async recordRtdnEvent(input: {
    messageId: string;
    notificationType: number;
    purchaseToken: string | null;
    productId: string | null;
    status: string;
    detail?: string;
  }): Promise<void> {
    if (!this.rtdnEvents.has(input.messageId)) {
      this.rtdnEvents.set(input.messageId, {
        notificationType: input.notificationType,
        status: input.status,
        detail: input.detail,
      });
    }
  }

  async sweepExpiredTopupsAndMonthlyGrants(now: Date): Promise<{
    expiredTopups: number;
    expiredCredits: number;
    freeRenewals: number;
    yearlyRenewals: number;
  }> {
    let expiredTopups = 0;
    let expiredCredits = 0;
    let freeRenewals = 0;
    let yearlyRenewals = 0;

    for (const lot of this.purchases.values()) {
      if (
        lot.kind === "topup" &&
        lot.status !== "revoked" &&
        lot.remainingCredits > 0 &&
        lot.creditsExpireAt &&
        lot.creditsExpireAt.getTime() <= now.getTime()
      ) {
        const acct = this.accounts.get(lot.userId);
        if (acct) {
          const deduct = Math.min(acct.balanceCredits, lot.remainingCredits);
          acct.balanceCredits = Math.max(0, acct.balanceCredits - deduct);
          expiredCredits += deduct;
          if (deduct > 0) {
            this.ledger.push({
              userId: lot.userId,
              kind: "expire",
              deltaCredits: -deduct,
              balanceAfter: acct.balanceCredits,
              summary: `Expired ${deduct} top-up credits`,
            });
          }
        }
        lot.remainingCredits = 0;
        expiredTopups += 1;
      }
    }

    const cutoff = now.getTime() - CYCLE_MS;
    for (const acct of this.accounts.values()) {
      if (acct.periodStart.getTime() > cutoff) continue;
      const activeTopups = await this.getActiveTopupCredits(acct.userId, now);
      if (acct.tier === "free") {
        const grant = BILLING_PLANS.free.monthlyGrantCredits;
        const prev = acct.balanceCredits;
        acct.balanceCredits = grant + activeTopups.totalRemaining;
        acct.monthlyGrantCredits = grant;
        acct.periodStart = now;
        this.ledger.push({
          userId: acct.userId,
          kind: "grant",
          deltaCredits: acct.balanceCredits - prev,
          balanceAfter: acct.balanceCredits,
          summary: "Monthly Free credit grant",
        });
        freeRenewals += 1;
      } else if (
        (acct.subscriptionStatus === "active" ||
          acct.subscriptionStatus === "in_grace_period" ||
          acct.subscriptionStatus === "canceled") &&
        acct.subscriptionExpiresAt &&
        acct.subscriptionExpiresAt.getTime() > now.getTime()
      ) {
        const grant = BILLING_PLANS[acct.tier].monthlyGrantCredits;
        const prev = acct.balanceCredits;
        acct.balanceCredits = grant + activeTopups.totalRemaining;
        acct.monthlyGrantCredits = grant;
        acct.periodStart = now;
        this.ledger.push({
          userId: acct.userId,
          kind: "grant",
          deltaCredits: acct.balanceCredits - prev,
          balanceAfter: acct.balanceCredits,
          summary: `Monthly ${BILLING_PLANS[acct.tier].label} cycle grant`,
        });
        yearlyRenewals += 1;
      }
    }

    return { expiredTopups, expiredCredits, freeRenewals, yearlyRenewals };
  }
}
