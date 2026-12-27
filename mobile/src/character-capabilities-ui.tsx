/**
 * Discoverability for the 3D studio characters: the "What I can do" glass panel,
 * the one-time first-run intro card, and suggestion chips for the empty chat.
 * Glass surfaces carry the drifting GlassOrbs texture; motion is withTiming only.
 */
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs } from "./chat-glass";
import { CAPABILITIES, CHIP_CAPABILITIES, type Capability } from "./character-capabilities";
import { withAlpha } from "./color";
import { dirIcon, isRTL, t } from "./i18n";
import { useColors, type Palette } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

type CharacterWords = { name: string };

function useGlass() {
  const colors = useColors();
  return useMemo(() => makeStyles(colors), [colors]);
}

/** Full capability list as glass cards; tapping an example drops it into the composer. */
export function CapabilityPanel({
  character,
  top,
  bottom,
  onPick,
  onClose,
}: {
  character: CharacterWords;
  top: number;
  bottom: number;
  onPick: (capability: Capability) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useGlass();
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, { duration: 320, easing: EASE });
  }, [progress]);
  const motion = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 18 }, { scale: 0.98 + progress.value * 0.02 }],
  }));
  const vars = { name: character.name };
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(180)} style={StyleSheet.absoluteFill}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("capabilities.close")}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, styles.scrim]}
        />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[styles.panel, { top, bottom }, motion]}
      >
        <GlassOrbs variant={1} />
        <BlurView pointerEvents="none" intensity={58} tint={tint} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={styles.edge} />
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.eyebrow}>{t("capabilities.eyebrow")}</Text>
            <Text accessibilityRole="header" style={styles.title}>{t("capabilities.title", vars)}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("capabilities.close")}
            hitSlop={8}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={18} color={colors.ink} />
          </Pressable>
        </View>
        <Text style={styles.subtitle}>{t("capabilities.subtitle")}</Text>
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
          {CAPABILITIES.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={t(item.title, vars) + ". " + t(item.prompt)}
              accessibilityHint={t("capabilities.openHint", vars)}
              onPress={() => onPick(item)}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
            >
              <View style={styles.iconWrap}>
                <Ionicons name={item.icon} size={18} color={colors.purple} />
              </View>
              <View style={styles.cardBody}>
                <Text style={styles.cardTitle}>{t(item.title, vars)}</Text>
                <Text style={styles.cardText}>{t(item.body, vars)}</Text>
                <View style={styles.promptRow}>
                  <Ionicons name="chatbubble-outline" size={12} color={colors.purple} />
                  <Text style={styles.promptText}>{t(item.prompt)}</Text>
                </View>
              </View>
              <View style={styles.tryPill}>
                <Text style={styles.tryText}>{t("capabilities.tryIt")}</Text>
              </View>
            </Pressable>
          ))}
          <Text style={styles.footer}>{t("capabilities.footer")}</Text>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

/** One-time, dismissible card that tells a new person the character is a capable AI. */
export function CapabilityIntro({
  character,
  onSee,
  onDismiss,
}: {
  character: CharacterWords;
  onSee: () => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useGlass();
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const vars = { name: character.name };
  return (
    <Animated.View entering={FadeIn.duration(360)} exiting={FadeOut.duration(200)} style={styles.intro}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={50} tint={tint} style={StyleSheet.absoluteFill} />
      <View style={styles.introRow}>
        <View style={styles.iconWrap}>
          <Ionicons name="sparkles" size={16} color={colors.purple} />
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle}>{t("capabilities.introTitle", vars)}</Text>
          <Text style={styles.cardText}>{t("capabilities.introBody", vars)}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("capabilities.introDismiss")}
          hitSlop={8}
          onPress={onDismiss}
          style={({ pressed }) => [styles.introClose, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>
      <View style={styles.introActions}>
        <Pressable
          accessibilityRole="button"
          onPress={onSee}
          style={({ pressed }) => [styles.introPrimary, pressed && styles.pressed]}
        >
          <Text style={styles.introPrimaryText}>{t("capabilities.introSee")}</Text>
          <Ionicons name={dirIcon("arrow-forward")} size={14} color={colors.mineInk} />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onDismiss} hitSlop={6} style={({ pressed }) => [pressed && styles.pressed]}>
          <Text style={styles.introSecondaryText}>{t("capabilities.introDismiss")}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

/** Suggestion chips under the empty-chat prompt. */
export function CapabilityChips({ onPick, onMore }: { onPick: (capability: Capability) => void; onMore: () => void }) {
  const colors = useColors();
  const styles = useGlass();
  return (
    <Animated.View entering={FadeIn.duration(300)} style={styles.chipsWrap}>
      <Text style={styles.chipsLabel}>{t("capabilities.chipsLabel")}</Text>
      <View style={styles.chips}>
        {CHIP_CAPABILITIES.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={t(item.prompt)}
            onPress={() => onPick(item)}
            style={({ pressed }) => [styles.chip, pressed && styles.cardPressed]}
          >
            <Ionicons name={item.icon} size={13} color={colors.purple} />
            <Text numberOfLines={1} style={styles.chipText}>{t(item.title)}</Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("capabilities.more")}
          onPress={onMore}
          style={({ pressed }) => [styles.chip, styles.chipMore, pressed && styles.cardPressed]}
        >
          <Text numberOfLines={1} style={[styles.chipText, { color: colors.purple }]}>{t("capabilities.more")}</Text>
          <Ionicons name="ellipsis-horizontal" size={13} color={colors.purple} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

function makeStyles(colors: Palette) {
  const dark = colors.scheme === "dark";
  const glassFill = withAlpha(dark ? "#0B1020" : "#FFFFFF", dark ? 0.62 : 0.7);
  const glassLine = withAlpha(dark ? "#FFFFFF" : colors.ink, dark ? 0.14 : 0.08);
  const cardFill = withAlpha(dark ? "#FFFFFF" : colors.ink, dark ? 0.06 : 0.04);
  const cardLine = withAlpha(dark ? "#FFFFFF" : colors.ink, dark ? 0.1 : 0.07);
  return StyleSheet.create({
    scrim: { backgroundColor: withAlpha("#000000", dark ? 0.38 : 0.18) },
    panel: {
      position: "absolute",
      left: 12,
      right: 12,
      borderRadius: 26,
      overflow: "hidden",
      paddingHorizontal: 14,
      paddingTop: 14,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
      zIndex: 20,
    },
    edge: { position: "absolute", top: 0, left: 24, right: 24, height: StyleSheet.hairlineWidth, backgroundColor: withAlpha(colors.purple, 0.55) },
    header: { flexDirection: "row", alignItems: "center", gap: 10 },
    headerText: { flex: 1, minWidth: 0, gap: 2 },
    eyebrow: { color: colors.muted, fontSize: 10, fontWeight: "700", letterSpacing: isRTL() ? 0 : 1.1 },
    title: { color: colors.ink, fontSize: 19, fontWeight: "700", letterSpacing: -0.2 },
    closeButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: cardFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardLine,
    },
    subtitle: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 8, marginBottom: 10 },
    list: { flex: 1 },
    listContent: { gap: 8, paddingBottom: 16 },
    card: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      padding: 12,
      borderRadius: 18,
      backgroundColor: cardFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardLine,
    },
    cardPressed: { opacity: 0.72 },
    pressed: { opacity: 0.7 },
    iconWrap: {
      width: 34,
      height: 34,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, dark ? 0.18 : 0.12),
    },
    cardBody: { flex: 1, minWidth: 0, gap: 3 },
    cardTitle: { color: colors.ink, fontSize: 15, fontWeight: "700" },
    cardText: { color: colors.muted, fontSize: 12.5, lineHeight: 17 },
    promptRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: 4 },
    promptText: { flex: 1, color: colors.ink, fontSize: 12.5, lineHeight: 17, fontStyle: "italic", opacity: 0.86 },
    tryPill: {
      alignSelf: "center",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: withAlpha(colors.purple, dark ? 0.2 : 0.12),
    },
    tryText: { color: colors.purple, fontSize: 11, fontWeight: "700", letterSpacing: 0.3 },
    footer: { color: colors.muted, fontSize: 11.5, lineHeight: 16, textAlign: "center", paddingHorizontal: 12, paddingTop: 4 },
    intro: {
      marginBottom: 8,
      borderRadius: 18,
      overflow: "hidden",
      padding: 12,
      gap: 10,
      backgroundColor: cardFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, dark ? 0.32 : 0.22),
    },
    introRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    introClose: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
    introActions: { flexDirection: "row", alignItems: "center", gap: 16, paddingStart: 44 },
    introPrimary: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: colors.purple,
    },
    introPrimaryText: { color: colors.mineInk, fontSize: 12.5, fontWeight: "700" },
    introSecondaryText: { color: colors.muted, fontSize: 12.5, fontWeight: "600" },
    chipsWrap: { gap: 6, marginTop: 8 },
    chipsLabel: { color: colors.muted, fontSize: 10, fontWeight: "700", letterSpacing: isRTL() ? 0 : 1.1, textTransform: "uppercase" },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: cardFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardLine,
      maxWidth: "100%",
    },
    chipMore: { borderColor: withAlpha(colors.purple, 0.4) },
    chipText: { color: colors.ink, fontSize: 12, fontWeight: "600", flexShrink: 1 },
  });
}
