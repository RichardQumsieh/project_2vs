import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "a".repeat(32);
process.env.TOTP_ENCRYPTION_KEY ??= "b".repeat(64);
process.env.FRONTEND_ORIGIN ??= "https://sophia.apps.grok.bot";

import {
  BILLING_PLANS,
  PLAY_PRODUCT_IDS,
  TOPUP_PACKS,
  VIDEO_CREDITS_PER_SECOND,
} from "../src/billing-constants.js";
import {
  createPubSubOidcVerifier,
  type GooglePlayApiClient,
  type PlayProductPurchase,
  type PlaySubscriptionPurchaseV2,
} from "../src/google-play-client.js";

const {
  GooglePlayBillingService,
  MemoryPlayBillingStore,
  RTDN_ONE_TIME_TYPE,
  RTDN_SUBSCRIPTION_TYPE,
} = await import("../src/google-play-billing.js");
const { playBillingRoutes } = await import("../src/routes/play-billing.js");
const { estimateVideoCost, MemoryUsageLedgerStore } = await import("../src/usage-ledger.js");

function makeFakePlayClient(overrides: Partial<GooglePlayApiClient> = {}): {
  client: GooglePlayApiClient;
  acknowledgedSubs: string[];
  acknowledgedProducts: string[];
  consumedProducts: string[];
} {
  const acknowledgedSubs: string[] = [];
  const acknowledgedProducts: string[] = [];
  const consumedProducts: string[] = [];

  const client: GooglePlayApiClient = {
    async getSubscriptionV2(): Promise<PlaySubscriptionPurchaseV2> {
      return {
        subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
        latestOrderId: "GPA.1000-0001",
        acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
        lineItems: [
          {
            productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
            expiryTime: "2027-02-01T00:00:00.000Z",
            autoRenewingPlan: { autoRenewEnabled: true },
            offerDetails: {
              basePlanId: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.monthly,
              offerId: PLAY_PRODUCT_IDS.subscriptions.pro.offers.trial7d,
            },
          },
        ],
      };
    },
    async acknowledgeSubscription(_pkg, _subId, token) {
      acknowledgedSubs.push(token);
    },
    async getProductPurchase(): Promise<PlayProductPurchase> {
      return {
        purchaseState: 0,
        acknowledgementState: 0,
        consumptionState: 0,
        orderId: "GPA.TOPUP-0001",
      };
    },
    async acknowledgeProduct(_pkg, _prodId, token) {
      acknowledgedProducts.push(token);
    },
    async consumeProduct(_pkg, _prodId, token) {
      consumedProducts.push(token);
    },
    ...overrides,
  };

  return { client, acknowledgedSubs, acknowledgedProducts, consumedProducts };
}

function encodeRtdn(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

test("subscription verification grants Pro entitlement & credits idempotently and rejects token theft", async () => {
  const store = new MemoryPlayBillingStore();
  const fake = makeFakePlayClient();
  const now = new Date("2027-01-01T12:00:00.000Z");
  const service = new GooglePlayBillingService({
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    now: () => now,
  });

  // First verify -> grants Pro (800 credits, 60s video) and acknowledges on Play
  const first = await service.verifyAndGrantSubscription({
    userId: "user_a",
    productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
    purchaseToken: "tok_sub_pro_1",
  });
  assert.equal(first.alreadyGranted, false);
  assert.equal(first.account.tier, "pro");
  assert.equal(first.account.balanceCredits, 800);
  assert.equal(first.account.maxVideoSeconds, 60);
  assert.equal(fake.acknowledgedSubs.length, 1);

  // Spend 100 credits, then replay the SAME purchaseToken -> idempotent, NO double-grant!
  store.spendCredits("user_a", 100, now);
  const second = await service.verifyAndGrantSubscription({
    userId: "user_a",
    productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
    purchaseToken: "tok_sub_pro_1",
  });
  assert.equal(second.alreadyGranted, true);
  assert.equal(second.account.balanceCredits, 700);
  assert.equal(fake.acknowledgedSubs.length, 1);

  // Another user tries to claim the same purchaseToken -> 409 rejected
  await assert.rejects(
    () =>
      service.verifyAndGrantSubscription({
        userId: "user_attacker",
        productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
        purchaseToken: "tok_sub_pro_1",
      }),
    (err: unknown) => (err as { status?: number; code?: string }).status === 409,
  );
});

test("top-up verification is idempotent, sets 12-month expiry, and refund claws back unused credits only", async () => {
  const store = new MemoryPlayBillingStore();
  const fake = makeFakePlayClient();
  const now = new Date("2027-01-01T12:00:00.000Z");
  const service = new GooglePlayBillingService({
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    now: () => now,
  });

  // Start as Free (200 credits) + buy topup_medium (620 credits) -> 820 credits
  const grant1 = await service.verifyAndGrantTopup({
    userId: "user_top",
    productId: PLAY_PRODUCT_IDS.topups.medium,
    purchaseToken: "tok_topup_med_1",
  });
  assert.equal(grant1.alreadyGranted, false);
  assert.equal(grant1.account.balanceCredits, 820);
  assert.equal(fake.acknowledgedProducts.length, 1);
  assert.equal(fake.consumedProducts.length, 1);
  assert.equal(grant1.purchase.creditsExpireAt?.getUTCFullYear(), 2028);

  // Replay same purchaseToken -> idempotent
  const grant2 = await service.verifyAndGrantTopup({
    userId: "user_top",
    productId: PLAY_PRODUCT_IDS.topups.medium,
    purchaseToken: "tok_topup_med_1",
  });
  assert.equal(grant2.alreadyGranted, true);
  assert.equal(grant2.account.balanceCredits, 820);

  // Spend 300 credits (consumes 200 monthly + 100 from top-up -> 520 top-up credits remain)
  store.spendCredits("user_top", 300, now);
  assert.equal((await store.getOrCreateAccount("user_top", now)).balanceCredits, 520);

  // Voided purchase RTDN arrives -> claws back only the 520 unused top-up credits, never negative
  const rtdn = await service.handleRtdnPush({
    messageId: "msg_void_topup_1",
    dataBase64: encodeRtdn({
      packageName: "com.sophia.messenger",
      voidedPurchaseNotification: {
        purchaseToken: "tok_topup_med_1",
        productType: 2,
      },
    }),
  });
  assert.equal(rtdn.action, "voided_topup_clawback");
  assert.equal(rtdn.clawedBack, 520);
  assert.equal((await store.getOrCreateAccount("user_top", now)).balanceCredits, 0);
});

test("RTDN handles renewal grant, plan upgrade to Studio, grace period, on-hold, and revocation clawback", async () => {
  const store = new MemoryPlayBillingStore();
  let currentSub: PlaySubscriptionPurchaseV2 = {
    subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
    latestOrderId: "GPA.CYCLE-1",
    acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    lineItems: [
      {
        productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
        expiryTime: "2027-02-01T00:00:00.000Z",
        autoRenewingPlan: { autoRenewEnabled: true },
        offerDetails: { basePlanId: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.monthly },
      },
    ],
  };

  const fake = makeFakePlayClient({
    getSubscriptionV2: async () => currentSub,
  });
  let clock = new Date("2027-01-01T12:00:00.000Z");
  const service = new GooglePlayBillingService({
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    now: () => clock,
  });

  // Initial Pro purchase + top-up starter pack (250 cr) -> 800 + 250 = 1050 cr
  await service.verifyAndGrantSubscription({
    userId: "user_sub",
    productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
    purchaseToken: "tok_sub_lifecycle",
  });
  await service.verifyAndGrantTopup({
    userId: "user_sub",
    productId: PLAY_PRODUCT_IDS.topups.small,
    purchaseToken: "tok_topup_keep",
  });
  assert.equal((await store.getOrCreateAccount("user_sub", clock)).balanceCredits, 1050);

  // Spend 600 monthly credits -> 200 monthly + 250 topup = 450 balance
  store.spendCredits("user_sub", 600, clock);

  // Cycle 2 renewal arrives with plan upgrade to Studio (2,200 cr/mo)
  clock = new Date("2027-02-01T12:00:00.000Z");
  currentSub = {
    subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
    latestOrderId: "GPA.CYCLE-2",
    acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    lineItems: [
      {
        productId: PLAY_PRODUCT_IDS.subscriptions.studio.productId,
        expiryTime: "2027-03-01T00:00:00.000Z",
        autoRenewingPlan: { autoRenewEnabled: true },
        offerDetails: { basePlanId: PLAY_PRODUCT_IDS.subscriptions.studio.basePlans.monthly },
      },
    ],
  };

  const renewed = await service.handleRtdnPush({
    messageId: "msg_renew_2",
    dataBase64: encodeRtdn({
      packageName: "com.sophia.messenger",
      subscriptionNotification: {
        notificationType: RTDN_SUBSCRIPTION_TYPE.RENEWED,
        purchaseToken: "tok_sub_lifecycle",
        subscriptionId: PLAY_PRODUCT_IDS.subscriptions.studio.productId,
      },
    }),
  });
  assert.equal(renewed.action, "subscription_renewed_granted");
  const afterRenew = await store.getOrCreateAccount("user_sub", clock);
  assert.equal(afterRenew.tier, "studio");
  assert.equal(afterRenew.maxVideoSeconds, 300);
  // Monthly resets to 2,200 + preserves 250 top-up = 2,450
  assert.equal(afterRenew.balanceCredits, 2450);

  // Duplicate Pub/Sub messageId is ignored
  const dup = await service.handleRtdnPush({
    messageId: "msg_renew_2",
    dataBase64: encodeRtdn({
      packageName: "com.sophia.messenger",
      subscriptionNotification: {
        notificationType: RTDN_SUBSCRIPTION_TYPE.RENEWED,
        purchaseToken: "tok_sub_lifecycle",
      },
    }),
  });
  assert.equal(dup.duplicate, true);

  // Account enters ON_HOLD -> downgraded to Free temporarily, top-ups untouched
  currentSub = { ...currentSub, subscriptionState: "SUBSCRIPTION_STATE_ON_HOLD" };
  await service.handleRtdnPush({
    messageId: "msg_on_hold",
    dataBase64: encodeRtdn({
      packageName: "com.sophia.messenger",
      subscriptionNotification: {
        notificationType: RTDN_SUBSCRIPTION_TYPE.ON_HOLD,
        purchaseToken: "tok_sub_lifecycle",
      },
    }),
  });
  assert.equal((await store.getOrCreateAccount("user_sub", clock)).tier, "free");

  // Revocation (refund) -> claws back unused 2,200 Studio monthly credits, PRESERVES 250 top-up!
  currentSub = { ...currentSub, subscriptionState: "SUBSCRIPTION_STATE_EXPIRED" };
  const revoked = await service.handleRtdnPush({
    messageId: "msg_revoked",
    dataBase64: encodeRtdn({
      packageName: "com.sophia.messenger",
      subscriptionNotification: {
        notificationType: RTDN_SUBSCRIPTION_TYPE.REVOKED,
        purchaseToken: "tok_sub_lifecycle",
      },
    }),
  });
  assert.equal(revoked.action, "subscription_revoked_clawback");
  assert.equal(revoked.clawedBack, 2200);
  const afterRevoke = await store.getOrCreateAccount("user_sub", clock);
  assert.equal(afterRevoke.tier, "free");
  assert.equal(afterRevoke.maxVideoSeconds, 0);
  assert.equal(afterRevoke.balanceCredits, 250);
});

test("monthly grant sweep renews Free & active Yearly subscribers and expires 12-month top-ups", async () => {
  const store = new MemoryPlayBillingStore();
  const fake = makeFakePlayClient({
    getSubscriptionV2: async () => ({
      subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
      latestOrderId: "GPA.YEARLY-1",
      acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
      lineItems: [
        {
          productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
          expiryTime: "2028-01-01T00:00:00.000Z",
          autoRenewingPlan: { autoRenewEnabled: true },
          offerDetails: { basePlanId: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.yearly },
        },
      ],
    }),
  });

  let clock = new Date("2027-01-01T00:00:00.000Z");
  const service = new GooglePlayBillingService({
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    now: () => clock,
  });

  // Free user spends 150 of 200 credits + buys a 250-cr top-up
  await store.getOrCreateAccount("user_free", clock);
  store.spendCredits("user_free", 150, clock);
  await service.verifyAndGrantTopup({
    userId: "user_free",
    productId: PLAY_PRODUCT_IDS.topups.small,
    purchaseToken: "tok_free_topup",
  });

  // Yearly Pro user spends 700 of 800 credits
  await service.verifyAndGrantSubscription({
    userId: "user_yearly",
    productId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
    purchaseToken: "tok_yearly_pro",
  });
  store.spendCredits("user_yearly", 700, clock);

  // Advance 31 days -> sweep grants Free 200 (+250 topup = 450) and Yearly Pro 800
  clock = new Date("2027-02-01T00:00:00.000Z");
  const sweep1 = await service.runMonthlyGrantSweep();
  assert.equal(sweep1.freeRenewals, 1);
  assert.equal(sweep1.yearlyRenewals, 1);
  assert.equal(sweep1.expiredTopups, 0);
  assert.equal((await store.getOrCreateAccount("user_free", clock)).balanceCredits, 450);
  assert.equal((await store.getOrCreateAccount("user_yearly", clock)).balanceCredits, 800);

  // Advance past 12 months -> Free user's top-up expires
  clock = new Date("2028-01-05T00:00:00.000Z");
  const sweep2 = await service.runMonthlyGrantSweep();
  assert.equal(sweep2.expiredTopups, 1);
  assert.equal(sweep2.expiredCredits, 250);
  assert.equal((await store.getOrCreateAccount("user_free", clock)).balanceCredits, 200);
});

test("RTDN HTTP endpoint rejects missing/invalid OIDC JWT with 401 and accepts valid verifier", async () => {
  const store = new MemoryPlayBillingStore();
  const fake = makeFakePlayClient();
  const app = Fastify();

  await app.register(playBillingRoutes, {
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    verifyOidc: createPubSubOidcVerifier({ audience: "https://api.sophia-build.com/billing/play/rtdn" }),
  });

  // Missing Authorization header -> 401
  const resNoAuth = await app.inject({
    method: "POST",
    url: "/billing/play/rtdn",
    payload: {
      message: {
        messageId: "m1",
        data: encodeRtdn({ testNotification: { version: "1.0" } }),
      },
    },
  });
  assert.equal(resNoAuth.statusCode, 401);

  // Garbage JWT -> 401
  const resBadJwt = await app.inject({
    method: "POST",
    url: "/billing/play/rtdn",
    headers: { authorization: "Bearer not-a-valid-jwt" },
    payload: {
      message: {
        messageId: "m2",
        data: encodeRtdn({ testNotification: { version: "1.0" } }),
      },
    },
  });
  assert.equal(resBadJwt.statusCode, 401);

  // Valid OIDC verifier -> 200
  const app2 = Fastify();
  await app2.register(playBillingRoutes, {
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    verifyOidc: async (h) => (h === "Bearer valid-test-token" ? { ok: true, email: "pubsub@test" } : { ok: false, reason: "bad" }),
  });
  const resOk = await app2.inject({
    method: "POST",
    url: "/billing/play/rtdn",
    headers: { authorization: "Bearer valid-test-token" },
    payload: {
      message: {
        messageId: "m3",
        data: encodeRtdn({ packageName: "com.sophia.messenger", testNotification: { version: "1.0" } }),
      },
    },
  });
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.json().action, "test_notification");
});

test("video gating blocks Free tier, enforces raised video costs & daily fair-use caps, and top-ups cost more per credit than subs", async () => {
  // Verify top-ups are priced worse per credit than subscriptions
  const proPerDollar = BILLING_PLANS.pro.monthlyGrantCredits / BILLING_PLANS.pro.referenceUsdMonthly!;
  const studioPerDollar = BILLING_PLANS.studio.monthlyGrantCredits / BILLING_PLANS.studio.referenceUsdMonthly!;
  assert.ok(studioPerDollar > proPerDollar);
  for (const pack of TOPUP_PACKS) {
    assert.ok(pack.credits / pack.referenceUsd < proPerDollar, `${pack.productId} should be fewer credits/$ than Pro`);
  }

  // Verify raised video costs
  assert.equal(VIDEO_CREDITS_PER_SECOND["480p"], 18);
  assert.equal(VIDEO_CREDITS_PER_SECOND["720p"], 28);
  assert.equal(VIDEO_CREDITS_PER_SECOND["1080p"], 42);
  assert.equal(estimateVideoCost({ durationSeconds: 10, resolution: "720p" }).estimatedCredits, 280);

  const ledger = new MemoryUsageLedgerStore();
  const now = new Date("2027-01-01T10:00:00.000Z");

  // Free user cannot generate even a 4s video
  ledger.seedAccount("free_u", { tier: "free" });
  const freeVid = await ledger.reserve({
    userId: "free_u",
    kind: "video",
    referenceId: "v_free",
    estimatedCredits: 72,
    requestedVideoSeconds: 4,
    now,
  });
  assert.equal(freeVid.ok, false);
  if (!freeVid.ok) assert.equal(freeVid.code, "video_paid_only");

  // Pro user capped at 60s single render and 120s/day fair-use
  ledger.seedAccount("pro_u", { tier: "pro", balanceCredits: 5000 });
  const overSingle = await ledger.reserve({
    userId: "pro_u",
    kind: "video",
    referenceId: "v_over",
    estimatedCredits: 1800,
    requestedVideoSeconds: 90,
    now,
  });
  assert.equal(overSingle.ok, false);
  if (!overSingle.ok) assert.equal(overSingle.code, "duration_exceeds_tier");

  // Two 60s videos succeed (120s total), third hits daily fair-use cap
  const ok1 = await ledger.reserve({ userId: "pro_u", kind: "video", referenceId: "v1", estimatedCredits: 1080, requestedVideoSeconds: 60, now });
  const ok2 = await ledger.reserve({ userId: "pro_u", kind: "video", referenceId: "v2", estimatedCredits: 1080, requestedVideoSeconds: 60, now });
  const overDay = await ledger.reserve({ userId: "pro_u", kind: "video", referenceId: "v3", estimatedCredits: 180, requestedVideoSeconds: 10, now });
  assert.equal(ok1.ok, true);
  assert.equal(ok2.ok, true);
  assert.equal(overDay.ok, false);
  if (!overDay.ok) assert.equal(overDay.code, "fair_use_exceeded");
});

test("one-time product CANCELED RTDN claws back unused top-up credits", async () => {
  const store = new MemoryPlayBillingStore();
  const fake = makeFakePlayClient();
  const now = new Date("2027-01-01T12:00:00.000Z");
  const service = new GooglePlayBillingService({
    store,
    playClient: fake.client,
    packageName: "com.sophia.messenger",
    now: () => now,
  });

  await service.verifyAndGrantTopup({
    userId: "u_cancel",
    productId: PLAY_PRODUCT_IDS.topups.large,
    purchaseToken: "tok_topup_lg",
  });
  const res = await service.handleRtdnPush({
    messageId: "msg_otp_cancel",
    dataBase64: encodeRtdn({
      packageName: "com.sophia.messenger",
      oneTimeProductNotification: {
        notificationType: RTDN_ONE_TIME_TYPE.CANCELED,
        purchaseToken: "tok_topup_lg",
        sku: PLAY_PRODUCT_IDS.topups.large,
      },
    }),
  });
  assert.equal(res.action, "topup_revoked_clawback");
  assert.equal(res.clawedBack, 1200);
});
