import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useMemo } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import type { UpgradePromptReason } from "./billing-nav";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { useColors, type Palette } from "./theme";

export function UpgradePromptModal({
  reason,
  onClose,
  onViewPlans,
  onBuyCredits,
}: {
  reason: UpgradePromptReason | null;
  onClose: () => void;
  onViewPlans: () => void;
  onBuyCredits: () => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const styles = useMemo(() => makeStyles(colors, glass.tint, glass.border), [colors, glass.tint, glass.border]);

  if (!reason) return null;

  const icon: keyof typeof Ionicons.glyphMap =
    reason === "video_paid_only"
      ? "videocam-outline"
      : reason === "insufficient_credits"
        ? "flash-outline"
        : "shield-checkmark-outline";

  const title =
    reason === "video_paid_only"
      ? t("billing.promptVideoTitle")
      : reason === "insufficient_credits"
        ? t("billing.promptCreditsTitle")
        : t("billing.promptFairUseTitle");

  const body =
    reason === "video_paid_only"
      ? t("billing.promptVideoBody")
      : reason === "insufficient_credits"
        ? t("billing.promptCreditsBody")
        : t("billing.promptFairUseBody");

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <GlassOrbs variant={0} />
          <BlurView intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={styles.blur}>
            <View style={styles.iconBadge}>
              <Ionicons name={icon} size={22} color={colors.purple} />
            </View>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.body}>{body}</Text>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onViewPlans();
                }}
                style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.88 }]}
              >
                <Text style={styles.primaryText}>{t("billing.promptSeePlans")}</Text>
              </Pressable>

              {reason === "insufficient_credits" ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    onBuyCredits();
                  }}
                  style={({ pressed }) => [styles.secondaryBtn, pressed && { opacity: 0.85 }]}
                >
                  <Text style={styles.secondaryText}>{t("billing.promptBuyCredits")}</Text>
                </Pressable>
              ) : null}

              <Pressable accessibilityRole="button" onPress={onClose} style={styles.ghostBtn}>
                <Text style={styles.ghostText}>{t("billing.promptNotNow")}</Text>
              </Pressable>
            </View>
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
      justifyContent: "center",
      padding: 20,
    },
    card: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: border,
      backgroundColor: colors.paper,
    },
    blur: {
      padding: 22,
      gap: 12,
      alignItems: "center",
      backgroundColor: tint,
    },
    iconBadge: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.16),
    },
    title: {
      color: colors.ink,
      fontSize: 18,
      fontWeight: "700",
      textAlign: "center",
    },
    body: {
      color: colors.muted,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
    },
    actions: {
      width: "100%",
      gap: 8,
      marginTop: 6,
    },
    primaryBtn: {
      height: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.purple,
    },
    primaryText: {
      color: "#FFFFFF",
      fontSize: 15,
      fontWeight: "700",
    },
    secondaryBtn: {
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: withAlpha(colors.purple, 0.4),
      backgroundColor: withAlpha(colors.purple, 0.1),
    },
    secondaryText: {
      color: colors.purple,
      fontSize: 14,
      fontWeight: "700",
    },
    ghostBtn: {
      height: 38,
      alignItems: "center",
      justifyContent: "center",
    },
    ghostText: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: "600",
    },
  });
