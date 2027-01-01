import React, { useEffect, useLayoutEffect } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dirIcon, isRTL, t } from "./i18n";
import { musicSheetOffset } from "./music-studio-navigation";
import { useColors } from "./theme";

const SHEET_FRACTION = 0.7;
const LIFT_MS = 220;
const LIFT_EASING = Easing.bezier(0.22, 1, 0.36, 1);

/**
 * Where a bottom sheet sits while the keyboard is open: lifted by the keyboard height, and
 * never taller than the space left above the keyboard (below the status bar).
 */
export function studioSheetKeyboardFrame(input: {
  windowHeight: number;
  keyboardHeight: number;
  insetTop: number;
}): { bottom: number; height: number } {
  const keyboard = Math.max(0, input.keyboardHeight);
  const resting = input.windowHeight * SHEET_FRACTION;
  if (keyboard <= 0) return { bottom: 0, height: resting };
  const room = input.windowHeight - keyboard - Math.max(input.insetTop, 12) - 8;
  return { bottom: keyboard, height: Math.max(220, Math.min(resting, room)) };
}

export function StudioGlassSheet({
  visible,
  title,
  onClose,
  onBack,
  backLabel,
  transition,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** When set, shows a back arrow that returns to the screen this sheet was opened from (e.g. the queue). */
  onBack?: () => void;
  backLabel?: string;
  /** Horizontal transition when moving between Now playing and the queue. */
  transition?: "forward" | "backward";
  children: React.ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const frame = studioSheetKeyboardFrame({ windowHeight, keyboardHeight, insetTop: insets.top });
  const bottom = useSharedValue(frame.bottom);
  const height = useSharedValue(frame.height);

  useEffect(() => {
    bottom.value = withTiming(frame.bottom, { duration: LIFT_MS, easing: LIFT_EASING });
    height.value = withTiming(frame.height, { duration: LIFT_MS, easing: LIFT_EASING });
  }, [frame.bottom, frame.height, bottom, height]);

  const lift = useAnimatedStyle(() => ({ bottom: bottom.value, height: height.value }));
  const progress = useSharedValue(1);
  const offset = transition ? musicSheetOffset(transition, isRTL()) : 0;
  useLayoutEffect(() => {
    if (!visible || !transition) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, { duration: 220, easing: LIFT_EASING });
  }, [visible, transition, progress]);
  const slide = useAnimatedStyle(() => ({
    opacity: 0.35 + progress.value * 0.65,
    transform: [{ translateX: (1 - progress.value) * offset }],
  }));

  if (!visible) return null;
  const dark = colors.scheme === "dark";
  const keyboardOpen = frame.bottom > 0;
  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Pressable style={styles.scrim} onPress={onClose} />
      <Animated.View
        style={[
          styles.sheet,
          { paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 12), borderColor: dark ? "rgba(255,255,255,0.16)" : "rgba(20,16,24,0.12)" },
          lift,
        ]}
      >
        <BlurView intensity={42} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <View style={[styles.glass, { backgroundColor: dark ? "rgba(12,10,16,0.42)" : "rgba(255,255,255,0.46)" }]} />
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {onBack ? (
              <Pressable
                onPress={onBack}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={backLabel ?? t("studio.backToQueue")}
                style={[styles.backBtn, { borderColor: dark ? "rgba(255,255,255,0.16)" : "rgba(20,16,24,0.12)", backgroundColor: dark ? "rgba(255,255,255,0.08)" : "rgba(20,16,24,0.05)" }]}
              >
                <Ionicons name={dirIcon("chevron-back")} size={18} color={colors.ink} />
              </Pressable>
            ) : null}
            <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>{title}</Text>
          </View>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel={t("ambient.close")}>
            <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.close")}</Text>
          </Pressable>
        </View>
        {transition ? (
          <Animated.View style={[styles.body, slide]}>{children}</Animated.View>
        ) : <View style={styles.body}>{children}</View>}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, justifyContent: "flex-end", zIndex: 40, elevation: 40 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(6,5,8,0.18)" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: "hidden", borderWidth: 1 },
  glass: { ...StyleSheet.absoluteFill },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1 },
  backBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  title: { fontWeight: "800", fontSize: 16, flexShrink: 1 },
  body: { flex: 1, paddingHorizontal: 4 },
});
