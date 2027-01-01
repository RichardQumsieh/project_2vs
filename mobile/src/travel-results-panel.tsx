/**
 * Unified hotel / flight results panel.
 *
 * Replaces the two separate floating panels (booking options and web results)
 * that used to be drawn on top of each other. One glass panel with:
 * - "Book first" tab: partner booking offers (affiliate links first, de-duplicated)
 * - "Web insights" tab: real web search results, minus anything already offered
 * - loading skeletons while a hotel / flight turn is running
 * - one dismiss control, Android back-button dismissal, safe scrolling
 *
 * Uses GlassOrbs, existing theme tokens and withTiming easing only (no springs).
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as WebBrowser from "expo-web-browser";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, BackHandler, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import type { BookingOption, ConciergeBookingView } from "./concierge-api";
import { isAviasalesOption, isHotelAffiliateOption, safeAviasalesUrl } from "./travel-links";
import { appLocale, dirIcon, t } from "./i18n";
import type { SearchResults } from "./sophia-agent-api";
import { useColors, type Palette } from "./theme";
import {
  dedupeOffers,
  dedupeWebResults,
  formatOfferPrice,
  initialTravelTab,
  type TravelTab,
} from "./travel-results-model";
import { safeExternalUrl } from "./safe-url";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

async function openExternalUrl(url: string) {
  const safe = safeExternalUrl(url);
  if (!safe) return;
  try {
    await WebBrowser.openBrowserAsync(safe);
  } catch {
    await Linking.openURL(safe).catch(() => undefined);
  }
}

function hostLabel(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

function Skeleton({ delay, height, width }: { delay: number; height: number; width?: number | `${number}%` }) {
  const colors = useColors();
  const pulse = useSharedValue(0.35);
  useEffect(() => {
    const timer = setTimeout(() => {
      pulse.value = withRepeat(withTiming(0.8, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Animated.View
      style={[
        {
          height,
          width: width ?? "100%",
          borderRadius: 12,
          backgroundColor: withAlpha(colors.ink, colors.scheme === "dark" ? 0.12 : 0.08),
        },
        style,
      ]}
    />
  );
}

export function TravelResultsPanel({
  booking,
  results,
  loading,
  busyOptionId,
  maxHeight,
  onApprove,
  onOpenWeb,
  onDismiss,
}: {
  booking: ConciergeBookingView | null;
  results: SearchResults | null;
  loading: boolean;
  busyOptionId: string | null;
  maxHeight: number;
  onApprove: (option: BookingOption) => void;
  onOpenWeb: (url: string) => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const locale = appLocale();

  const offers = useMemo(() => dedupeOffers(booking?.options ?? []), [booking]);
  const web = useMemo(() => dedupeWebResults(results?.items ?? [], offers), [results, offers]);
  const [tab, setTab] = useState<TravelTab>(() => initialTravelTab(offers.length, web.length));
  // Once the user picks a tab, stop auto-switching for this result set.
  const [tabChosen, setTabChosen] = useState(false);
  const bookingId = booking?.id ?? null;
  const resultKey = `${bookingId ?? ""}|${offers.length > 0 ? 1 : 0}|${web.length > 0 ? 1 : 0}`;
  useEffect(() => {
    setTab(initialTravelTab(offers.length, web.length));
    setTabChosen(false);
    // Re-pick the starting tab when a new booking or the first offers / web results arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultKey]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onDismiss();
      return true;
    });
    return () => sub.remove();
  }, [onDismiss]);

  const category = booking?.category === "flight" ? "flight" : booking?.category === "hotel" ? "hotel" : null;
  const done = booking ? booking.status === "confirmed" || booking.status === "handoff" : false;
  const showSkeleton = loading && !booking && !results;
  // A hotel / flight booking with no offers but with web results opens on Web insights.
  const activeTab: TravelTab = !tabChosen && offers.length === 0 && web.length > 0 ? "web" : tab;

  const hotelAffiliate = booking?.category === "hotel" && booking.provider === "travelpayouts";
  const flightAffiliate = booking?.category === "flight"
    && (booking.provider === "travelpayouts" || booking.options.some(isAviasalesOption));
  const doneUrl = hotelAffiliate || flightAffiliate
    ? safeAviasalesUrl(booking?.handoffUrl)
    : booking?.handoffUrl && /^https:\/\//i.test(booking.handoffUrl) ? booking.handoffUrl : null;

  return (
    <Animated.View
      entering={FadeIn.duration(240).easing(EASE)}
      exiting={FadeOut.duration(160)}
      style={[styles.card, { maxHeight }]}
      accessibilityViewIsModal
    >
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={54} tint={tint} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.edge} />

      <View style={styles.header}>
        <View style={[styles.iconWrap, { backgroundColor: withAlpha(colors.purple, 0.16) }]}>
          <Ionicons name={category === "flight" ? "airplane-outline" : "bed-outline"} size={16} color={colors.purple} />
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>{t("concierge.booking.eyebrow")}</Text>
          <Text style={styles.title} numberOfLines={1}>
            {booking?.title
              ?? (category === "flight" ? t("concierge.travel.panelFlight") : t("concierge.travel.panelHotel"))}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("concierge.travel.dismiss")}
          hitSlop={8}
          onPress={onDismiss}
          style={styles.closeBtn}
        >
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>

      {showSkeleton ? (
        <View style={styles.skeletonBox} accessibilityLabel={t("concierge.travel.loading")}>
          <Text style={styles.subtitle}>{t("concierge.travel.loading")}</Text>
          <Skeleton delay={0} height={14} width="55%" />
          <Skeleton delay={120} height={72} />
          <Skeleton delay={240} height={72} />
        </View>
      ) : (
        <>
          <View style={styles.tabs} accessibilityRole="tablist">
            {(["offers", "web"] as const).map((key) => {
              const selected = activeTab === key;
              const count = key === "offers" ? offers.length : web.length;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => { setTab(key); setTabChosen(true); }}
                  style={[styles.tab, selected && styles.tabSelected]}
                >
                  <Text style={[styles.tabText, selected && styles.tabTextSelected]} numberOfLines={1}>
                    {key === "offers" ? t("concierge.travel.tabOffers") : t("concierge.travel.tabWeb")}
                    {count > 0 ? `  ${count}` : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {activeTab === "offers" ? (
              done && booking ? (
                <View style={styles.statusBox}>
                  <View style={styles.statusRow}>
                    <Ionicons name="checkmark-circle" size={20} color={colors.green} />
                    <Text style={styles.optionTitle} numberOfLines={2}>{booking.title}</Text>
                  </View>
                  {booking.confirmationCode ? (
                    <Text style={styles.metaText}>{t("concierge.booking.ref", { code: booking.confirmationCode })}</Text>
                  ) : null}
                  <Text style={styles.termsText}>
                    {hotelAffiliate
                      ? t("concierge.travel.hotelHandoffNote")
                      : flightAffiliate
                        ? t("concierge.booking.aviasalesNote")
                        : t("concierge.travel.handoffNote", { provider: booking.provider })}
                  </Text>
                  {doneUrl ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => { void openExternalUrl(doneUrl); }}
                      style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                    >
                      <Ionicons name="open-outline" size={14} color={colors.scheme === "dark" ? "#0B1020" : "#FFFFFF"} />
                      <Text style={styles.primaryBtnText}>
                        {hotelAffiliate ? t("concierge.travel.hotelOpen") : flightAffiliate ? t("concierge.booking.aviasalesOpen") : t("concierge.booking.openNow", { provider: booking.provider })}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : offers.length === 0 ? (
                <Text style={styles.empty}>{loading ? t("concierge.travel.loading") : t("concierge.travel.noOffers")}</Text>
              ) : (
                <>
                  <Text style={styles.note}>{t("concierge.travel.offersNote")}</Text>
                  {offers.map((opt) => {
                    const busy = busyOptionId === opt.id;
                    const hotelOption = isHotelAffiliateOption(opt);
                    const flightOption = isAviasalesOption(opt) && !hotelOption;
                    const affiliate = hotelOption || flightOption;
                    const bookUrl = affiliate
                      ? safeAviasalesUrl(opt.handoffUrl)
                      : opt.handoffUrl && /^https:\/\//i.test(opt.handoffUrl) ? opt.handoffUrl : null;
                    return (
                      <View key={opt.id} style={styles.option}>
                        <View style={styles.optionTop}>
                          <Text style={styles.providerPill} numberOfLines={1}>{opt.providerLabel}</Text>
                          <Text style={styles.modeTag}>
                            {hotelOption
                              ? t("concierge.travel.hotelSearchBadge")
                              : flightOption
                                ? t("concierge.booking.recentPrice")
                                : opt.mode === "api" ? t("concierge.booking.liveApi") : t("concierge.booking.handoffBadge")}
                          </Text>
                        </View>
                        <Text style={styles.optionTitle} numberOfLines={2}>{opt.title}</Text>
                        {opt.subtitle ? <Text style={styles.optionSub} numberOfLines={2}>{opt.subtitle}</Text> : null}
                        <View style={styles.metaRow}>
                          <Text style={styles.priceText}>{formatOfferPrice(opt, locale)}</Text>
                          {opt.timeLabel ? (
                            <>
                              <Text style={styles.metaDot}>·</Text>
                              <Text style={styles.metaText} numberOfLines={1}>{opt.timeLabel}</Text>
                            </>
                          ) : null}
                          {opt.rating ? (
                            <>
                              <Text style={styles.metaDot}>·</Text>
                              <Ionicons name="star" size={11} color={colors.amber} />
                              <Text style={styles.metaText}>{opt.rating.toFixed(1)}</Text>
                            </>
                          ) : null}
                        </View>
                        <Text style={styles.termsText} numberOfLines={3}>
                          {hotelOption ? t("concierge.travel.hotelNote") : flightOption ? t("concierge.booking.aviasalesNote") : opt.terms}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busyOptionId !== null}
                          onPress={() => {
                            onApprove(opt);
                            if (affiliate && bookUrl) void openExternalUrl(bookUrl);
                          }}
                          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed, busyOptionId !== null && styles.disabled]}
                        >
                          {busy ? (
                            <ActivityIndicator size="small" color={colors.scheme === "dark" ? "#0B1020" : "#FFFFFF"} />
                          ) : (
                            <>
                              <Text style={styles.primaryBtnText} numberOfLines={1}>
                                {hotelOption
                                  ? t("concierge.travel.hotelSearch")
                                  : flightOption
                                    ? t("concierge.booking.book")
                                    : opt.mode === "api"
                                      ? t("concierge.booking.approve")
                                      : t("concierge.booking.openProvider", { provider: opt.providerLabel })}
                              </Text>
                              <Ionicons
                                name={affiliate ? "open-outline" : dirIcon("arrow-forward")}
                                size={13}
                                color={colors.scheme === "dark" ? "#0B1020" : "#FFFFFF"}
                              />
                            </>
                          )}
                        </Pressable>
                      </View>
                    );
                  })}
                </>
              )
            ) : web.length === 0 ? (
              <Text style={styles.empty}>{loading ? t("concierge.travel.loading") : t("concierge.travel.noWeb")}</Text>
            ) : (
              <>
                {web.map((item) => (
                  <Pressable
                    key={item.url}
                    accessibilityRole="link"
                    accessibilityLabel={`${item.title}, ${item.source}`}
                    onPress={() => onOpenWeb(item.url)}
                    style={({ pressed }) => [styles.webItem, pressed && styles.pressed]}
                  >
                    <Text style={styles.webSource} numberOfLines={1}>{item.source || hostLabel(item.url)}</Text>
                    <Text style={styles.optionTitle} numberOfLines={2}>{item.title}</Text>
                    {item.snippet ? <Text style={styles.optionSub} numberOfLines={3}>{item.snippet}</Text> : null}
                    <View style={styles.resultLink}>
                      <Ionicons name="open-outline" size={12} color={colors.purple} />
                      <Text style={styles.resultLinkText} numberOfLines={1}>{hostLabel(item.url)}</Text>
                    </View>
                  </Pressable>
                ))}
                {results?.note ? <Text style={styles.note}>{results.note}</Text> : null}
              </>
            )}
          </ScrollView>
        </>
      )}
    </Animated.View>
  );
}

function makeStyles(c: Palette) {
  const dark = c.scheme === "dark";
  const surface = dark ? "rgba(18, 16, 28, 0.82)" : "rgba(255, 255, 255, 0.88)";
  const border = dark ? "rgba(255, 255, 255, 0.14)" : "rgba(39, 36, 51, 0.11)";
  const subSurface = dark ? "rgba(255, 255, 255, 0.06)" : "rgba(39, 36, 51, 0.045)";
  const inkOnAccent = dark ? "#0B1020" : "#FFFFFF";
  return StyleSheet.create({
    card: {
      borderRadius: 22,
      overflow: "hidden",
      backgroundColor: surface,
      padding: 14,
      gap: 10,
    },
    edge: {
      position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: border,
    },
    header: { flexDirection: "row", alignItems: "center", gap: 10 },
    iconWrap: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    headerCopy: { flex: 1, gap: 2 },
    eyebrow: { fontSize: 10, fontWeight: "700", letterSpacing: 1.1, color: c.purple },
    title: { fontSize: 15, fontWeight: "700", color: c.ink },
    subtitle: { fontSize: 12, color: c.muted, lineHeight: 17 },
    closeBtn: {
      width: 30, height: 30, borderRadius: 15,
      alignItems: "center", justifyContent: "center",
      backgroundColor: subSurface,
    },
    tabs: {
      flexDirection: "row",
      padding: 3,
      borderRadius: 14,
      backgroundColor: subSurface,
      gap: 3,
    },
    tab: { flex: 1, paddingVertical: 8, borderRadius: 11, alignItems: "center" },
    tabSelected: {
      backgroundColor: dark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.95)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: border,
    },
    tabText: { fontSize: 12, fontWeight: "600", color: c.muted },
    tabTextSelected: { color: c.ink },
    scroll: { flexGrow: 0 },
    scrollContent: { gap: 8, paddingBottom: 2 },
    skeletonBox: { gap: 10, paddingVertical: 4 },
    option: {
      borderRadius: 16,
      padding: 12,
      gap: 6,
      backgroundColor: subSurface,
      borderWidth: 1,
      borderColor: border,
    },
    optionTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 },
    providerPill: { fontSize: 11, fontWeight: "700", color: c.purple, flex: 1 },
    modeTag: { fontSize: 10, color: c.muted },
    optionTitle: { fontSize: 14, fontWeight: "700", color: c.ink },
    optionSub: { fontSize: 12, color: c.muted, lineHeight: 17 },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
    priceText: { fontSize: 13, fontWeight: "700", color: c.ink },
    metaDot: { fontSize: 12, color: c.muted },
    metaText: { fontSize: 12, color: c.muted },
    termsText: { fontSize: 11, color: c.muted, lineHeight: 15 },
    note: { fontSize: 11, color: c.muted, lineHeight: 15 },
    empty: { fontSize: 13, color: c.muted, paddingVertical: 18, textAlign: "center" },
    statusBox: { gap: 8, padding: 12, borderRadius: 16, backgroundColor: subSurface },
    statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    webItem: {
      borderRadius: 16,
      padding: 12,
      gap: 4,
      backgroundColor: subSurface,
      borderWidth: 1,
      borderColor: border,
    },
    webSource: { fontSize: 11, fontWeight: "600", color: c.purple },
    resultLink: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
    resultLinkText: { fontSize: 11, color: c.purple },
    primaryBtn: {
      marginTop: 4,
      minHeight: 38,
      borderRadius: 12,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: c.purple,
    },
    primaryBtnText: { fontSize: 13, fontWeight: "700", color: inkOnAccent },
    pressed: { opacity: 0.82 },
    disabled: { opacity: 0.6 },
  });
}
