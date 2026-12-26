import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MOTION } from "./motion";
import { ChatGlassBackdrop, ChatHeaderInsetContext } from "./chat-glass";
import { t } from "./i18n";

export type DiveOrigin = { x: number; y: number; width: number; height: number };

const DIVE_EASE = Easing.bezier(0.22, 1, 0.36, 1);
const SURFACE_EASE = Easing.bezier(0.4, 0, 0.6, 1);

/** Shared progress of the dive: 0 = the list, 1 = inside the conversation. The list behind reads it too. */
export function useDiveProgress() {
  return useSharedValue(0);
}

/** The list behind recedes as the conversation comes forward. Transform + opacity only: no live blur. */
export function useDiveBackdropStyle(dive: SharedValue<number>) {
  return useAnimatedStyle(() => ({
    opacity: interpolate(dive.value, [0, 1], [1, 0.55], "clamp"),
    transform: [{ scale: interpolate(dive.value, [0, 1], [1, 1.06], "clamp") }],
  }));
}

/** A conversation that fails to render must never take the whole app down with it. */
export class ChatErrorBoundary extends React.Component<{ onClose: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[sophia-mobile] conversation failed to open", error instanceof Error ? error.message : error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.failed}>
        <Ionicons name="alert-circle-outline" size={28} color="#C4B0F0" />
        <Text style={styles.failedTitle}>{t("chatDive.thisConversationCouldnT")}</Text>
        <Text style={styles.failedCopy}>{t("chatDive.yourMessagesAreSafe")}</Text>
        <Pressable accessibilityRole="button" onPress={this.props.onClose} style={styles.failedButton}>
          <Text style={styles.failedButtonText}>{t("chatDive.backToChats")}</Text>
        </Pressable>
      </View>
    );
  }
}

type Props = {
  /** True while the conversation should be on screen. Flip to false to surface back to the list. */
  open: boolean;
  origin: DiveOrigin | null;
  background: string;
  dive: SharedValue<number>;
  header: React.ReactNode;
  children: React.ReactNode;
  onClosed: () => void;
  reduceMotion?: boolean;
};

/**
 * Opening a conversation: the tapped row swells into the screen (a plain card, shared-element
 * style), then the conversation scales up and fades in over it while the list recedes. Closing
 * reverses into the row. Only transforms and opacity animate, so it is cheap and safe on
 * every Android device. A watchdog guarantees the transition always settles, even if an
 * animation callback is dropped, so the overlay can never sit invisible over the app.
 */
export function ChatDive({ open, origin, background, dive, header, children, onClosed, reduceMotion = false }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [headerHeight, setHeaderHeight] = useState(insets.top + 58);
  const fallback = { x: width * 0.08, y: height * 0.42, width: width * 0.84, height: 76 };
  const originRef = useRef<DiveOrigin>(origin ?? fallback);
  if (origin) originRef.current = origin;
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const closedOnce = useRef(false);
  const closed = useRef(() => {
    if (closedOnce.current) return;
    closedOnce.current = true;
    onClosedRef.current();
  }).current;

  useEffect(() => {
    const duration = reduceMotion ? MOTION.fadeMs : open ? MOTION.diveMs : MOTION.surfaceMs;
    if (open) closedOnce.current = false;
    dive.value = withTiming(open ? 1 : 0, { duration, easing: open ? DIVE_EASE : SURFACE_EASE }, (finished) => {
      "worklet";
      if (finished && !open) scheduleOnRN(closed);
    });
    if (open) return;
    // Watchdog: surface even if the animation callback never arrives.
    const timer = setTimeout(() => { dive.value = 0; closed(); }, duration + 400);
    return () => clearTimeout(timer);
  }, [closed, dive, open, reduceMotion]);

  // Plain numbers for the worklets (no objects captured from refs).
  const fx = originRef.current.x;
  const fy = originRef.current.y;
  const fw = originRef.current.width;
  const fh = originRef.current.height;
  const ghostStyle = useAnimatedStyle(() => {
    const p = interpolate(dive.value, [0, 0.6], [0, 1], "clamp");
    const sx = interpolate(p, [0, 1], [Math.max(0.05, fw / width), 1]);
    const sy = interpolate(p, [0, 1], [Math.max(0.02, fh / height), 1]);
    const tx = interpolate(p, [0, 1], [fx + fw / 2 - width / 2, 0]);
    const ty = interpolate(p, [0, 1], [fy + fh / 2 - height / 2, 0]);
    return {
      opacity: reduceMotion ? 0 : interpolate(dive.value, [0, 0.06, 0.9, 1], [0, 1, 1, 0], "clamp"),
      transform: [{ translateX: tx }, { translateY: ty }, { scaleX: sx }, { scaleY: sy }],
    };
  });
  const contentStyle = useAnimatedStyle(() => {
    const p = interpolate(dive.value, [0.28, 1], [0, 1], "clamp");
    const oy = (fy + fh / 2 - height / 2) * (1 - p) * 0.3;
    return {
      opacity: reduceMotion ? dive.value : p,
      transform: reduceMotion ? [] : [{ translateY: oy }, { scale: interpolate(p, [0, 1], [0.92, 1]) }],
    };
  });
  // A static-colour dim stands in for blur: it reads as depth without any live blur pass.
  const dimStyle = useAnimatedStyle(() => ({ opacity: interpolate(dive.value, [0, 1], [0, 0.45], "clamp") }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? "auto" : "none"}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dim, dimStyle]} />
      <Animated.View pointerEvents="none" style={[styles.ghost, { width, height, backgroundColor: background }, ghostStyle]} />
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: background, paddingBottom: insets.bottom }, contentStyle]}>
        <View style={styles.fill}>
          <ChatHeaderInsetContext.Provider value={headerHeight}>
            <ChatErrorBoundary onClose={closed}>{children}</ChatErrorBoundary>
          </ChatHeaderInsetContext.Provider>
        </View>
        {/* Glass header floats over the conversation so messages scroll underneath it. */}
        <View
          onLayout={(event) => {
            const next = Math.round(event.nativeEvent.layout.height);
            if (next > 0) setHeaderHeight((current) => (current === next ? current : next));
          }}
          style={[styles.glassHeader, { paddingTop: insets.top }]}
        >
          <ChatGlassBackdrop edge="bottom" variant={0} />
          {header}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  glassHeader: { position: "absolute", top: 0, left: 0, right: 0, overflow: "hidden" },
  dim: { backgroundColor: "#000000" },
  ghost: { position: "absolute", left: 0, top: 0, borderRadius: 24 },
  failed: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 28 },
  failedTitle: { color: "#F4F1EA", fontSize: 17, fontWeight: "700", textAlign: "center" },
  failedCopy: { color: "#B7B1C2", fontSize: 13, textAlign: "center" },
  failedButton: { marginTop: 8, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 14, backgroundColor: "#6D55A5" },
  failedButtonText: { color: "#FFFFFF", fontWeight: "700" },
});
