import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo } from "react";
import { I18nManager, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, SlideInDown, SlideOutDown, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { studioMoreControls, type StudioControlId, type StudioStatusKind } from "./studio-rail-model";
import { useColors, type Palette } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export type StudioMoreActions = {
  saved?: () => void;
  dailyYou?: () => void;
  myFiles?: () => void;
  search: () => void;
  toggleAuto: () => void;
  money: () => void;
};

type Row = {
  id: StudioControlId;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint?: string;
  on?: boolean;
  toggle?: boolean;
  run: () => void;
};

/** Bottom sheet listing the studio controls that no longer sit on the left rail. */
export function StudioMoreSheet({
  visible,
  automatic,
  autoLabel,
  actions,
  onClose,
}: {
  visible: boolean;
  automatic: boolean;
  autoLabel: string;
  actions: StudioMoreActions;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (!visible) return null;
  const tint = colors.scheme === "dark" ? "dark" : "light";

  const all: Record<string, Row> = {
    search: { id: "search", icon: "search-outline", label: t("studioMore.search"), hint: t("studioMore.searchHint"), run: actions.search },
    saved: { id: "saved", icon: "bookmark-outline", label: t("studioMore.saved"), hint: t("studioMore.savedHint"), run: actions.saved ?? (() => undefined) },
    dailyYou: { id: "dailyYou", icon: "sunny-outline", label: t("studioMore.dailyYou"), hint: t("studioMore.dailyYouHint"), run: actions.dailyYou ?? (() => undefined) },
    myFiles: { id: "myFiles", icon: "folder-open-outline", label: t("studioMore.myFiles"), hint: t("studioMore.myFilesHint"), run: actions.myFiles ?? (() => undefined) },
    auto: { id: "auto", icon: "body-outline", label: t("studioMore.auto"), hint: autoLabel, on: automatic, toggle: true, run: actions.toggleAuto },
    money: { id: "money", icon: "wallet-outline", label: t("studioMore.money"), hint: t("studioMore.moneyHint"), run: actions.money },
  };
  const rows = studioMoreControls({
    saved: Boolean(actions.saved),
    dailyYou: Boolean(actions.dailyYou),
    myFiles: Boolean(actions.myFiles),
  }).map((id) => all[id]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} style={StyleSheet.absoluteFill}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("studioMore.close")} onPress={onClose} style={styles.scrim} />
      </Animated.View>
      <Animated.View
        entering={SlideInDown.duration(260).easing(EASE)}
        exiting={SlideOutDown.duration(180).easing(EASE)}
        accessibilityViewIsModal
        style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}
      >
        <BlurView pointerEvents="none" intensity={56} tint={tint} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.sheetFill]}>
          <GlassOrbs />
        </View>
        <View style={styles.grip} />
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{t("studioMore.title")}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("studioMore.close")}
            hitSlop={8}
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={18} color={colors.ink} />
          </Pressable>
        </View>
        <ScrollView bounces={false} contentContainerStyle={styles.list}>
          {rows.map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole={row.toggle ? "switch" : "button"}
              accessibilityLabel={row.label}
              accessibilityHint={row.hint}
              accessibilityState={row.toggle ? { checked: Boolean(row.on) } : undefined}
              onPress={() => {
                if (!row.toggle) onClose();
                row.run();
              }}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={[styles.rowIcon, row.on && styles.rowIconOn]}>
                <Ionicons name={row.icon} size={19} color={colors.purple} />
              </View>
              <View style={styles.rowBody}>
                <Text numberOfLines={1} style={styles.rowLabel}>{row.label}</Text>
                {row.hint ? <Text numberOfLines={1} style={styles.rowHint}>{row.hint}</Text> : null}
              </View>
              {row.toggle ? (
                <View style={[styles.switchTrack, row.on && styles.switchTrackOn]}>
                  <View style={[styles.switchThumb, row.on && styles.switchThumbOn]} />
                </View>
              ) : (
                <Ionicons name={I18nManager.isRTL ? "chevron-back" : "chevron-forward"} size={16} color={colors.muted} />
              )}
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

/** Three dots that fade in sequence while she thinks. Timing only, no springs. */
function ThinkingDots({ color }: { color: string }) {
  return (
    <View style={dotStyles.row}>
      {[0, 1, 2].map((index) => <ThinkingDot key={index} index={index} color={color} />)}
    </View>
  );
}

function ThinkingDot({ index, color }: { index: number; color: string }) {
  const progress = useSharedValue(0.35);
  useEffect(() => {
    progress.value = withTiming(0.35, { duration: index * 160 });
    const timer = setTimeout(() => {
      progress.value = withRepeat(withTiming(1, { duration: 520, easing: Easing.inOut(Easing.quad) }), -1, true);
    }, index * 160);
    return () => clearTimeout(timer);
  }, [index, progress]);
  const style = useAnimatedStyle(() => ({ opacity: progress.value }));
  return <Animated.View style={[dotStyles.dot, { backgroundColor: color }, style]} />;
}

const dotStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 3 },
  dot: { width: 5, height: 5, borderRadius: 2.5 },
});

/**
 * Status line under the studio top bar: her name plus a clear state
 * (Listening, Thinking…, Speaking…). Sits on its own line so it is never squeezed.
 */
export const StudioStatusPill = React.memo(function StudioStatusPill({
  name,
  status,
  kind,
  top,
}: {
  name: string;
  status: string;
  kind: StudioStatusKind;
  top: number;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const thinking = kind === "thinking";
  const dotColor = thinking ? colors.amber : kind === "speaking" ? colors.purple : colors.green;
  return (
    <View pointerEvents="none" style={[styles.statusWrap, { top }]}>
      <Animated.View
        key={kind}
        entering={FadeIn.duration(180)}
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${name}, ${status}`}
        style={[styles.statusPill, thinking && styles.statusPillThinking]}
      >
        <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
        {thinking ? <ThinkingDots color={colors.amber} /> : <View style={[styles.statusDot, { backgroundColor: dotColor }]} />}
        <Text numberOfLines={1} style={styles.statusName}>{name}</Text>
        <Text style={styles.statusSep}>·</Text>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.statusText, thinking && { color: colors.amber }]}>{status}</Text>
      </Animated.View>
    </View>
  );
});

function makeStyles(colors: Palette) {
  const dark = colors.scheme === "dark";
  const glassFill = withAlpha(dark ? "#0B1020" : "#FFFFFF", dark ? 0.55 : 0.62);
  const glassLine = withAlpha(dark ? "#FFFFFF" : colors.ink, dark ? 0.14 : 0.08);
  return StyleSheet.create({
    scrim: { ...StyleSheet.absoluteFill, backgroundColor: withAlpha("#000000", dark ? 0.42 : 0.22) },
    sheet: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
      backgroundColor: glassFill,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    sheetFill: { opacity: 0.9 },
    grip: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: withAlpha(colors.muted, 0.45), marginBottom: 10 },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
    title: { color: colors.ink, fontSize: 17, fontWeight: "700", letterSpacing: 0.2 },
    close: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(dark ? "#FFFFFF" : colors.ink, dark ? 0.08 : 0.05),
    },
    list: { gap: 6, paddingBottom: 4 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 18,
      backgroundColor: withAlpha(dark ? "#FFFFFF" : colors.ink, dark ? 0.06 : 0.04),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    rowPressed: { opacity: 0.75 },
    rowIcon: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.purple, 0.14),
    },
    rowIconOn: { backgroundColor: withAlpha(colors.purple, 0.26) },
    rowBody: { flex: 1, minWidth: 0 },
    rowLabel: { color: colors.ink, fontSize: 15, fontWeight: "600" },
    rowHint: { color: colors.muted, fontSize: 12, marginTop: 1 },
    switchTrack: {
      width: 44,
      height: 26,
      borderRadius: 13,
      padding: 3,
      justifyContent: "center",
      backgroundColor: withAlpha(colors.muted, 0.35),
    },
    switchTrackOn: { backgroundColor: colors.purple },
    switchThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: "#FFFFFF" },
    switchThumbOn: { alignSelf: "flex-end" },
    pressed: { opacity: 0.75 },
    statusWrap: { position: "absolute", left: 64, right: 64, alignItems: "center", zIndex: 2 },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      maxWidth: "100%",
      height: 30,
      paddingHorizontal: 12,
      borderRadius: 15,
      overflow: "hidden",
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    statusPillThinking: { borderColor: withAlpha(colors.amber, 0.55) },
    statusDot: { width: 7, height: 7, borderRadius: 3.5 },
    statusName: { color: colors.ink, fontSize: 12.5, fontWeight: "700", flexShrink: 0 },
    statusSep: { color: colors.muted, fontSize: 12.5 },
    statusText: { color: colors.muted, fontSize: 12.5, fontWeight: "600", flexShrink: 1 },
  });
}
