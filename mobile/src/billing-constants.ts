/**
 * Canonical Google Play Billing product IDs, plan metadata, top-up packs,
 * and pure offer-resolution helpers for Sophia mobile.
 *
 * Mirrors backend/src/billing-constants.ts.
 * IMPORTANT: Never hardcode monetary prices in UI components — always display
 * the localized `displayPrice` returned by Google Play Billing (including JOD).
 */

export type BillingTier = "free" | "pro" | "studio";
export type BillingInterval = "monthly" | "yearly";

export const GOOGLE_PLAY_PACKAGE_NAME = "com.sophia.messenger";

export const PLAY_PRODUCT_IDS = {
  subscriptions: {
    pro: {
      productId: "sophia_pro",
      basePlans: {
        monthly: "pro-monthly",
        yearly: "pro-yearly",
      },
      offers: {
        trial7d: "pro-trial-7d",
      },
    },
    studio: {
      productId: "sophia_studio",
      basePlans: {
        monthly: "studio-monthly",
        yearly: "studio-yearly",
      },
      offers: {},
    },
  },
  topups: {
    small: "topup_small",
    medium: "topup_medium",
    large: "topup_large",
  },
} as const;

export const ALL_PLAY_SUBSCRIPTION_IDS: readonly string[] = [
  PLAY_PRODUCT_IDS.subscriptions.pro.productId,
  PLAY_PRODUCT_IDS.subscriptions.studio.productId,
];

export const ALL_PLAY_TOPUP_IDS: readonly string[] = [
  PLAY_PRODUCT_IDS.topups.small,
  PLAY_PRODUCT_IDS.topups.medium,
  PLAY_PRODUCT_IDS.topups.large,
];

export const TOPUP_EXPIRY_MONTHS = 12;

export type MobilePlanMeta = {
  tier: BillingTier;
  monthlyGrantCredits: number;
  maxVideoSeconds: number;
  videoAllowed: boolean;
  dailyVideoSeconds: number;
  dailyImages: number;
  playProductId: string | null;
  basePlans: { monthly: string; yearly: string } | null;
  trialOfferId: string | null;
  monthlyTrialDays: number;
};

export const MOBILE_PLANS: readonly MobilePlanMeta[] = [
  {
    tier: "free",
    monthlyGrantCredits: 200,
    maxVideoSeconds: 0,
    videoAllowed: false,
    dailyVideoSeconds: 0,
    dailyImages: 8,
    playProductId: null,
    basePlans: null,
    trialOfferId: null,
    monthlyTrialDays: 0,
  },
  {
    tier: "pro",
    monthlyGrantCredits: 800,
    maxVideoSeconds: 60,
    videoAllowed: true,
    dailyVideoSeconds: 120,
    dailyImages: 40,
    playProductId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
    basePlans: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans,
    trialOfferId: PLAY_PRODUCT_IDS.subscriptions.pro.offers.trial7d,
    monthlyTrialDays: 7,
  },
  {
    tier: "studio",
    monthlyGrantCredits: 2_200,
    maxVideoSeconds: 300,
    videoAllowed: true,
    dailyVideoSeconds: 600,
    dailyImages: 120,
    playProductId: PLAY_PRODUCT_IDS.subscriptions.studio.productId,
    basePlans: PLAY_PRODUCT_IDS.subscriptions.studio.basePlans,
    trialOfferId: null,
    monthlyTrialDays: 0,
  },
];

export type MobileTopupPack = {
  id: "small" | "medium" | "large";
  productId: string;
  credits: number;
  expiresInMonths: number;
};

export const MOBILE_TOPUP_PACKS: readonly MobileTopupPack[] = [
  { id: "small", productId: PLAY_PRODUCT_IDS.topups.small, credits: 250, expiresInMonths: TOPUP_EXPIRY_MONTHS },
  { id: "medium", productId: PLAY_PRODUCT_IDS.topups.medium, credits: 620, expiresInMonths: TOPUP_EXPIRY_MONTHS },
  { id: "large", productId: PLAY_PRODUCT_IDS.topups.large, credits: 1_200, expiresInMonths: TOPUP_EXPIRY_MONTHS },
];

export function playManageSubscriptionUrl(sku?: string | null): string {
  const params = new URLSearchParams({ package: GOOGLE_PLAY_PACKAGE_NAME });
  if (sku) params.set("sku", sku);
  return `https://play.google.com/store/account/subscriptions?${params.toString()}`;
}

export type PlayOfferLike = {
  id?: string | null;
  basePlanIdAndroid?: string | null;
  offerTokenAndroid?: string | null;
  displayPrice: string;
  currency?: string | null;
  paymentMode?: string | null;
};

export type ResolvedPlayOffer = {
  basePlanId: string;
  offerId: string | null;
  offerToken: string | null;
  displayPrice: string;
  currency: string | null;
  hasFreeTrial: boolean;
};

/**
 * Selects the best Google Play offer for a given basePlanId.
 * Prefers the configured free-trial offer (e.g. `pro-trial-7d`) when Google Play
 * returns it as eligible for this user; otherwise falls back to the base plan offer.
 */
export function resolveSubscriptionOffer(
  offers: readonly PlayOfferLike[] | null | undefined,
  basePlanId: string,
  preferredOfferId?: string | null,
): ResolvedPlayOffer | null {
  if (!offers || offers.length === 0) return null;
  const matching = offers.filter((o) => o.basePlanIdAndroid === basePlanId);
  if (matching.length === 0) return null;

  const trialOffer =
    (preferredOfferId ? matching.find((o) => o.id === preferredOfferId) : undefined) ??
    matching.find((o) => o.paymentMode === "free-trial");
  const baseOffer = matching.find((o) => !o.id || o.id === basePlanId) ?? matching[0];
  const chosen = trialOffer ?? baseOffer;

  // For free-trial offers, displayPrice on the recurring phase (baseOffer) tells the user
  // what they will pay after the trial, so show the recurring localized price honestly.
  const recurringPrice = baseOffer?.displayPrice || chosen.displayPrice;

  return {
    basePlanId,
    offerId: chosen.id || null,
    offerToken: chosen.offerTokenAndroid ?? null,
    displayPrice: recurringPrice,
    currency: baseOffer?.currency ?? chosen.currency ?? null,
    hasFreeTrial: Boolean(trialOffer),
  };
}

/**
 * Detects whether a backend error code or message indicates a paid-only feature
 * or exhausted credits that should open an upgrade prompt.
 */
export function classifyUpgradeTrigger(
  code?: string | null,
  message?: string | null,
): "video_paid_only" | "insufficient_credits" | "fair_use_exceeded" | null {
  if (code === "video_paid_only") return "video_paid_only";
  if (code === "insufficient_credits" || code === "media_credits") return "insufficient_credits";
  if (code === "fair_use_exceeded" || code === "duration_exceeds_tier") return "fair_use_exceeded";
  const lower = (message ?? "").toLowerCase();
  if (lower.includes("pro and studio") && lower.includes("video")) return "video_paid_only";
  if (lower.includes("needs ") && lower.includes("credits")) return "insufficient_credits";
  if (lower.includes("daily") && lower.includes("limit")) return "fair_use_exceeded";
  return null;
}
