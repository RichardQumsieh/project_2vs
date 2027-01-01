import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { api, type PlayEntitlementsSnapshot } from "./api";
import {
  MOBILE_PLANS,
  type BillingInterval,
  type BillingTier,
  type MobilePlanMeta,
} from "./billing-constants";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { dirIcon, t } from "./i18n";
import { useReduceMotion } from "./motion";
import {
  loadPlayCatalog,
  openPlayManageSubscriptions,
  purchasePlaySubscription,
  restorePlayPurchases,
  type PlayCatalogState,
} from "./play-billing";
import { useColors, type Palette } from "./theme";
import { TopupSheetModal } from "./topup-sheet";

function formatVideoLimit(seconds: number): string {
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`;
  return `${seconds}s`;
}

function tierDisplayName(tier: BillingTier): string {
  if (tier === "studio") return t("usageMeter.tierStudio");
  if (tier === "pro") return t("usageMeter.tierPro");
  return t("usageMeter.tierFree");
}

export function BillingPaywallScreen({
  cookie,
  initialOpenTopup = false,
}: {
  cookie: string;
  initialOpenTopup?: boolean;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const reduceMotion = useReduceMotion();
  const styles = useMemo(() => makeStyles(colors, glass.tint, glass.border), [colors, glass.tint, glass.border]);

  const [interval, setInterval] = useState<BillingInterval>("monthly");
  const [entitlements, setEntitlements] = useState<PlayEntitlementsSnapshot | null>(null);
  const [catalog, setCatalog] = useState<PlayCatalogState>({
    connected: false,
    subscriptionOffers: {},
    topupPrices: {},
    error: null,
  });
  const [loading, setLoading] = useState(true);
  const [busyTier, setBusyTier] = useState<BillingTier | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [topupOpen, setTopupOpen] = useState(initialOpenTopup);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const togglePos = useSharedValue(0);

  useEffect(() => {
    const target = interval === "yearly" ? 1 : 0;
    togglePos.value = reduceMotion
      ? target
      : withTiming(target, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [interval, reduceMotion, togglePos]);

  const pillHighlightStyle = useAnimatedStyle(() => ({
    opacity: 0.96 + togglePos.value * 0.04,
  }));

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [ent, cat] = await Promise.all([
        api.playBillingEntitlements(cookie).catch(() => null),
        loadPlayCatalog(),
      ]);
      if (ent) setEntitlements(ent);
      setCatalog(cat);
    } finally {
      setLoading(false);
    }
  }, [cookie]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleSubscribe(plan: MobilePlanMeta) {
    if (plan.tier === "free" || busyTier) return;
    setFeedback(null);
    setBusyTier(plan.tier);
    try {
      const offer = catalog.subscriptionOffers[`${plan.tier}:${interval}`] ?? null;
      const res = await purchasePlaySubscription({
        cookie,
        tier: plan.tier,
        interval,
        offer,
      });
      if (res.ok) {
        setFeedback({ kind: "ok", text: t("billing.subSuccess", { plan: tierDisplayName(res.tier) }) });
        await refresh();
      } else if (!res.canceled) {
        setFeedback({ kind: "err", text: res.error });
      }
    } finally {
      setBusyTier(null);
    }
  }

  async function handleRestore() {
    if (restoring) return;
    setFeedback(null);
    setRestoring(true);
    try {
      const res = await restorePlayPurchases(cookie);
      if (res.ok) {
        const count = res.restoredSubscriptions + res.restoredTopups;
        setFeedback({ kind: "ok", text: count > 0 ? t("billing.restoreDone") : t("billing.restoreNone") });
        await refresh();
      } else {
        setFeedback({ kind: "err", text: res.error });
      }
    } finally {
      setRestoring(false);
    }
  }

  const currentTier: BillingTier = entitlements?.tier ?? "free";

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <Text style={styles.subtitle}>{t("billing.subtitle")}</Text>

      {/* Balance summary */}
      {entitlements ? (
        <View style={styles.summaryCard}>
          <GlassOrbs variant={0} />
          <BlurView intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={styles.summaryBlur}>
            <View style={styles.summaryRow}>
              <View>
                <Text style={styles.summaryEyebrow}>{t("billing.currentPlan")}</Text>
                <Text style={styles.summaryTier}>{tierDisplayName(entitlements.tier)}</Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={styles.summaryEyebrow}>{t("billing.balanceLabel")}</Text>
                <Text style={styles.summaryBalance}>{entitlements.balanceCredits.toLocaleString()}</Text>
              </View>
            </View>
            {entitlements.topupCredits > 0 ? (
              <Text style={styles.summaryMeta}>
                {t("billing.topupBalance", { credits: entitlements.topupCredits.toLocaleString() })}
              </Text>
            ) : null}
          </BlurView>
        </View>
      ) : null}

      {/* Monthly / Yearly Toggle */}
      <Animated.View style={[styles.toggleWrap, pillHighlightStyle]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setInterval("monthly")}
          style={[styles.toggleBtn, interval === "monthly" && styles.toggleBtnActive]}
        >
          <Text style={[styles.toggleText, interval === "monthly" && styles.toggleTextActive]}>
            {t("billing.monthly")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setInterval("yearly")}
          style={[styles.toggleBtn, interval === "yearly" && styles.toggleBtnActive]}
        >
          <Text style={[styles.toggleText, interval === "yearly" && styles.toggleTextActive]}>
            {t("billing.yearly")}
          </Text>
          <View style={styles.saveBadge}>
            <Text style={styles.saveBadgeText}>{t("billing.saveBadge")}</Text>
          </View>
        </Pressable>
      </Animated.View>

      {!loading && !catalog.connected ? (
        <View style={styles.notice}>
          <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
          <Text style={styles.noticeText}>{t("billing.storeUnavailable")}</Text>
        </View>
      ) : null}

      {feedback ? (
        <View style={[styles.feedbackBox, feedback.kind === "ok" ? styles.feedbackOkBox : styles.feedbackErrBox]}>
          <Text style={[styles.feedbackText, feedback.kind === "ok" ? styles.feedbackOkText : styles.feedbackErrText]}>
            {feedback.text}
          </Text>
        </View>
      ) : null}

      {/* Plan Cards */}
      <View style={styles.cards}>
        {MOBILE_PLANS.map((plan) => {
          const isCurrent = currentTier === plan.tier;
          const isPro = plan.tier === "pro";
          const offer = plan.tier === "free" ? null : catalog.subscriptionOffers[`${plan.tier}:${interval}`] ?? null;
          const showTrial = isPro && interval === "monthly" && (offer ? offer.hasFreeTrial : plan.monthlyTrialDays > 0);
          const isBusy = busyTier === plan.tier;

          const priceDisplay =
            plan.tier === "free"
              ? t("billing.freePrice")
              : offer?.displayPrice ?? t("billing.priceFromPlay");

          const periodSuffix =
            plan.tier === "free" || !offer?.displayPrice
              ? ""
              : interval === "monthly"
                ? ` ${t("billing.perMonth")}`
                : ` ${t("billing.perYear")}`;

          return (
            <View key={plan.tier} style={[styles.planCard, isPro && styles.planCardHighlight]}>
              <GlassOrbs variant={isPro ? 1 : 0} />
              <BlurView intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={styles.planBlur}>
                <View style={styles.planHeader}>
                  <Text style={styles.planName}>{tierDisplayName(plan.tier)}</Text>
                  <View style={styles.badgeRow}>
                    {showTrial ? (
                      <View style={styles.trialPill}>
                        <Text style={styles.trialPillText}>{t("billing.trialBadge")}</Text>
                      </View>
                    ) : null}
                    {isPro && !isCurrent ? (
                      <View style={styles.popularPill}>
                        <Text style={styles.popularPillText}>{t("billing.popularBadge")}</Text>
                      </View>
                    ) : null}
                    {isCurrent ? (
                      <View style={styles.currentPill}>
                        <Text style={styles.currentPillText}>{t("billing.currentPlan")}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                <View style={styles.priceRow}>
                  <Text style={[styles.priceValue, !offer?.displayPrice && plan.tier !== "free" && styles.pricePlaceholder]}>
                    {priceDisplay}
                  </Text>
                  {periodSuffix ? <Text style={styles.priceSuffix}>{periodSuffix}</Text> : null}
                </View>

                {showTrial && offer?.displayPrice ? (
                  <Text style={styles.trialNote}>{t("billing.trialNote", { price: offer.displayPrice })}</Text>
                ) : null}

                <View style={styles.features}>
                  <FeatureLine
                    icon="sparkles-outline"
                    text={t("billing.creditsPerMonth", { credits: plan.monthlyGrantCredits.toLocaleString() })}
                    colors={colors}
                  />
                  <FeatureLine
                    icon={plan.videoAllowed ? "videocam-outline" : "lock-closed-outline"}
                    text={
                      plan.videoAllowed
                        ? t("billing.videoUpTo", { limit: formatVideoLimit(plan.maxVideoSeconds) })
                        : t("billing.videoPaidOnly")
                    }
                    colors={colors}
                    muted={!plan.videoAllowed}
                  />
                  <FeatureLine
                    icon="shield-checkmark-outline"
                    text={
                      plan.videoAllowed
                        ? t("billing.dailyFairUseVideo", {
                            video: plan.dailyVideoSeconds,
                            images: plan.dailyImages,
                          })
                        : t("billing.dailyFairUse", { images: plan.dailyImages })
                    }
                    colors={colors}
                  />
                </View>

                {plan.tier !== "free" ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={isCurrent || Boolean(busyTier) || !catalog.connected}
                    onPress={() => void handleSubscribe(plan)}
                    style={({ pressed }) => [
                      styles.ctaBtn,
                      isPro && styles.ctaBtnPrimary,
                      (isCurrent || !catalog.connected) && styles.ctaBtnDisabled,
                      pressed && { opacity: 0.88 },
                    ]}
                  >
                    {isBusy ? (
                      <View style={styles.busyRow}>
                        <ActivityIndicator size="small" color="#FFFFFF" />
                        <Text style={styles.ctaTextPrimary}>{t("billing.processing")}</Text>
                      </View>
                    ) : (
                      <Text style={isPro ? styles.ctaTextPrimary : styles.ctaTextSecondary}>
                        {isCurrent
                          ? t("billing.activePlanCta")
                          : showTrial
                            ? t("billing.startTrialCta")
                            : currentTier !== "free"
                              ? t("billing.switchPlanCta", { plan: tierDisplayName(plan.tier) })
                              : t("billing.subscribeCta", { plan: tierDisplayName(plan.tier) })}
                      </Text>
                    )}
                  </Pressable>
                ) : null}
              </BlurView>
            </View>
          );
        })}
      </View>

      {/* Top-up packs entry */}
      <Pressable
        accessibilityRole="button"
        onPress={() => setTopupOpen(true)}
        style={({ pressed }) => [styles.actionCard, pressed && { opacity: 0.85 }]}
      >
        <View style={styles.actionIcon}>
          <Ionicons name="flash-outline" size={18} color={colors.purple} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.actionTitle}>{t("billing.topupCta")}</Text>
          <Text style={styles.actionMeta}>{t("billing.topupExpiry")}</Text>
        </View>
        <Ionicons name={dirIcon("chevron-forward")} size={17} color={colors.muted} />
      </Pressable>

      {/* Restore & Manage */}
      <View style={styles.footerLinks}>
        <Pressable accessibilityRole="button" onPress={() => void handleRestore()} disabled={restoring} style={styles.linkBtn}>
          <Text style={styles.linkText}>{restoring ? t("billing.restoring") : t("billing.restore")}</Text>
        </Pressable>
        <Text style={styles.linkDot}>·</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void openPlayManageSubscriptions(entitlements?.subscription.productId)}
          style={styles.linkBtn}
        >
          <Text style={styles.linkText}>{t("billing.manage")}</Text>
        </Pressable>
      </View>

      <Text style={styles.disclosure}>{t("billing.renewalDisclosure")}</Text>

      <TopupSheetModal
        visible={topupOpen}
        cookie={cookie}
        catalog={catalog}
        onClose={() => setTopupOpen(false)}
        onPurchased={() => {
          void refresh();
        }}
      />
    </ScrollView>
  );
}

function FeatureLine({
  icon,
  text,
  colors,
  muted = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  colors: Palette;
  muted?: boolean;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Ionicons name={icon} size={15} color={muted ? colors.muted : colors.purple} />
      <Text style={{ color: muted ? colors.muted : colors.ink, fontSize: 13, flex: 1 }}>{text}</Text>
    </View>
  );
}

const makeStyles = (colors: Palette, tint: string, border: string) =>
  StyleSheet.create({
    scroll: {
      padding: 16,
      paddingBottom: 40,
      gap: 14,
    },
    subtitle: {
      color: colors.muted,
      fontSize: 14,
      lineHeight: 20,
    },
    summaryCard: {
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: border,
      backgroundColor: tint,
    },
    summaryBlur: {
      padding: 14,
      gap: 6,
    },
    summaryRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    summaryEyebrow: {
      color: colors.muted,
      fontSize: 11,
      fontWeight: "600",
      textTransform: "uppercase",
    },
    summaryTier: {
      color: colors.ink,
      fontSize: 18,
      fontWeight: "700",
    },
    summaryBalance: {
      color: colors.purple,
      fontSize: 20,
      fontWeight: "700",
    },
    summaryMeta: {
      color: colors.muted,
      fontSize: 12,
    },
    toggleWrap: {
      flexDirection: "row",
      padding: 4,
      borderRadius: 14,
      backgroundColor: withAlpha(colors.ink, 0.07),
      gap: 4,
    },
    toggleBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      borderRadius: 11,
    },
    toggleBtnActive: {
      backgroundColor: colors.paper,
    },
    toggleText: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: "600",
    },
    toggleTextActive: {
      color: colors.ink,
      fontWeight: "700",
    },
    saveBadge: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.green, 0.18),
    },
    saveBadgeText: {
      color: colors.green,
      fontSize: 10,
      fontWeight: "700",
    },
    notice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 12,
      borderRadius: 14,
      backgroundColor: withAlpha(colors.ink, 0.06),
    },
    noticeText: {
      flex: 1,
      color: colors.muted,
      fontSize: 12,
      lineHeight: 17,
    },
    feedbackBox: {
      padding: 12,
      borderRadius: 14,
    },
    feedbackOkBox: {
      backgroundColor: withAlpha(colors.green, 0.14),
    },
    feedbackErrBox: {
      backgroundColor: withAlpha(colors.red, 0.14),
    },
    feedbackText: {
      fontSize: 13,
      fontWeight: "600",
    },
    feedbackOkText: {
      color: colors.green,
    },
    feedbackErrText: {
      color: colors.red,
    },
    cards: {
      gap: 12,
    },
    planCard: {
      borderRadius: 20,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: border,
      backgroundColor: tint,
    },
    planCardHighlight: {
      borderColor: withAlpha(colors.purple, 0.65),
      borderWidth: 1.5,
    },
    planBlur: {
      padding: 16,
      gap: 10,
    },
    planHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      flexWrap: "wrap",
    },
    planName: {
      color: colors.ink,
      fontSize: 18,
      fontWeight: "700",
    },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexWrap: "wrap",
    },
    trialPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.green, 0.18),
    },
    trialPillText: {
      color: colors.green,
      fontSize: 11,
      fontWeight: "700",
    },
    popularPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.purple, 0.18),
    },
    popularPillText: {
      color: colors.purple,
      fontSize: 11,
      fontWeight: "700",
    },
    currentPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.ink, 0.1),
    },
    currentPillText: {
      color: colors.ink,
      fontSize: 11,
      fontWeight: "700",
    },
    priceRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 4,
    },
    priceValue: {
      color: colors.ink,
      fontSize: 24,
      fontWeight: "800",
    },
    pricePlaceholder: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.muted,
    },
    priceSuffix: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: "600",
    },
    trialNote: {
      color: colors.green,
      fontSize: 12,
      fontWeight: "600",
    },
    features: {
      gap: 7,
      marginTop: 2,
    },
    ctaBtn: {
      marginTop: 6,
      height: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: withAlpha(colors.purple, 0.45),
      backgroundColor: withAlpha(colors.purple, 0.12),
    },
    ctaBtnPrimary: {
      backgroundColor: colors.purple,
      borderColor: colors.purple,
    },
    ctaBtnDisabled: {
      opacity: 0.55,
    },
    busyRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    ctaTextPrimary: {
      color: "#FFFFFF",
      fontSize: 14,
      fontWeight: "700",
    },
    ctaTextSecondary: {
      color: colors.purple,
      fontSize: 14,
      fontWeight: "700",
    },
    actionCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 14,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: tint,
    },
    actionIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.14),
    },
    actionTitle: {
      color: colors.ink,
      fontSize: 14,
      fontWeight: "700",
    },
    actionMeta: {
      color: colors.muted,
      fontSize: 12,
    },
    footerLinks: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      marginTop: 4,
    },
    linkBtn: {
      paddingVertical: 6,
      paddingHorizontal: 8,
    },
    linkText: {
      color: colors.purple,
      fontSize: 13,
      fontWeight: "600",
    },
    linkDot: {
      color: colors.muted,
    },
    disclosure: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
      textAlign: "center",
    },
  });
