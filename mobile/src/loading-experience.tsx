import React, { useEffect, useState } from "react";
import { Image, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useInAppAiIcon } from "./app-icons";
import Svg, { Defs, G, LinearGradient, Mask, Path, Stop, Text as SvgText } from "react-native-svg";
import { liquidEdgePath } from "./liquid-path";
import { t } from "./i18n";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const WORD = "Sophia";
export const SPLASH_BACKGROUND = "#05060F";

/**
 * The launch screen: only the word "Sophia", filled from left to right by neon liquid with a
 * wavy, sloshing edge and a soft glow. It matches the plain dark native splash, so the hand-off
 * is seamless.
 */
export function LoadingExperience() {
  const { width } = useWindowDimensions();
  const w = Math.min(width * 0.82, 420);
  const h = w * 0.36;
  const fontSize = h * 0.78;
  // The user's AI icon, when they chose to show it inside Sophia; otherwise the plain word mark.
  const aiIcon = useInAppAiIcon();
  const [aiIconFailed, setAiIconFailed] = useState(false);
  const showAiIcon = !!aiIcon && !aiIconFailed;
  const iconIn = useSharedValue(0);
  const iconSize = Math.min(width * 0.26, 112);
  const level = useSharedValue(0);
  const phase = useSharedValue(0);

  useEffect(() => {
    level.value = withTiming(1, { duration: 2400, easing: Easing.bezier(0.45, 0, 0.25, 1) });
    phase.value = withRepeat(withTiming(Math.PI * 2, { duration: 1400, easing: Easing.linear }), -1, false);
  }, [level, phase]);

  useEffect(() => {
    iconIn.value = withTiming(showAiIcon ? 1 : 0, { duration: 520, easing: Easing.bezier(0.22, 1, 0.36, 1) });
  }, [showAiIcon, iconIn]);
  const iconStyle = useAnimatedStyle(() => ({
    opacity: iconIn.value,
    transform: [{ translateY: (1 - iconIn.value) * 8 }, { scale: 0.96 + iconIn.value * 0.04 }],
  }));

  const liquid = useAnimatedProps(() => ({ d: liquidEdgePath(w, h, level.value, phase.value) }));
  const text = (fill: string, stroke?: string, strokeWidth?: number, opacity = 1) => (
    <SvgText x={w / 2} y={h * 0.76} textAnchor="middle" fontSize={fontSize} fontFamily="serif" fontWeight="700" fontStyle="italic" fill={fill} stroke={stroke} strokeWidth={strokeWidth} opacity={opacity}>{WORD}</SvgText>
  );

  return (
    <View style={styles.screen} accessible accessibilityRole="progressbar" accessibilityLabel={t("loadingExperience.sophiaIsLoading")}>
      {showAiIcon ? (
        <Animated.View style={[styles.aiIconFrame, { width: iconSize, height: iconSize, borderRadius: iconSize * 0.26, marginBottom: iconSize * 0.22 }, iconStyle]}>
          <Image
            source={{ uri: aiIcon! }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            onError={() => setAiIconFailed(true)}
            accessibilityIgnoresInvertColors
          />
        </Animated.View>
      ) : null}
      <Svg width={w} height={h}>
        <Defs>
          <LinearGradient id="neon" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#22D3EE" />
            <Stop offset="0.5" stopColor="#A855F7" />
            <Stop offset="1" stopColor="#F472B6" />
          </LinearGradient>
          <Mask id="word" x="0" y="0" width={w} height={h} maskUnits="userSpaceOnUse">
            {text("#FFFFFF")}
          </Mask>
        </Defs>
        {/* Glow halo around the letters, brighter as they fill. */}
        <G opacity={0.35}>{text("none", "#67E8F9", 10, 0.18)}{text("none", "#A855F7", 5, 0.35)}</G>
        {/* The empty glass of the letters. */}
        {text("rgba(255,255,255,0.04)", "rgba(165,243,252,0.45)", 1.2)}
        {/* The liquid, clipped to the letters. */}
        <G mask="url(#word)">
          <AnimatedPath animatedProps={liquid} fill="url(#neon)" />
        </G>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: SPLASH_BACKGROUND, alignItems: "center", justifyContent: "center" },
  aiIconFrame: {
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: "rgba(165,243,252,0.35)",
    backgroundColor: "rgba(255,255,255,0.04)",
  },
});
