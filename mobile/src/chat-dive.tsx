import { BlurTargetView, BlurView } from "expo-blur";
import React, { useEffect, useRef, useState, type ComponentRef } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { Easing, interpolate, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MOTION } from "./motion";

export type BlurTargetRef = React.RefObject<ComponentRef<typeof View> | null>;
export type DiveOrigin = { x: number; y: number; width: number; height: number };

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);
const DIVE_EASE = Easing.bezier(0.22, 1, 0.36, 1);
const SURFACE_EASE = Easing.bezier(0.4, 0, 0.6, 1);

/** Shared progress of the dive: 0 = the list, 1 = inside the conversation. The list behind reads it too. */
export function useDiveProgress() {
  return useSharedValue(0);
}

/** Style for whatever sits behind the conversation: it rushes past and goes soft, like falling into a memory. */
export function useDiveBackdropStyle(dive: SharedValue<number>) {
  return useAnimatedStyle(() => ({
    opacity: interpolate(dive.value, [0, 1], [1, 0.25]),
    transform: [{ scale: interpolate(dive.value, [0, 1], [1, 1.09]) }],
  }));
}

type Props = {
  /** True while the conversation should be on screen. Flip to false to surface back to the list. */
  open: boolean;
  origin: DiveOrigin | null;
  background: string;
  dive: SharedValue<number>;
  /** The list behind, so Android can blur it as we fall past. */
  backdropTarget?: BlurTargetRef;
  header: React.ReactNode;
  children: React.ReactNode;
  onClosed: () => void;
  reduceMotion?: boolean;
};

/**
 * Opening a conversation is a dive: the tapped row swells into the screen, the conversation
 * comes up through a blur that clears, and the list behind rushes past. Closing reverses it
 * back into the row it came from.
 */
export function ChatDive({ open, origin, background, dive, backdropTarget, header, children, onClosed, reduceMotion = false }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const contentTarget = useRef<ComponentRef<typeof View> | null>(null);
  const [transitioning, setTransitioning] = useState(true);
  const originRef = useRef<DiveOrigin>(origin ?? { x: width * 0.08, y: height * 0.42, width: width * 0.84, height: 76 });
  if (origin) originRef.current = origin;
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const closed = useRef(() => onClosedRef.current()).current;

  useEffect(() => {
    setTransitioning(true);
    const finish = (finished?: boolean) => {
      "worklet";
      if (!finished) return;
      if (open) scheduleOnRN(setTransitioning, false);
      else scheduleOnRN(closed);
    };
    dive.value = withTiming(open ? 1 : 0, {
      duration: reduceMotion ? MOTION.fadeMs : open ? MOTION.diveMs : MOTION.surfaceMs,
      easing: open ? DIVE_EASE : SURFACE_EASE,
    }, finish);
  }, [closed, dive, open, reduceMotion]);

  const from = originRef.current;
  // The row grows into the screen as a plain card (no children), so non-uniform scale costs nothing.
  const ghostStyle = useAnimatedStyle(() => {
    const p = interpolate(dive.value, [0, 0.62], [0, 1], "clamp");
    const sx = interpolate(p, [0, 1], [Math.max(0.05, from.width / width), 1]);
    const sy = interpolate(p, [0, 1], [Math.max(0.02, from.height / height), 1]);
    const cx = interpolate(p, [0, 1], [from.x + from.width / 2 - width / 2, 0]);
    const cy = interpolate(p, [0, 1], [from.y + from.height / 2 - height / 2, 0]);
    return {
      opacity: reduceMotion ? 0 : interpolate(dive.value, [0, 0.08, 0.85, 1], [0, 1, 1, 0]),
      borderRadius: interpolate(p, [0, 1], [22, 0]),
      transform: [{ translateX: cx }, { translateY: cy }, { scaleX: sx }, { scaleY: sy }],
    };
  });
  const contentStyle = useAnimatedStyle(() => {
    const p = interpolate(dive.value, [0.3, 1], [0, 1], "clamp");
    const oy = (from.y + from.height / 2 - height / 2) * (1 - p) * 0.35;
    return {
      opacity: reduceMotion ? dive.value : p,
      transform: reduceMotion ? [] : [{ translateY: oy }, { scale: interpolate(p, [0, 1], [0.9, 1]) }],
    };
  });
  const contentBlur = useAnimatedProps(() => ({ intensity: interpolate(dive.value, [0.3, 0.92], [70, 0], "clamp") }));
  const backdropBlur = useAnimatedProps(() => ({ intensity: interpolate(dive.value, [0, 0.7], [0, 55], "clamp") }));

  const showBlur = transitioning && !reduceMotion;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? "auto" : "none"}>
      {showBlur && backdropTarget ? (
        <AnimatedBlurView pointerEvents="none" tint="dark" blurTarget={backdropTarget} blurMethod="dimezisBlurViewSdk31Plus" animatedProps={backdropBlur} style={StyleSheet.absoluteFill} />
      ) : null}
      <Animated.View pointerEvents="none" style={[styles.ghost, { width, height, backgroundColor: background }, ghostStyle]} />
      <Animated.View style={[StyleSheet.absoluteFill, contentStyle]}>
        <BlurTargetView ref={contentTarget} style={[styles.fill, { backgroundColor: background, paddingBottom: insets.bottom }]}>
          <View style={{ paddingTop: insets.top, backgroundColor: background }}>{header}</View>
          <View style={styles.fill}>{children}</View>
        </BlurTargetView>
        {showBlur ? (
          <AnimatedBlurView pointerEvents="none" tint="default" blurTarget={contentTarget} blurMethod="dimezisBlurViewSdk31Plus" animatedProps={contentBlur} style={StyleSheet.absoluteFill} />
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  ghost: { position: "absolute", left: 0, top: 0 },
});
