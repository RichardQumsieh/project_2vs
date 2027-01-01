import { describe, expect, it } from "vitest";
import {
  ALL_PLAY_SUBSCRIPTION_IDS,
  ALL_PLAY_TOPUP_IDS,
  classifyUpgradeTrigger,
  MOBILE_PLANS,
  MOBILE_TOPUP_PACKS,
  PLAY_PRODUCT_IDS,
  playManageSubscriptionUrl,
  resolveSubscriptionOffer,
  TOPUP_EXPIRY_MONTHS,
} from "./billing-constants";

describe("mobile billing constants & offer resolution", () => {
  it("defines exact Google Play product IDs and plan credit rules", () => {
    expect(ALL_PLAY_SUBSCRIPTION_IDS).toEqual(["sophia_pro", "sophia_studio"]);
    expect(ALL_PLAY_TOPUP_IDS).toEqual(["topup_small", "topup_medium", "topup_large"]);
    expect(TOPUP_EXPIRY_MONTHS).toBe(12);

    const free = MOBILE_PLANS.find((p) => p.tier === "free")!;
    const pro = MOBILE_PLANS.find((p) => p.tier === "pro")!;
    const studio = MOBILE_PLANS.find((p) => p.tier === "studio")!;

    expect(free.monthlyGrantCredits).toBe(200);
    expect(free.videoAllowed).toBe(false);
    expect(free.maxVideoSeconds).toBe(0);

    expect(pro.monthlyGrantCredits).toBe(800);
    expect(pro.monthlyTrialDays).toBe(7);
    expect(pro.videoAllowed).toBe(true);
    expect(pro.maxVideoSeconds).toBe(60);

    expect(studio.monthlyGrantCredits).toBe(2200);
    expect(studio.videoAllowed).toBe(true);
    expect(studio.maxVideoSeconds).toBeGreaterThan(pro.maxVideoSeconds);

    expect(MOBILE_TOPUP_PACKS.map((p) => p.credits)).toEqual([250, 620, 1200]);
  });

  it("resolves localized JOD offers and prefers 7-day trial when eligible", () => {
    const offers = [
      {
        id: "",
        basePlanIdAndroid: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.monthly,
        offerTokenAndroid: "tok_base_monthly",
        displayPrice: "JOD 5.65",
        currency: "JOD",
        paymentMode: "pay-as-you-go",
      },
      {
        id: PLAY_PRODUCT_IDS.subscriptions.pro.offers.trial7d,
        basePlanIdAndroid: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.monthly,
        offerTokenAndroid: "tok_trial_7d",
        displayPrice: "JOD 0.00",
        currency: "JOD",
        paymentMode: "free-trial",
      },
      {
        id: "",
        basePlanIdAndroid: PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.yearly,
        offerTokenAndroid: "tok_base_yearly",
        displayPrice: "JOD 56.70",
        currency: "JOD",
        paymentMode: "pay-as-you-go",
      },
    ];

    const monthly = resolveSubscriptionOffer(
      offers,
      PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.monthly,
      PLAY_PRODUCT_IDS.subscriptions.pro.offers.trial7d,
    );
    expect(monthly?.hasFreeTrial).toBe(true);
    expect(monthly?.offerToken).toBe("tok_trial_7d");
    // Shows honest recurring localized JOD price
    expect(monthly?.displayPrice).toBe("JOD 5.65");
    expect(monthly?.currency).toBe("JOD");

    const yearly = resolveSubscriptionOffer(offers, PLAY_PRODUCT_IDS.subscriptions.pro.basePlans.yearly, null);
    expect(yearly?.hasFreeTrial).toBe(false);
    expect(yearly?.offerToken).toBe("tok_base_yearly");
    expect(yearly?.displayPrice).toBe("JOD 56.70");
  });

  it("builds Play subscription management deep link", () => {
    expect(playManageSubscriptionUrl()).toBe(
      "https://play.google.com/store/account/subscriptions?package=com.sophia.messenger",
    );
    expect(playManageSubscriptionUrl("sophia_pro")).toBe(
      "https://play.google.com/store/account/subscriptions?package=com.sophia.messenger&sku=sophia_pro",
    );
  });

  it("classifies upgrade triggers from backend errors", () => {
    expect(classifyUpgradeTrigger("video_paid_only")).toBe("video_paid_only");
    expect(classifyUpgradeTrigger("media_credits")).toBe("insufficient_credits");
    expect(classifyUpgradeTrigger("fair_use_exceeded")).toBe("fair_use_exceeded");
    expect(classifyUpgradeTrigger(null, "Video generation is available on Pro and Studio plans.")).toBe("video_paid_only");
    expect(classifyUpgradeTrigger(null, "Network timeout")).toBeNull();
  });
});
