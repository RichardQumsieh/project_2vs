import * as Battery from "expo-battery";
import React, { useEffect, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

const BLOBS = [
  { color: "rgba(124, 92, 255, 0.72)", size: 280, x: -80, y: -40, drift: 36 },
  { color: "rgba(34, 211, 238, 0.55)", size: 240, x: 180, y: 120, drift: -28 },
  { color: "rgba(244, 114, 182, 0.48)", size: 220, x: 40, y: 420, drift: 32 },
  { color: "rgba(129, 140, 248, 0.42)", size: 160, x: 140, y: 260, drift: -22 },
];

function Blob({ color, size, x, y, drift, calm }: { color: string; size: number; x: number; y: number; drift: number; calm: boolean }) {
  const shift = useSharedValue(0);
  useEffect(() => {
    if (calm) {
      shift.value = 0;
      return;
    }
    shift.value = withRepeat(withTiming(1, { duration: 14000, easing: Easing.inOut(Easing.sin) }), -1, true);
  }, [calm, shift]);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: x + shift.value * drift },
      { translateY: y + shift.value * drift * 0.6 },
      { scale: 1 + shift.value * 0.08 },
    ],
  }));
  return <Animated.View pointerEvents="none" style={[styles.blob, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]} />;
}

export function useCalmMotion() {
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    let live = true;
    const mark = (next: boolean) => {
      if (live && next) setCalm(true);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (live) setCalm(enabled);
    }).catch(() => undefined);
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      if (live) setCalm(enabled);
    });
    void Battery.getPowerStateAsync().then((state) => mark(Boolean(state.lowPowerMode))).catch(() => undefined);
    const power = Battery.addLowPowerModeListener(({ lowPowerMode }) => mark(lowPowerMode));
    return () => {
      live = false;
      motion.remove();
      power.remove();
    };
  }, []);
  return calm;
}

export function FloatingBackdrop({ calm }: { calm: boolean }) {
  return (
    <View pointerEvents="none" style={styles.fill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {BLOBS.map((blob) => <Blob key={blob.color} {...blob} calm={calm} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: "hidden", backgroundColor: "#070914" },
  blob: { position: "absolute" },
});
