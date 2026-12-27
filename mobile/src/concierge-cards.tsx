/**
 * Calm glass chat cards for Sophia/Oscar's concierge abilities:
 * - BookingOptionsCard (2-4 option cards; explicit tap approval; status + confirmation card)
 * - PaymentConfirmSheet (shown before EVERY charge; amount, merchant, item, limits)
 * - PaymentReceiptCard (receipt in chat after user confirmation)
 * - MoneySummaryCard (quick overview card with one-tap jump to Money Overview)
 *
 * Uses GlassOrbs, existing theme tokens, and withTiming easing only (no springs).
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as WebBrowser from "expo-web-browser";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import {
  formatMoneyCents,
  type BookingOption,
  type ConciergeBookingView,
  type MoneySummaryEffect,
  type PaymentGuardrailView,
  type PaymentLedgerView,
} from "./concierge-api";
import { appLocale, dirIcon, t } from "./i18n";
import { formatOfferPrice } from "./travel-results-model";
import { useColors, type Palette } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/** Travelpayouts (Aviasales) affiliate flights: cached prices, booking happens on Aviasales. */
export const TRAVELPAYOUTS_PROVIDER = "travelpayouts";
export function isAviasalesOption(opt: Pick<BookingOption, "provider">): boolean {
  return opt.provider === TRAVELPAYOUTS_PROVIDER;
}

/**
 * Only https Aviasales links and tracked Travelpayouts partner links (tp.st,
 * used when TRAVELPAYOUTS_PROJECT_ID is set) are opened from a flight or hotel card.
 */
export function safeAviasalesUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const aviasales = /(^|\.)aviasales\.[a-z.]+$/.test(host);
    const partner = host === "tp.st" || host.endsWith(".tp.st") || host === "tp.media";
    // Hotel searches land on Booking.com directly (never through a redirect endpoint).
    const booking = host === "booking.com" || host.endsWith(".booking.com");
    if (!aviasales && !partner && !booking) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Travelpayouts hotel search offers (Booking.com via the travel partner). */
export function isHotelAffiliateOption(opt: Pick<BookingOption, "provider" | "category">): boolean {
  return opt.provider === TRAVELPAYOUTS_PROVIDER && opt.category === "hotel";
}

async function openExternalUrl(url: string) {
  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    await Linking.openURL(url).catch(() => undefined);
  }
}

export function BookingOptionsCard({
  booking,
  busyOptionId,
  onApprove,
  onDismiss,
}: {
  booking: ConciergeBookingView;
  busyOptionId: string | null;
  onApprove: (option: BookingOption) => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const done = booking.status === "confirmed" || booking.status === "handoff";
  const aviasales = booking.category === "flight"
    && (booking.provider === TRAVELPAYOUTS_PROVIDER || booking.options.some(isAviasalesOption));
  const hotelAffiliate = booking.category === "hotel" && booking.provider === TRAVELPAYOUTS_PROVIDER;
  const affiliate = aviasales || hotelAffiliate;
  const aviasalesHandoff = affiliate ? safeAviasalesUrl(booking.handoffUrl) : null;

  return (
    <Animated.View entering={FadeIn.duration(220).easing(EASE)} exiting={FadeOut.duration(160)} style={styles.card}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={54} tint={tint} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.edge} />

      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>{t("concierge.booking.eyebrow")}</Text>
          <Text style={styles.title} numberOfLines={1}>
            {done
              ? (booking.status === "confirmed"
                ? t("concierge.booking.confirmed")
                : t("concierge.booking.handoff", { provider: hotelAffiliate ? "Booking.com" : booking.provider === TRAVELPAYOUTS_PROVIDER ? "Aviasales" : booking.provider }))
              : booking.title}
          </Text>
          {!done ? (
            <Text style={styles.subtitle}>
              {hotelAffiliate
                ? t("concierge.travel.hotelSubtitle")
                : aviasales ? t("concierge.booking.aviasalesSubtitle") : t("concierge.booking.subtitle")}
                          </Text>
          ) : null}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("concierge.booking.cancel")} onPress={onDismiss} style={styles.closeBtn}>
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>

      {done ? (
        <View style={styles.statusBox}>
          <View style={styles.statusRow}>
            <Ionicons name="checkmark-circle" size={20} color={colors.green} />
            <Text style={styles.statusTitle} numberOfLines={2}>{booking.title}</Text>
          </View>
          {booking.confirmationCode ? (
            <Text style={styles.refText}>{t("concierge.booking.ref", { code: booking.confirmationCode })}</Text>
          ) : null}
          {hotelAffiliate ? (
            <Text style={styles.termsText}>{t("concierge.travel.hotelHandoffNote")}</Text>
          ) : booking.provider === TRAVELPAYOUTS_PROVIDER ? (
            <Text style={styles.termsText}>{t("concierge.booking.aviasalesNote")}</Text>
          ) : booking.status === "handoff" ? (
            <Text style={styles.termsText}>{t("concierge.travel.handoffNote", { provider: booking.provider })}</Text>
          ) : booking.terms ? <Text style={styles.termsText}>{booking.terms}</Text> : null}
          {affiliate ? (aviasalesHandoff ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void openExternalUrl(aviasalesHandoff); }}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Ionicons name="open-outline" size={14} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
              <Text style={styles.primaryBtnText}>{hotelAffiliate ? t("concierge.travel.hotelOpen") : t("concierge.booking.aviasalesOpen")}</Text>
            </Pressable>
          ) : null) : booking.handoffUrl ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void openExternalUrl(booking.handoffUrl!); }}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>{t("concierge.booking.openNow", { provider: booking.provider })}</Text>
              <Ionicons name={dirIcon("arrow-forward")} size={14} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.optionsRow}>
          {booking.options.map((opt) => {
            const loading = busyOptionId === opt.id;
            const hotelOption = isHotelAffiliateOption(opt);
            const aviasalesOption = isAviasalesOption(opt) && !hotelOption;
            const affiliateOption = aviasalesOption || hotelOption;
            const bookUrl = affiliateOption ? safeAviasalesUrl(opt.handoffUrl) : null;
            return (
              <View key={opt.id} style={styles.optionCard}>
                <View style={styles.optionTop}>
                  <Text style={styles.providerPill} numberOfLines={1}>{opt.providerLabel}</Text>
                  <Text style={styles.modeTag}>
                    {hotelOption
                      ? t("concierge.travel.hotelSearchBadge")
                      : aviasalesOption
                      ? t("concierge.booking.recentPrice")
                      : opt.mode === "api" ? t("concierge.booking.liveApi") : t("concierge.booking.handoffBadge")}
                  </Text>
                </View>
                <Text style={styles.optionTitle} numberOfLines={2}>{opt.title}</Text>
                <Text style={styles.optionSub} numberOfLines={affiliateOption ? 2 : 1}>{opt.subtitle}</Text>
                <View style={styles.metaRow}>
                  <Text style={styles.priceText}>{formatOfferPrice(opt, appLocale())}</Text>
                  <Text style={styles.metaDot}>·</Text>
                  <Text style={styles.metaText} numberOfLines={1}>{opt.timeLabel}</Text>
                  {opt.rating ? (
                    <>
                      <Text style={styles.metaDot}>·</Text>
                      <Ionicons name="star" size={11} color={colors.amber} />
                      <Text style={styles.metaText}>{opt.rating.toFixed(1)}</Text>
                    </>
                  ) : null}
                </View>
                <Text style={styles.termsText} numberOfLines={affiliateOption ? 3 : 2}>
                  {hotelOption ? t("concierge.travel.hotelNote") : aviasalesOption ? t("concierge.booking.aviasalesNote") : opt.terms}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busyOptionId !== null}
                  onPress={() => {
                    onApprove(opt);
                    // Affiliate handoff: open the Aviasales search straight away so the
                    // user sees live prices and books there. No in-app payment.
                    if (bookUrl) void openExternalUrl(bookUrl);
                  }}
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed, busyOptionId !== null && styles.disabled]}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                  ) : hotelOption ? (
                    <>
                      <Text style={styles.primaryBtnText} numberOfLines={1}>{t("concierge.travel.hotelSearch")}</Text>
                      <Ionicons name="open-outline" size={13} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                    </>
                  ) : aviasalesOption ? (
                    <>
                      <Text style={styles.primaryBtnText} numberOfLines={1}>{t("concierge.booking.book")}</Text>
                      <Ionicons name="open-outline" size={13} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                    </>
                  ) : (
                    <>
                      <Text style={styles.primaryBtnText} numberOfLines={1}>
                        {opt.mode === "api"
                          ? t("concierge.booking.approve")
                          : t("concierge.booking.openProvider", { provider: opt.providerLabel })}
                      </Text>
                      <Ionicons name={dirIcon("arrow-forward")} size={13} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                    </>
                  )}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      )}
    </Animated.View>
  );
}

/**
 * Confirmation sheet shown before EVERY charge. Nothing is charged until the
 * user taps Confirm here.
 */
export function PaymentConfirmSheet({
  proposal,
  guardrails,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  proposal: PaymentLedgerView;
  guardrails: PaymentGuardrailView;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withTiming(1, { duration: 260, easing: EASE });
  }, [progress]);

  const sheetMotion = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 24 }],
  }));

  const amountLabel = formatMoneyCents(proposal.amountCents, proposal.currency);
  const spentLabel = formatMoneyCents(guardrails.monthSpentCents, guardrails.currency);
  const limitLabel = formatMoneyCents(guardrails.monthlyLimitCents, guardrails.currency);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, styles.scrim]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("concierge.pay.cancel")} onPress={onCancel} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <View pointerEvents="box-none" style={styles.sheetWrap}>
        <Animated.View accessibilityViewIsModal style={[styles.sheet, sheetMotion]}>
          <GlassOrbs variant={1} />
          <BlurView pointerEvents="none" intensity={62} tint={tint} style={StyleSheet.absoluteFill} />
          <View pointerEvents="none" style={styles.edge} />

          <Text style={styles.eyebrow}>{t("concierge.pay.eyebrow")}</Text>
          <Text style={styles.sheetTitle}>{t("concierge.pay.title")}</Text>
          <Text style={styles.subtitle}>{t("concierge.pay.neverSilent")}</Text>

          <View style={styles.detailBox}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t("concierge.pay.merchant")}</Text>
              <Text style={styles.detailValue}>{proposal.merchant}</Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t("concierge.pay.for")}</Text>
              <Text style={styles.detailValue} numberOfLines={2}>{proposal.description}</Text>
            </View>
            <View style={[styles.detailRow, styles.amountRow]}>
              <Text style={styles.detailLabel}>{t("concierge.pay.amount")}</Text>
              <Text style={styles.amountHero}>{amountLabel}</Text>
            </View>
          </View>

          <View style={styles.guardrailBox}>
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.purple} />
            <View style={styles.guardrailCopy}>
              <Text style={styles.guardrailLine}>{t("concierge.pay.monthSpend", { spent: spentLabel, limit: limitLabel })}</Text>
              {guardrails.perTxCapCents ? (
                <Text style={styles.guardrailLine}>
                  {t("concierge.pay.perTxCap", { cap: formatMoneyCents(guardrails.perTxCapCents, guardrails.currency) })}
                </Text>
              ) : null}
              <Text style={styles.termsText}>{t("concierge.pay.biometricNote")}</Text>
            </View>
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.sheetActions}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onCancel}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>{t("concierge.pay.cancel")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onConfirm}
              style={({ pressed }) => [styles.primaryBtn, styles.confirmBtnFlex, pressed && styles.pressed, busy && styles.disabled]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
              ) : (
                <>
                  <Ionicons name="lock-closed" size={14} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                  <Text style={styles.primaryBtnText}>{t("concierge.pay.confirm", { amount: amountLabel })}</Text>
                </>
              )}
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </View>
  );
}

export function PaymentReceiptCard({
  receipt,
  onDismiss,
}: {
  receipt: PaymentLedgerView;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const amountLabel = formatMoneyCents(receipt.amountCents, receipt.currency);

  return (
    <Animated.View entering={FadeIn.duration(220).easing(EASE)} exiting={FadeOut.duration(160)} style={styles.card}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={54} tint={tint} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.edge} />

      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>{t("concierge.pay.receiptTitle")}</Text>
          <Text style={styles.title}>{receipt.merchant} · {amountLabel}</Text>
          <Text style={styles.subtitle}>
            {receipt.status === "succeeded" ? t("concierge.pay.receiptPaid") : t("concierge.pay.receiptAwaiting")}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("concierge.booking.cancel")} onPress={onDismiss} style={styles.closeBtn}>
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>

      {receipt.receiptNumber ? (
        <Text style={styles.refText}>{t("concierge.pay.receiptNumber", { number: receipt.receiptNumber })}</Text>
      ) : null}
      {receipt.failureReason ? <Text style={styles.errorText}>{receipt.failureReason}</Text> : null}

      {receipt.checkoutUrl ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => { void openExternalUrl(receipt.checkoutUrl!); }}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryBtnText}>{t("concierge.pay.openCheckout")}</Text>
          <Ionicons name={dirIcon("arrow-forward")} size={14} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

export function MoneySummaryCard({
  summary,
  onOpenDashboard,
  onDismiss,
}: {
  summary: MoneySummaryEffect;
  onOpenDashboard: () => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";

  return (
    <Animated.View entering={FadeIn.duration(220).easing(EASE)} exiting={FadeOut.duration(160)} style={styles.card}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={54} tint={tint} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.edge} />

      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>{t("concierge.money.eyebrow")}</Text>
          <Text style={styles.title}>
            {formatMoneyCents(summary.monthTotalCents, summary.currency)} · {summary.selectedMonth}
          </Text>
          <Text style={styles.subtitle}>
            {summary.subscriptionCount} {t("concierge.money.tabSubs")} · {summary.upcomingBillsCount} {t("concierge.money.upcomingBills")}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("concierge.booking.cancel")} onPress={onDismiss} style={styles.closeBtn}>
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={onOpenDashboard}
        style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
      >
        <Ionicons name="wallet-outline" size={15} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
        <Text style={styles.primaryBtnText}>{t("concierge.money.openDashboard")}</Text>
        <Ionicons name={dirIcon("arrow-forward")} size={14} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
      </Pressable>
    </Animated.View>
  );
}

function makeStyles(c: Palette) {
  const dark = c.scheme === "dark";
  const surface = dark ? "rgba(18, 16, 28, 0.78)" : "rgba(255, 255, 255, 0.84)";
  const border = dark ? "rgba(255, 255, 255, 0.14)" : "rgba(39, 36, 51, 0.11)";
  const subSurface = dark ? "rgba(255, 255, 255, 0.06)" : "rgba(39, 36, 51, 0.045)";

  return StyleSheet.create({
    card: {
      borderRadius: 20,
      overflow: "hidden",
      backgroundColor: surface,
      padding: 14,
      gap: 10,
      marginHorizontal: 14,
      marginBottom: 8,
    },
    edge: {
      position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: border,
    },
    header: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    headerCopy: { flex: 1, gap: 2 },
    eyebrow: { fontSize: 10, fontWeight: "700", letterSpacing: 1.1, color: c.purple },
    title: { fontSize: 15, fontWeight: "700", color: c.ink },
    subtitle: { fontSize: 12, color: c.muted, lineHeight: 17 },
    closeBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: subSurface,
    },
    optionsRow: { gap: 10, paddingVertical: 2 },
    optionCard: {
      width: 236,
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
    optionSub: { fontSize: 12, color: c.muted },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
    priceText: { fontSize: 12, fontWeight: "700", color: c.ink },
    metaDot: { fontSize: 11, color: c.muted },
    metaText: { fontSize: 11, color: c.muted },
    termsText: { fontSize: 11, color: c.muted, lineHeight: 15 },
    statusBox: { gap: 8 },
    statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    statusTitle: { fontSize: 14, fontWeight: "600", color: c.ink, flex: 1 },
    refText: { fontSize: 12, fontWeight: "600", color: c.purple },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: c.purple,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      marginTop: 2,
    },
    primaryBtnText: { fontSize: 13, fontWeight: "700", color: dark ? "#0B1020" : "#FFFFFF" },
    secondaryBtn: {
      paddingHorizontal: 16,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: subSurface,
      borderWidth: 1,
      borderColor: border,
      alignItems: "center",
      justifyContent: "center",
    },
    secondaryBtnText: { fontSize: 13, fontWeight: "600", color: c.ink },
    pressed: { opacity: 0.82 },
    disabled: { opacity: 0.55 },
    scrim: { backgroundColor: dark ? "rgba(0,0,0,0.58)" : "rgba(18,16,28,0.34)" },
    sheetWrap: { flex: 1, justifyContent: "flex-end", padding: 14, paddingBottom: 28 },
    sheet: {
      borderRadius: 24,
      overflow: "hidden",
      backgroundColor: surface,
      padding: 18,
      gap: 12,
    },
    sheetTitle: { fontSize: 19, fontWeight: "700", color: c.ink },
    detailBox: {
      borderRadius: 14,
      padding: 12,
      gap: 8,
      backgroundColor: subSurface,
      borderWidth: 1,
      borderColor: border,
    },
    detailRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
    amountRow: { borderTopWidth: 1, borderTopColor: border, paddingTop: 8, marginTop: 2, alignItems: "center" },
    detailLabel: { fontSize: 12, color: c.muted },
    detailValue: { fontSize: 13, fontWeight: "600", color: c.ink, flex: 1, textAlign: "right" },
    amountHero: { fontSize: 20, fontWeight: "800", color: c.ink },
    guardrailBox: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      padding: 10,
      borderRadius: 12,
      backgroundColor: withAlpha(c.purple, 0.1),
      borderWidth: 1,
      borderColor: withAlpha(c.purple, 0.24),
    },
    guardrailCopy: { flex: 1, gap: 2 },
    guardrailLine: { fontSize: 12, fontWeight: "600", color: c.ink },
    errorText: { fontSize: 12, color: c.red, fontWeight: "600" },
    sheetActions: { flexDirection: "row", gap: 10, marginTop: 4 },
    confirmBtnFlex: { flex: 1 },
  });
}
