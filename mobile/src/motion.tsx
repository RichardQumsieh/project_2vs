import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import { playUi, type UiSound } from "./sounds";
import { AccessibilityInfo, Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming, type WithSpringConfig } from "react-native-reanimated";

/**
 * One motion language for the whole app. Durations and springs live here so every
 * screen, sheet, button and list moves with the same weight.
 */
export const MOTION = {
  /** Press feedback: quick in, soft settle out. */
  pressIn: { duration: 90 },
  pressOut: { damping: 16, stiffness: 320, mass: 0.6 } satisfies WithSpringConfig,
  /** Release of a press without a theme vibe: timing, never past 1. */
  pressOutMs: 170,
  /** Screen pushes, tab changes and sheets. */
  screen: { damping: 22, stiffness: 210, mass: 0.9 } satisfies WithSpringConfig,
  /** The book page turn between Sophia and chats. Heavier, like paper. */
  page: { damping: 24, stiffness: 150, mass: 1, overshootClamping: true } satisfies WithSpringConfig,
  /** Diving into (and surfacing from) a conversation. */
  diveMs: 460,
  surfaceMs: 340,
  fadeMs: 220,
} as const;

type MotionVibe = { durationScale: number; spring: WithSpringConfig; pressedScale: number };
let motionVibe: MotionVibe | null = null;
/** The active theme's motion personality (calm, smooth, bouncy, snappy). Null keeps the default feel. */
export function setMotionVibe(next: MotionVibe | null) {
  motionVibe = next;
}
export function currentMotionVibe() {
  return motionVibe;
}

/** True when the user asked the OS to reduce motion. Animations shorten to fades. */
export function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (live) setReduce(value); }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => { if (live) setReduce(value); });
    return () => { live = false; sub.remove(); };
  }, []);
  return reduce;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type PressableScaleProps = Omit<PressableProps, "style"> & {
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  /** How far the control sinks while held. 0.96 for rows, 0.9 for round buttons. */
  pressedScale?: number;
  haptic?: boolean;
  /** Toy-like press sound (respects the Sounds setting and silent mode). Defaults to a soft pop; false for none. */
  sound?: UiSound | false;
};

/**
 * A Pressable that sinks under the finger and eases back, so no tap in the app is a cut.
 * Drop-in for Pressable: same props, including the `({ pressed }) => style` form.
 */
export function PressableScale({ pressedScale, haptic = false, sound = "tap", style, onPressIn, onPressOut, onPress, children, ...rest }: PressableScaleProps) {
  const scale = useSharedValue(1);
  const [pressed, setPressed] = useState(false);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const resolved = typeof style === "function" ? style({ pressed }) : style;
  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(event) => {
        setPressed(true);
        scale.value = withTiming(pressedScale ?? motionVibe?.pressedScale ?? 0.95, motionVibe ? { duration: Math.round(MOTION.pressIn.duration * motionVibe.durationScale) } : MOTION.pressIn);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        // Default release is a short ease-out (no spring, so nothing wobbles); a theme with a "bouncy" vibe opts in.
        scale.value = motionVibe?.spring ? withSpring(1, motionVibe.spring) : withTiming(1, { duration: MOTION.pressOutMs, easing: Easing.out(Easing.cubic) });
        onPressOut?.(event);
      }}
      onPress={(event) => {
        if (haptic) void Haptics.selectionAsync().catch(() => undefined);
        if (sound) playUi(sound);
        onPress?.(event);
      }}
      style={[resolved, animated]}
    >
      {children}
    </AnimatedPressable>
  );
}
