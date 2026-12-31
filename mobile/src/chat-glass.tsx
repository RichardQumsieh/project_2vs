import { BlurView } from "expo-blur";
import React, { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";

/**
 * Height of the glass chat header (including the status-bar inset) that floats over the
 * conversation. 0 when the thread is not under that header (e.g. the mini chat window).
 */
export const ChatHeaderInsetContext = createContext(0);

export function useChatHeaderInset() {
  return useContext(ChatHeaderInsetContext);
}

/** Scheme-aware glass tokens for the chat header, composer and floating music control. */
export function chatGlassTokens(scheme: "light" | "dark") {
  const dark = scheme === "dark";
  return {
    dark,
    intensity: dark ? 44 : 56,
    tint: dark ? "rgba(18, 16, 28, 0.58)" : "rgba(255, 255, 255, 0.62)",
    border: dark ? "rgba(255, 255, 255, 0.14)" : "rgba(39, 36, 51, 0.10)",
  };
}

const ORB_EASE = Easing.inOut(Easing.sin);

function SoftOrb({ id, color, size, opacity, style }: { id: string; color: string; size: number; opacity: number; style?: object }) {
  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", width: size, height: size }, style]}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="0.45" stopColor={color} stopOpacity={opacity * 0.55} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

/**
 * Two soft, accent-tinted circles that drift slowly behind the glass blur, so the surface
 * feels alive. Feathered radial gradients read as heavily blurred on every Android device.
 * Driven by Reanimated shared values on the UI thread (no per-frame JS), withTiming only,
 * and still when the user prefers reduced motion.
 */
export const GlassOrbs = React.memo(function GlassOrbs({ variant = 0 }: { variant?: 0 | 1 }) {
  const colors = useColors();
  const dark = colors.scheme === "dark";
  const reduceMotion = useReduceMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const drift = useSharedValue(0.5);
  // Pause the drift while the app is in the background; it resumes from where it stopped.
  const started = useRef(false);
  const [foreground, setForeground] = useState(() => AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setForeground(state !== "background"));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(drift);
      drift.value = withTiming(0.5, { duration: 300 });
      return;
    }
    if (!foreground) {
      // Hold the current position instead of animating unseen.
      cancelAnimation(drift);
      return;
    }
    if (!started.current) {
      // First start behaves exactly as before.
      started.current = true;
      drift.value = 0;
    }
    drift.value = withRepeat(withTiming(1, { duration: variant === 0 ? 9000 : 11000, easing: ORB_EASE }), -1, true);
    return () => cancelAnimation(drift);
  }, [drift, reduceMotion, variant, foreground]);

  const first = useAnimatedStyle(() => ({
    transform: [
      { translateX: (drift.value - 0.5) * 64 },
      { translateY: (drift.value - 0.5) * 12 },
      { scale: 1 + drift.value * 0.14 },
    ],
  }));
  const second = useAnimatedStyle(() => ({
    transform: [
      { translateX: (0.5 - drift.value) * 56 },
      { translateY: (0.5 - drift.value) * 10 },
      { scale: 1.12 - drift.value * 0.12 },
    ],
  }));

  const accent = colors.purple;
  // Low opacity so text on the glass keeps its contrast in both schemes.
  const a1 = dark ? 0.34 : 0.22;
  const a2 = dark ? 0.24 : 0.16;
  const secondColor = dark ? "#67E8F9" : "#8B7BD8";
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SoftOrb
        id={`glassOrbA${uid}`}
        color={accent}
        size={190}
        opacity={a1}
        style={[variant === 0 ? { left: -50, top: -80 } : { right: -40, top: -76 }, first]}
      />
      <SoftOrb
        id={`glassOrbB${uid}`}
        color={secondColor}
        size={160}
        opacity={a2}
        style={[variant === 0 ? { right: 10, bottom: -90 } : { left: 0, bottom: -86 }, second]}
      />
    </View>
  );
});

/**
 * Glass backdrop: drifting orbs, then blur, then a translucent tint and a hairline edge.
 * Put it as the first child of an overflow-hidden bar.
 */
export function ChatGlassBackdrop({ edge, variant = 0, orbs = true }: { edge: "top" | "bottom" | "all" | "none"; variant?: 0 | 1; orbs?: boolean }) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme === "dark" ? "dark" : "light");
  const edgeStyle: StyleProp<ViewStyle> = edge === "bottom"
    ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: glass.border }
    : edge === "top"
      ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: glass.border }
      : edge === "all"
        ? { borderWidth: StyleSheet.hairlineWidth, borderColor: glass.border, borderRadius: 999 }
        : null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }, edge === "all" ? { borderRadius: 999 } : null, edgeStyle]}>
      {orbs ? <GlassOrbs variant={variant} /> : null}
      <BlurView
        pointerEvents="none"
        intensity={glass.intensity}
        tint={glass.dark ? "dark" : "light"}
        style={StyleSheet.absoluteFill}
      />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />
    </View>
  );
}
