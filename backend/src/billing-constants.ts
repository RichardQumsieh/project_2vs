/**
 * Canonical Sophia billing plans, Google Play product IDs, credit pricing,
 * top-up rules, and daily fair-use caps.
 *
 * Shared source of truth referenced by backend billing, usage ledger, legal/policy
 * documentation, and mirrored in mobile/src/billing-constants.ts.
 *
 * Prices listed here are reference USD prices configured in Google Play Console.
 * The mobile app MUST always display localized prices fetched from Google Play
 * (never hardcode USD prices in the UI).
 */

export type BillingTier = "free" | "pro" | "studio";
export type VideoResolutionKey = "480p" | "720p" | "1080p";
export type BillingInterval = "monthly" | "yearly";

export const GOOGLE_PLAY_DEFAULT_PACKAGE_NAME = "com.sophia.messenger";

/**
 * Product IDs, base plan IDs, and offer IDs configured in Google Play Console.
 */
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

export const ALL_PLAY_SUBSCRIPTION_IDS = [
  PLAY_PRODUCT_IDS.subscriptions.pro.productId,
  PLAY_PRODUCT_IDS.subscriptions.studio.productId,
] as const;

export const ALL_PLAY_TOPUP_IDS = [
  PLAY_PRODUCT_IDS.topups.small,
  PLAY_PRODUCT_IDS.topups.medium,
  PLAY_PRODUCT_IDS.topups.large,
] as const;

/**
 * Top-up credit expiration policy:
 * - Monthly subscription / Free tier grants reset each billing cycle (do not roll over).
 * - One-time top-up pack credits expire 12 months after purchase and are consumed
 *   after monthly grant credits (FIFO by earliest expiration).
 */
export const TOPUP_EXPIRY_MONTHS = 12;
export const MONTHLY_CYCLE_DAYS = 30;

export type FairUseDailyCap = {
  /** Max total generated video seconds per calendar day (UTC). 0 = video disabled. */
  maxVideoSecondsPerDay: number;
  /** Max generated images per calendar day (UTC). */
  maxImagesPerDay: number;
};

export type PlanDefinition = {
  tier: BillingTier;
  label: string;
  paid: boolean;
  monthlyGrantCredits: number;
  /** Maximum single-render video duration in seconds. 0 = video generation is paid-only. */
  maxVideoSeconds: number;
  videoAllowed: boolean;
  fairUseDaily: FairUseDailyCap;
  /** Reference USD prices configured in Google Play Console (never shown hardcoded in UI). */
  referenceUsdMonthly: number | null;
  referenceUsdYearly: number | null;
  /** Free trial length in days on the monthly base plan (if offered). */
  monthlyTrialDays: number;
  playProductId: string | null;
  playBasePlans: { monthly: string; yearly: string } | null;
  playTrialOfferId: string | null;
};

export const BILLING_PLANS: Record<BillingTier, PlanDefinition> = {
  free: {
    tier: "free",
    label: "Free",
    paid: false,
    monthlyGrantCredits: 200,
    maxVideoSeconds: 0,
    videoAllowed: false,
    fairUseDaily: {
      maxVideoSecondsPerDay: 0,
      maxImagesPerDay: 8,
    },
    referenceUsdMonthly: null,
    referenceUsdYearly: null,
    monthlyTrialDays: 0,
    playProductId: null,
    playBasePlans: null,
    playTrialOfferId: null,
  },
  pro: {
    tier: "pro",
    label: "Pro",
    paid: true,
    monthlyGrantCredits: 800,
    maxVideoSeconds: 60,
    videoAllowed: true,
    fairUseDaily: {
      maxVideoSecondsPerDay: 120,
      maxImagesPerDay: 40,
    },
    referenceUsdMonthly: 7.99,
    referenceUsdYearly: 79.99,
    monthlyTrialDays: 7,
    playProductId: PLAY_PRODUCT_IDS.subscriptions.pro.productId,
    playBasePlans: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans,
    playTrialOfferId: PLAY_PRODUCT_IDS.subscriptions.pro.offers.trial7d,
  },
  studio: {
    tier: "studio",
    label: "Studio",
    paid: true,
    monthlyGrantCredits: 2_200,
    maxVideoSeconds: 300,
    videoAllowed: true,
    fairUseDaily: {
      maxVideoSecondsPerDay: 600,
      maxImagesPerDay: 120,
    },
    referenceUsdMonthly: 19.99,
    referenceUsdYearly: 199.99,
    monthlyTrialDays: 0,
    playProductId: PLAY_PRODUCT_IDS.subscriptions.studio.productId,
    playBasePlans: PLAY_PRODUCT_IDS.subscriptions.studio.basePlans,
    playTrialOfferId: null,
  },
};

export type TopupPackDefinition = {
  id: "small" | "medium" | "large";
  productId: (typeof ALL_PLAY_TOPUP_IDS)[number];
  label: string;
  credits: number;
  /** Reference USD price configured in Google Play Console (UI uses localized Play price). */
  referenceUsd: number;
  expiresInMonths: number;
};

/**
 * One-time consumable credit top-up packs.
 * Priced slightly worse per credit than subscriptions so subscriptions remain the best value:
 * - Pro monthly:    800 cr / $7.99  = 100.1 cr/$
 * - Studio monthly: 2200 cr / $19.99 = 110.1 cr/$
 * - topup_small:    250 cr / $2.99  =  83.6 cr/$
 * - topup_medium:   620 cr / $6.99  =  88.7 cr/$
 * - topup_large:   1200 cr / $12.99 =  92.4 cr/$
 */
export const TOPUP_PACKS: readonly TopupPackDefinition[] = [
  {
    id: "small",
    productId: PLAY_PRODUCT_IDS.topups.small,
    label: "Starter Pack",
    credits: 250,
    referenceUsd: 2.99,
    expiresInMonths: TOPUP_EXPIRY_MONTHS,
  },
  {
    id: "medium",
    productId: PLAY_PRODUCT_IDS.topups.medium,
    label: "Creator Pack",
    credits: 620,
    referenceUsd: 6.99,
    expiresInMonths: TOPUP_EXPIRY_MONTHS,
  },
  {
    id: "large",
    productId: PLAY_PRODUCT_IDS.topups.large,
    label: "Studio Pack",
    credits: 1_200,
    referenceUsd: 12.99,
    expiresInMonths: TOPUP_EXPIRY_MONTHS,
  },
] as const;

/**
 * Video credit costs per second (raised from 10/15/22 to 18/28/42 so heavy
 * video users remain profitable after Google Play's 15% service fee and upstream
 * AI video generation costs).
 */
export const VIDEO_CREDITS_PER_SECOND: Record<VideoResolutionKey, number> = {
  "480p": 18,
  "720p": 28,
  "1080p": 42,
};

export function tierForPlayProductId(productId: string | null | undefined): BillingTier | null {
  if (productId === PLAY_PRODUCT_IDS.subscriptions.pro.productId) return "pro";
  if (productId === PLAY_PRODUCT_IDS.subscriptions.studio.productId) return "studio";
  return null;
}

export function topupPackForProductId(productId: string | null | undefined): TopupPackDefinition | null {
  return TOPUP_PACKS.find((p) => p.productId === productId) ?? null;
}

export function addMonthsUtc(date: Date, months: number): Date {
  const out = new Date(date.getTime());
  out.setUTCMonth(out.getUTCMonth() + months);
  return out;
}

export function playManageSubscriptionUrl(packageName = GOOGLE_PLAY_DEFAULT_PACKAGE_NAME, sku?: string): string {
  const params = new URLSearchParams({ package: packageName });
  if (sku) params.set("sku", sku);
  return `https://play.google.com/store/account/subscriptions?${params.toString()}`;
}
