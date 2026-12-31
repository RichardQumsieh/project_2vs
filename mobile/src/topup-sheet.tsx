import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useMemo, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import {
  MOBILE_TOPUP_PACKS,
  type MobileTopupPack,
} from "./billing-constants";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { t, type CopyKey } from "./i18n";
import { purchasePlayTopup, type PlayCatalogState } from "./play-billing";
import { useColors, type Palette } from "./theme";

function packTitleKey(id: MobileTopupPack["id"]): CopyKey {
  if (id === "small") return "billing.topupSmall";
  if (id === "medium") return "billing.topupMedium";
  return "billing.topupLarge";
}

export function TopupSheetModal({
  visible,
  cookie,
  catalog,
  onClose,
  onPurchased,
}: {
  visible: boolean;
  cookie: string;
  catalog: PlayCatalogState;
  onClose: () => void;
  onPurchased?: (balanceCredits: number) => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const styles = useMemo(() => makeStyles(colors, glass.tint, glass.border), [colors, glass.tint, glass.border]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  async function handleBuy(pack: MobileTopupPack) {
    if (busyId) return;
    setFeedback(null);
    setBusyId(pack.productId);
    try {
      const res = await purchasePlayTopup({ cookie, productId: pack.productId });
      if (res.ok) {
        setFeedback({ kind: "ok", text: t("billing.topupSuccess", { credits: res.creditsGranted.toLocaleString() }) });
        onPurchased?.(res.balanceCredits);
      } else if (!res.canceled) {
        setFeedback({ kind: "err", text: res.error });
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <GlassOrbs variant={1} />
          <BlurView intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={styles.blur}>
            <View style={styles.header}>
              <View style={styles.titleRow}>
                <Ionicons name="flash-outline" size={18} color={colors.purple} />
                <Text style={styles.title}>{t("billing.topupTitle")}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t("billing.close")} onPress={onClose} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.muted} />
              </Pressable>
            </View>

            <Text style={styles.subtitle}>{t("billing.topupSubtitle")}</Text>

            {!catalog.connected ? (
              <View style={styles.notice}>
                <Ionicons name="information-circle-outline" size={15} color={colors.muted} />
                <Text style={styles.noticeText}>{t("billing.storeUnavailable")}</Text>
              </View>
            ) : null}

            <View style={styles.list}>
              {MOBILE_TOPUP_PACKS.map((pack) => {
                const localized = catalog.topupPrices[pack.productId]?.displayPrice;
                const isBusy = busyId === pack.productId;
                return (
                  <Pressable
                    key={pack.productId}
                    accessibilityRole="button"
                    disabled={Boolean(busyId) || !catalog.connected}
                    onPress={() => void handleBuy(pack)}
                    style={({ pressed }) => [
                      styles.packRow,
                      pressed && { opacity: 0.85 },
                      (!catalog.connected || (Boolean(busyId) && !isBusy)) && { opacity: 0.6 },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.packTitle}>{t(packTitleKey(pack.id))}</Text>
                      <Text style={styles.packCredits}>{t("billing.topupCredits", { credits: pack.credits.toLocaleString() })}</Text>
                    </View>
                    <View style={styles.pricePill}>
                      {isBusy ? (
                        <ActivityIndicator size="small" color={colors.purple} />
                      ) : (
                        <Text style={styles.priceText}>{localized ?? t("billing.priceFromPlay")}</Text>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {feedback ? (
              <Text style={[styles.feedback, feedback.kind === "ok" ? styles.feedbackOk : styles.feedbackErr]}>
                {feedback.text}
              </Text>
            ) : null}

            <Text style={styles.expiryNote}>{t("billing.topupExpiry")}</Text>
          </BlurView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: Palette, tint: string, border: string) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.52)",
      justifyContent: "flex-end",
      padding: 14,
    },
    sheet: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: border,
      backgroundColor: colors.paper,
    },
    blur: {
      padding: 18,
      gap: 12,
      backgroundColor: tint,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    title: {
      color: colors.ink,
      fontSize: 17,
      fontWeight: "700",
    },
    subtitle: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 19,
    },
    notice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      padding: 10,
      borderRadius: 12,
      backgroundColor: withAlpha(colors.ink, 0.06),
    },
    noticeText: {
      flex: 1,
      color: colors.muted,
      fontSize: 12,
      lineHeight: 17,
    },
    list: {
      gap: 10,
    },
    packRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      padding: 14,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: withAlpha(colors.ink, 0.04),
    },
    packTitle: {
      color: colors.ink,
      fontSize: 15,
      fontWeight: "700",
    },
    packCredits: {
      color: colors.purple,
      fontSize: 13,
      fontWeight: "600",
    },
    pricePill: {
      minWidth: 78,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      alignItems: "center",
      backgroundColor: withAlpha(colors.purple, 0.16),
    },
    priceText: {
      color: colors.purple,
      fontSize: 13,
      fontWeight: "700",
    },
    feedback: {
      fontSize: 12,
      fontWeight: "600",
      lineHeight: 18,
    },
    feedbackOk: {
      color: colors.green,
    },
    feedbackErr: {
      color: colors.red,
    },
    expiryNote: {
      color: colors.muted,
      fontSize: 11,
      textAlign: "center",
    },
  });
