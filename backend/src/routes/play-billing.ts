/**
 * Google Play Billing HTTP routes:
 * - GET  /billing/play/catalog             (authenticated)
 * - GET  /billing/play/entitlements        (authenticated)
 * - POST /billing/play/verify/subscription (authenticated)
 * - POST /billing/play/verify/topup        (authenticated)
 * - POST /billing/play/restore             (authenticated)
 * - POST /billing/play/rtdn                (Pub/Sub OIDC JWT authenticated)
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import {
  BILLING_PLANS,
  GOOGLE_PLAY_DEFAULT_PACKAGE_NAME,
  PLAY_PRODUCT_IDS,
  playManageSubscriptionUrl,
  TOPUP_EXPIRY_MONTHS,
  TOPUP_PACKS,
  VIDEO_CREDITS_PER_SECOND,
} from "../billing-constants.js";
import { env } from "../env.js";
import {
  GooglePlayBillingService,
  PlayBillingError,
  PrismaPlayBillingStore,
  type PlayBillingStore,
} from "../google-play-billing.js";
import {
  createPubSubOidcVerifier,
  LiveGooglePlayApiClient,
  loadServiceAccount,
  type GooglePlayApiClient,
  type PubSubOidcVerifier,
} from "../google-play-client.js";

const verifySubSchema = z
  .object({
    productId: z.string().trim().min(1).max(128),
    purchaseToken: z.string().trim().min(8).max(1024),
    basePlanId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

const verifyTopupSchema = z
  .object({
    productId: z.string().trim().min(1).max(128),
    purchaseToken: z.string().trim().min(8).max(1024),
  })
  .strict();

const restoreSchema = z
  .object({
    purchases: z
      .array(
        z
          .object({
            productId: z.string().trim().min(1).max(128),
            purchaseToken: z.string().trim().min(8).max(1024),
            kind: z.enum(["subscription", "topup"]),
            basePlanId: z.string().trim().min(1).max(128).optional(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

const rtdnPushSchema = z.object({
  message: z.object({
    data: z.string().min(1),
    messageId: z.string().min(1).max(256),
    publishTime: z.string().optional(),
  }),
  subscription: z.string().optional(),
});

export type PlayBillingRouteOptions = {
  requireUser?: typeof requireUser;
  store?: PlayBillingStore;
  playClient?: GooglePlayApiClient | null;
  verifyOidc?: PubSubOidcVerifier;
  packageName?: string;
  now?: () => Date;
};

let cachedLiveClient: GooglePlayApiClient | null | undefined;

export function getDefaultPlayApiClient(): GooglePlayApiClient | null {
  if (cachedLiveClient !== undefined) return cachedLiveClient;
  try {
    const sa = loadServiceAccount(env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON);
    cachedLiveClient = sa ? new LiveGooglePlayApiClient(sa) : null;
  } catch {
    cachedLiveClient = null;
  }
  return cachedLiveClient;
}

export async function playBillingRoutes(app: FastifyInstance, opts: PlayBillingRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const packageName = opts.packageName ?? env.GOOGLE_PLAY_PACKAGE_NAME ?? GOOGLE_PLAY_DEFAULT_PACKAGE_NAME;
  const verifyOidc =
    opts.verifyOidc ??
    createPubSubOidcVerifier({
      audience: env.PLAY_RTDN_AUDIENCE,
      expectedEmail: env.PLAY_RTDN_SERVICE_ACCOUNT_EMAIL,
    });

  async function resolveService(): Promise<{ service: GooglePlayBillingService; store: PlayBillingStore }> {
    const store = opts.store ?? new PrismaPlayBillingStore((await import("../db.js")).prisma);
    const playClient = opts.playClient !== undefined ? opts.playClient : getDefaultPlayApiClient();
    return {
      store,
      service: new GooglePlayBillingService({ store, playClient, packageName, now: opts.now }),
    };
  }

  app.get("/billing/play/catalog", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return {
      packageName,
      manageUrl: playManageSubscriptionUrl(packageName),
      productIds: PLAY_PRODUCT_IDS,
      plans: Object.values(BILLING_PLANS).map((p) => ({
        tier: p.tier,
        label: p.label,
        paid: p.paid,
        monthlyGrantCredits: p.monthlyGrantCredits,
        maxVideoSeconds: p.maxVideoSeconds,
        videoAllowed: p.videoAllowed,
        fairUseDaily: p.fairUseDaily,
        monthlyTrialDays: p.monthlyTrialDays,
        playProductId: p.playProductId,
        playBasePlans: p.playBasePlans,
        playTrialOfferId: p.playTrialOfferId,
      })),
      topups: TOPUP_PACKS.map((t) => ({
        id: t.id,
        productId: t.productId,
        label: t.label,
        credits: t.credits,
        expiresInMonths: t.expiresInMonths,
      })),
      topupExpiryMonths: TOPUP_EXPIRY_MONTHS,
      videoCreditsPerSecond: VIDEO_CREDITS_PER_SECOND,
    };
  });

  app.get("/billing/play/entitlements", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const { store } = await resolveService();
    const now = opts.now ? opts.now() : new Date();
    const [account, topups, purchases] = await Promise.all([
      store.getOrCreateAccount(session.sub, now),
      store.getActiveTopupCredits(session.sub, now),
      store.listUserPurchases(session.sub, 15),
    ]);
    return {
      tier: account.tier,
      tierLabel: BILLING_PLANS[account.tier].label,
      balanceCredits: account.balanceCredits,
      reservedCredits: account.reservedCredits,
      monthlyGrantCredits: account.monthlyGrantCredits,
      maxVideoSeconds: account.maxVideoSeconds,
      fairUseDaily: BILLING_PLANS[account.tier].fairUseDaily,
      topupCredits: topups.totalRemaining,
      nextTopupExpiry: topups.nextExpiry ? topups.nextExpiry.toISOString() : null,
      subscription: {
        status: account.subscriptionStatus,
        productId: account.activeProductId,
        basePlanId: account.activeBasePlanId,
        expiresAt: account.subscriptionExpiresAt ? account.subscriptionExpiresAt.toISOString() : null,
        autoRenewing: account.subscriptionAutoRenew,
        manageUrl: playManageSubscriptionUrl(packageName, account.activeProductId ?? undefined),
      },
      recentPurchases: purchases.map((p) => ({
        id: p.id,
        kind: p.kind,
        productId: p.productId,
        basePlanId: p.basePlanId,
        status: p.status,
        creditsGranted: p.creditsGranted,
        remainingCredits: p.remainingCredits,
        expiryTime: p.expiryTime ? p.expiryTime.toISOString() : null,
        creditsExpireAt: p.creditsExpireAt ? p.creditsExpireAt.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  });

  app.post(
    "/billing/play/verify/subscription",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const parsed = verifySubSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid subscription verification payload." });
      }
      const { service } = await resolveService();
      try {
        const result = await service.verifyAndGrantSubscription({
          userId: session.sub,
          ...parsed.data,
        });
        return reply.code(200).send({
          ok: true,
          alreadyGranted: result.alreadyGranted,
          tier: result.account.tier,
          balanceCredits: result.account.balanceCredits,
          monthlyGrantCredits: result.account.monthlyGrantCredits,
          maxVideoSeconds: result.account.maxVideoSeconds,
          subscriptionStatus: result.account.subscriptionStatus,
          expiresAt: result.account.subscriptionExpiresAt ? result.account.subscriptionExpiresAt.toISOString() : null,
          autoRenewing: result.account.subscriptionAutoRenew,
        });
      } catch (error) {
        if (error instanceof PlayBillingError) {
          return reply.code(error.status).send({ error: error.message, code: error.code });
        }
        throw error;
      }
    },
  );

  app.post(
    "/billing/play/verify/topup",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const parsed = verifyTopupSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid top-up verification payload." });
      }
      const { service } = await resolveService();
      try {
        const result = await service.verifyAndGrantTopup({
          userId: session.sub,
          ...parsed.data,
        });
        return reply.code(200).send({
          ok: true,
          alreadyGranted: result.alreadyGranted,
          creditsGranted: result.purchase.creditsGranted,
          creditsExpireAt: result.purchase.creditsExpireAt ? result.purchase.creditsExpireAt.toISOString() : null,
          balanceCredits: result.account.balanceCredits,
        });
      } catch (error) {
        if (error instanceof PlayBillingError) {
          return reply.code(error.status).send({ error: error.message, code: error.code });
        }
        throw error;
      }
    },
  );

  app.post(
    "/billing/play/restore",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const parsed = restoreSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid restore payload." });
      }
      const { service } = await resolveService();
      const result = await service.restorePurchases({
        userId: session.sub,
        purchases: parsed.data.purchases,
      });
      return reply.code(200).send({
        ok: true,
        restoredSubscriptions: result.restoredSubscriptions,
        restoredTopups: result.restoredTopups,
        skipped: result.skipped,
        tier: result.account.tier,
        balanceCredits: result.account.balanceCredits,
        maxVideoSeconds: result.account.maxVideoSeconds,
      });
    },
  );

  /**
   * Google Cloud Pub/Sub push endpoint for Real-time Developer Notifications (RTDN).
   * Authenticated exclusively by verifying the Google-signed OIDC JWT in Authorization: Bearer <jwt>.
   */
  app.post(
    "/billing/play/rtdn",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const authHeader = typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;
      const verified = await verifyOidc(authHeader);
      if (!verified.ok) {
        request.log.warn({ reason: verified.reason }, "[play-rtdn] rejected unauthenticated push");
        return reply.code(401).send({ error: "Unauthorized Pub/Sub push", code: "rtdn_auth_failed" });
      }

      const parsed = rtdnPushSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid Pub/Sub push envelope" });
      }

      const { service } = await resolveService();
      try {
        const result = await service.handleRtdnPush({
          messageId: parsed.data.message.messageId,
          dataBase64: parsed.data.message.data,
        });
        return reply.code(200).send(result);
      } catch (error) {
        if (error instanceof PlayBillingError) {
          return reply.code(error.status).send({ error: error.message, code: error.code });
        }
        throw error;
      }
    },
  );
}
