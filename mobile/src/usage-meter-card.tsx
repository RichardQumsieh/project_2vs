import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { api, type UsageMeterSnapshot } from "./api";
import { chatGlassTokens, GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { dirIcon, t } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors, type Palette } from "./theme";

function formatDurationLimit(seconds: number): string {
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`;
  return `${seconds}s`;
}

function tierLabel(tier: UsageMeterSnapshot["tier"]): string {
  if (tier === "studio") return t("usageMeter.tierStudio");
  if (tier === "pro") return t("usageMeter.tierPro");
  return t("usageMeter.tierFree");
}

/**
 * Small glass usage meter for Settings and the Usage screen.
 * Shows plan tier, available & reserved credits, and max video length.
 * Uses GlassOrbs + smooth withTiming fill (no springs), preserving theme colors.
 */
export function UsageMeterCard({
  cookie,
  onPress,
  compact = false,
}: {
  cookie: string;
  onPress?: () => void;
  compact?: boolean;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme);
  const reduceMotion = useReduceMotion();
  const styles = useMemo(() => makeStyles(colors, glass.tint, glass.border), [colors, glass.tint, glass.border]);
  const [meter, setMeter] = useState<UsageMeterSnapshot | null>(null);
  const fill = useSharedValue(0);

  useEffect(() => {
    let active = true;
    void api
      .usageMeter(cookie)
      .then((data) => {
        if (active) setMeter(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [cookie]);

  const ratio = meter
    ? Math.max(0.04, Math.min(1, meter.balanceCredits / Math.max(1, meter.monthlyGrantCredits, meter.balanceCredits + meter.reservedCredits)))
    : 0;

  useEffect(() => {
    fill.value = reduceMotion
      ? ratio
      : withTiming(ratio, { duration: 480, easing: Easing.out(Easing.cubic) });
  }, [ratio, reduceMotion, fill]);

  const barStyle = useAnimatedStyle(() => ({
    width: `${Math.round(fill.value * 100)}%`,
  }));

  if (!meter) return null;

  const inner = (
    <View style={styles.shell}>
      <GlassOrbs variant={0} />
      <BlurView intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={styles.blur}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Ionicons name="speedometer-outline" size={16} color={colors.purple} />
            <Text style={styles.title}>{t("usageMeter.title")}</Text>
          </View>
          <View style={styles.headerRight}>
            <View style={styles.tierPill}>
              <Text style={styles.tierText}>{tierLabel(meter.tier)}</Text>
            </View>
            {onPress ? <Ionicons name={dirIcon("chevron-forward")} size={15} color={colors.muted} /> : null}
          </View>
        </View>

        <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(ratio * 100) }}>
          <Animated.View style={[styles.fill, barStyle]} />
        </View>

        <View style={styles.metaRow}>
          <Text style={styles.primaryMeta}>{t("usageMeter.available", { credits: meter.balanceCredits.toLocaleString() })}</Text>
          <Text style={styles.secondaryMeta}>{t("usageMeter.maxVideo", { limit: formatDurationLimit(meter.maxVideoSeconds) })}</Text>
        </View>

        {meter.reservedCredits > 0 ? (
          <Text style={styles.reservedMeta}>{t("usageMeter.reserved", { credits: meter.reservedCredits.toLocaleString() })}</Text>
        ) : null}

        {!compact ? <Text style={styles.hint}>{t("usageMeter.guarantee")}</Text> : null}
      </BlurView>
    </View>
  );

  if (onPress) {
    return (
      <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [pressed && { opacity: 0.88 }]}>
        {inner}
      </Pressable>
    );
  }
  return inner;
}

const makeStyles = (colors: Palette, tint: string, border: string) =>
  StyleSheet.create({
    shell: {
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: border,
      backgroundColor: tint,
    },
    blur: {
      padding: 14,
      gap: 8,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
    },
    headerRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    title: {
      color: colors.ink,
      fontSize: 14,
      fontWeight: "600",
    },
    tierPill: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.purple, 0.16),
    },
    tierText: {
      color: colors.purple,
      fontSize: 11,
      fontWeight: "700",
    },
    track: {
      height: 6,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.ink, 0.08),
      overflow: "hidden",
    },
    fill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: colors.purple,
    },
    metaRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    primaryMeta: {
      color: colors.ink,
      fontSize: 12,
      fontWeight: "600",
    },
    secondaryMeta: {
      color: colors.muted,
      fontSize: 12,
    },
    reservedMeta: {
      color: colors.amber,
      fontSize: 11,
      fontWeight: "600",
    },
    hint: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 16,
    },
  });
