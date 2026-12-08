import React, { useEffect } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

/**
 * Neon orbs drifting behind a call. Each is a feathered radial gradient (reads as heavily
 * blurred on every Android device) moved only by transforms on the UI thread, so the
 * drift costs no JS and no re-renders.
 */
const ORBS = [
  { color: "#22D3EE", size: 0.95, x: -0.25, y: -0.05, dx: 0.32, dy: 0.18, period: 7600, opacity: 0.55 },
  { color: "#A855F7", size: 1.05, x: 0.35, y: 0.18, dx: -0.3, dy: 0.22, period: 8800, opacity: 0.5 },
  { color: "#F472B6", size: 0.8, x: -0.1, y: 0.55, dx: 0.28, dy: -0.2, period: 6900, opacity: 0.42 },
  { color: "#3B82F6", size: 0.9, x: 0.42, y: 0.68, dx: -0.26, dy: -0.16, period: 9400, opacity: 0.46 },
  { color: "#34D399", size: 0.55, x: 0.12, y: 0.32, dx: 0.2, dy: 0.24, period: 7200, opacity: 0.3 },
];

function Orb({ color, size, x, y, dx, dy, period, opacity, width, height, calm }: (typeof ORBS)[number] & { width: number; height: number; calm: boolean }) {
  const t = useSharedValue(0);
  const breathe = useSharedValue(0);
  useEffect(() => {
    if (calm) { t.value = 0.5; breathe.value = 0.5; return; }
    t.value = withRepeat(withTiming(1, { duration: period, easing: Easing.inOut(Easing.sin) }), -1, true);
    breathe.value = withRepeat(withTiming(1, { duration: period * 0.55, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [breathe, calm, period, t]);
  const d = Math.round(width * size);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: width * (0.5 + x + dx * t.value) - d / 2 },
      { translateY: height * (y + dy * Math.sin(t.value * Math.PI)) - d / 2 },
      { scale: 0.88 + breathe.value * 0.24 },
    ],
    opacity: 0.75 + breathe.value * 0.25,
  }));
  const id = `orb-${color.slice(1)}`;
  return (
    <Animated.View pointerEvents="none" style={[styles.orb, { width: d, height: d }, style]}>
      <Svg width={d} height={d}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="0.3" stopColor={color} stopOpacity={opacity * 0.7} />
            <Stop offset="0.65" stopColor={color} stopOpacity={opacity * 0.22} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={d / 2} cy={d / 2} r={d / 2} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

export function NeonOrbs({ calm = false, count = ORBS.length }: { calm?: boolean; count?: number }) {
  const { width, height } = useWindowDimensions();
  return (
    <View pointerEvents="none" style={styles.fill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {ORBS.slice(0, count).map((orb) => <Orb key={orb.color} {...orb} width={width} height={height} calm={calm} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: "hidden", backgroundColor: "#05060F" },
  orb: { position: "absolute", left: 0, top: 0 },
});
