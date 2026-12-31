/**
 * Google Play Billing client wrapper around `expo-iap`.
 *
 * - Fetches localized prices directly from Google Play (including JOD, USD, etc.).
 * - Never hardcodes prices.
 * - Verifies every purchase with the Sophia backend BEFORE calling `finishTransaction`.
 * - Degrades gracefully on non-Android platforms or sideloaded builds without Play Billing.
 */

import { Linking, Platform } from "react-native";
import * as ExpoIap from "expo-iap";
import { api } from "./api";
import {
  ALL_PLAY_SUBSCRIPTION_IDS,
  ALL_PLAY_TOPUP_IDS,
  MOBILE_PLANS,
  playManageSubscriptionUrl,
  resolveSubscriptionOffer,
  type BillingInterval,
  type BillingTier,
  type ResolvedPlayOffer,
} from "./billing-constants";

export type PlayCatalogState = {
  connected: boolean;
  /** Map of `${tier}:${interval}` -> localized Play offer */
  subscriptionOffers: Record<string, ResolvedPlayOffer>;
  /** Map of top-up productId -> localized displayPrice */
  topupPrices: Record<string, { displayPrice: string; currency: string | null }>;
  error: string | null;
};

export function isPlayBillingSupported(): boolean {
  return Platform.OS === "android";
}

export async function openPlayManageSubscriptions(sku?: string | null): Promise<void> {
  await Linking.openURL(playManageSubscriptionUrl(sku));
}

export async function loadPlayCatalog(): Promise<PlayCatalogState> {
  if (!isPlayBillingSupported()) {
    return { connected: false, subscriptionOffers: {}, topupPrices: {}, error: null };
  }

  try {
    const connected = await ExpoIap.initConnection();
    if (!connected) {
      return { connected: false, subscriptionOffers: {}, topupPrices: {}, error: "Could not connect to Google Play." };
    }

    const [subsRaw, inAppsRaw] = await Promise.all([
      ExpoIap.fetchProducts({ skus: [...ALL_PLAY_SUBSCRIPTION_IDS], type: "subs" }).catch(() => []),
      ExpoIap.fetchProducts({ skus: [...ALL_PLAY_TOPUP_IDS], type: "in-app" }).catch(() => []),
    ]);

    const subscriptionOffers: Record<string, ResolvedPlayOffer> = {};
    const subs = Array.isArray(subsRaw) ? subsRaw : [];
    for (const plan of MOBILE_PLANS) {
      if (!plan.playProductId || !plan.basePlans) continue;
      const product = subs.find((p) => p.id === plan.playProductId);
      if (!product || !("subscriptionOffers" in product)) continue;
      const offers = (product as { subscriptionOffers?: readonly Record<string, unknown>[] }).subscriptionOffers;
      const monthly = resolveSubscriptionOffer(offers as never, plan.basePlans.monthly, plan.trialOfferId);
      const yearly = resolveSubscriptionOffer(offers as never, plan.basePlans.yearly, null);
      if (monthly) subscriptionOffers[`${plan.tier}:monthly`] = monthly;
      if (yearly) subscriptionOffers[`${plan.tier}:yearly`] = yearly;
    }

    const topupPrices: Record<string, { displayPrice: string; currency: string | null }> = {};
    const inApps = Array.isArray(inAppsRaw) ? inAppsRaw : [];
    for (const prod of inApps) {
      if (prod.id && prod.displayPrice) {
        topupPrices[prod.id] = {
          displayPrice: prod.displayPrice,
          currency: prod.currency ?? null,
        };
      }
    }

    return { connected: true, subscriptionOffers, topupPrices, error: null };
  } catch (err) {
    return {
      connected: false,
      subscriptionOffers: {},
      topupPrices: {},
      error: err instanceof Error ? err.message : "Google Play unavailable",
    };
  }
}

export async function purchasePlaySubscription(input: {
  cookie: string;
  tier: Exclude<BillingTier, "free">;
  interval: BillingInterval;
  offer: ResolvedPlayOffer | null;
}): Promise<{ ok: true; tier: BillingTier; balanceCredits: number } | { ok: false; canceled?: boolean; error: string }> {
  if (!isPlayBillingSupported()) {
    return { ok: false, error: "Google Play Billing is only available on Android." };
  }
  const plan = MOBILE_PLANS.find((p) => p.tier === input.tier);
  if (!plan?.playProductId || !plan.basePlans) {
    return { ok: false, error: "Invalid subscription plan." };
  }
  const sku = plan.playProductId;
  const basePlanId = plan.basePlans[input.interval];

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { ok: true; tier: BillingTier; balanceCredits: number } | { ok: false; canceled?: boolean; error: string }) => {
      if (settled) return;
      settled = true;
      subUpdate.remove();
      subErr.remove();
      resolve(res);
    };

    const subUpdate = ExpoIap.purchaseUpdatedListener(async (purchase) => {
      if (purchase.productId !== sku) return;
      const token = purchase.purchaseToken;
      if (!token) {
        finish({ ok: false, error: "Missing purchase token from Google Play." });
        return;
      }
      try {
        const verified = await api.verifyPlaySubscription(
          { productId: sku, purchaseToken: token, basePlanId },
          input.cookie,
        );
        await ExpoIap.finishTransaction({ purchase, isConsumable: false }).catch(() => undefined);
        finish({ ok: true, tier: verified.tier, balanceCredits: verified.balanceCredits });
      } catch (err) {
        finish({ ok: false, error: err instanceof Error ? err.message : "Could not verify subscription." });
      }
    });

    const subErr = ExpoIap.purchaseErrorListener((err) => {
      const canceled = String(err.code ?? "").toLowerCase().includes("cancel");
      finish({ ok: false, canceled, error: err.message || "Purchase failed." });
    });

    const subscriptionOffers = input.offer?.offerToken
      ? [{ sku, offerToken: input.offer.offerToken }]
      : undefined;

    void ExpoIap.requestPurchase({
      type: "subs",
      request: {
        google: {
          skus: [sku],
          ...(subscriptionOffers ? { subscriptionOffers } : {}),
        },
      },
    }).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Could not launch Google Play checkout.";
      const canceled = msg.toLowerCase().includes("cancel");
      finish({ ok: false, canceled, error: msg });
    });
  });
}

export async function purchasePlayTopup(input: {
  cookie: string;
  productId: string;
}): Promise<{ ok: true; creditsGranted: number; balanceCredits: number } | { ok: false; canceled?: boolean; error: string }> {
  if (!isPlayBillingSupported()) {
    return { ok: false, error: "Google Play Billing is only available on Android." };
  }
  const sku = input.productId;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { ok: true; creditsGranted: number; balanceCredits: number } | { ok: false; canceled?: boolean; error: string }) => {
      if (settled) return;
      settled = true;
      subUpdate.remove();
      subErr.remove();
      resolve(res);
    };

    const subUpdate = ExpoIap.purchaseUpdatedListener(async (purchase) => {
      if (purchase.productId !== sku) return;
      const token = purchase.purchaseToken;
      if (!token) {
        finish({ ok: false, error: "Missing purchase token from Google Play." });
        return;
      }
      try {
        const verified = await api.verifyPlayTopup({ productId: sku, purchaseToken: token }, input.cookie);
        await ExpoIap.finishTransaction({ purchase, isConsumable: true }).catch(() => undefined);
        finish({ ok: true, creditsGranted: verified.creditsGranted, balanceCredits: verified.balanceCredits });
      } catch (err) {
        finish({ ok: false, error: err instanceof Error ? err.message : "Could not verify top-up." });
      }
    });

    const subErr = ExpoIap.purchaseErrorListener((err) => {
      const canceled = String(err.code ?? "").toLowerCase().includes("cancel");
      finish({ ok: false, canceled, error: err.message || "Purchase failed." });
    });

    void ExpoIap.requestPurchase({
      type: "in-app",
      request: {
        google: { skus: [sku] },
      },
    }).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Could not launch Google Play checkout.";
      const canceled = msg.toLowerCase().includes("cancel");
      finish({ ok: false, canceled, error: msg });
    });
  });
}

export async function restorePlayPurchases(cookie: string): Promise<{
  ok: true;
  restoredSubscriptions: number;
  restoredTopups: number;
  tier: BillingTier;
  balanceCredits: number;
} | { ok: false; error: string }> {
  if (!isPlayBillingSupported()) {
    return { ok: false, error: "Google Play Billing is only available on Android." };
  }
  try {
    await ExpoIap.initConnection();
    const available = await ExpoIap.getAvailablePurchases();
    const payload = (Array.isArray(available) ? available : [])
      .filter((p) => Boolean(p.purchaseToken && p.productId))
      .map((p) => ({
        productId: p.productId,
        purchaseToken: p.purchaseToken!,
        kind: (ALL_PLAY_SUBSCRIPTION_IDS.includes(p.productId) ? "subscription" : "topup") as "subscription" | "topup",
        ...(p.currentPlanId ? { basePlanId: p.currentPlanId } : {}),
      }));

    if (payload.length === 0) {
      const ent = await api.playBillingEntitlements(cookie);
      return {
        ok: true,
        restoredSubscriptions: 0,
        restoredTopups: 0,
        tier: ent.tier,
        balanceCredits: ent.balanceCredits,
      };
    }

    const restored = await api.restorePlayPurchases({ purchases: payload }, cookie);
    return {
      ok: true,
      restoredSubscriptions: restored.restoredSubscriptions,
      restoredTopups: restored.restoredTopups,
      tier: restored.tier,
      balanceCredits: restored.balanceCredits,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not restore purchases." };
  }
}
