import * as Battery from "expo-battery";
import React, { useEffect, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

/**
 * Soft glows, not discs. Android release builds have no reliable view blur, so each
 * orb is an SVG radial gradient whose stops feather to zero: it looks heavily blurred
 * on every device, sits under the content, and never forms a hard edge over text.
 */
const BLOBS = [
  { color: "#7C5CFF", opacity: 0.34, size: 420, x: -170, y: -140, drift: 36 },
  { color: "#22D3EE", opacity: 0.26, size: 360, x: 120, y: 40, drift: -28 },
  { color: "#F472B6", opacity: 0.22, size: 380, x: -60, y: 330, drift: 32 },
  { color: "#818CF8", opacity: 0.2, size: 280, x: 110, y: 200, drift: -22 },
];

function Blob({ color, opacity, size, x, y, drift, calm }: { color: string; opacity: number; size: number; x: number; y: number; drift: number; calm: boolean }) {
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
  const id = `glow-${color.slice(1)}`;
  return (
    <Animated.View pointerEvents="none" style={[styles.blob, { width: size, height: size }, style]}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="0.35" stopColor={color} stopOpacity={opacity * 0.6} />
            <Stop offset="0.7" stopColor={color} stopOpacity={opacity * 0.18} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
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
