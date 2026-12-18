/**
 * Bespoke animated vector illustrations for each welcome-tour slide.
 * Built purely in code with react-native-svg + Reanimated timing curves (no springs, no wiggle).
 */
import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, G, Line, Path, Rect } from "react-native-svg";
import { useReduceMotion } from "./motion";
import type { WelcomeSlideKind } from "./welcome-tour-model";

const CALM_EASE = Easing.inOut(Easing.sin);
const ENTER_EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function WelcomeTourArt({
  kind,
  accent,
  accentSoft,
  ink,
  paper,
}: {
  kind: WelcomeSlideKind;
  accent: string;
  accentSoft: string;
  ink: string;
  paper: string;
}) {
  const reduceMotion = useReduceMotion();
  const breath = useSharedValue(0);
  const enter = useSharedValue(0);

  useEffect(() => {
    enter.value = 0;
    enter.value = withTiming(1, { duration: reduceMotion ? 120 : 480, easing: ENTER_EASE });
    if (reduceMotion) {
      breath.value = 0.5;
      return;
    }
    breath.value = 0;
    breath.value = withRepeat(withTiming(1, { duration: 2800, easing: CALM_EASE }), -1, true);
    return () => {
      cancelAnimation(breath);
      cancelAnimation(enter);
    };
  }, [kind, reduceMotion, breath, enter]);

  const stageStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 14 }],
  }));

  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + breath.value * 0.35,
    transform: [{ scale: 0.94 + breath.value * 0.08 }],
  }));

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -4 + breath.value * 8 }],
  }));

  return (
    <Animated.View style={[styles.wrap, stageStyle]}>
      <Animated.View style={[styles.halo, { backgroundColor: accentSoft }, haloStyle]} />
      <Animated.View style={floatStyle}>
        <Svg width={210} height={210} viewBox="0 0 210 210">
          {kind === "e2ee" && (
            <G>
              <Rect x="28" y="44" width="110" height="50" rx="20" fill={paper} stroke={accent} strokeWidth="2.5" />
              <Line x1="48" y1="64" x2="108" y2="64" stroke={ink} strokeOpacity="0.35" strokeWidth="4" strokeLinecap="round" />
              <Line x1="48" y1="78" x2="88" y2="78" stroke={ink} strokeOpacity="0.2" strokeWidth="4" strokeLinecap="round" />
              <Rect x="72" y="108" width="110" height="50" rx="20" fill={accent} />
              <Line x1="92" y1="128" x2="152" y2="128" stroke="#FFFFFF" strokeOpacity="0.9" strokeWidth="4" strokeLinecap="round" />
              <Line x1="92" y1="142" x2="132" y2="142" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="4" strokeLinecap="round" />
              <Circle cx="152" cy="56" r="24" fill={accent} />
              <Path d="M152 43 L163 48 V57 C163 64 158 69 152 71 C146 69 141 64 141 57 V48 Z" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinejoin="round" />
              <Path d="M147 57 L151 61 L158 53" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </G>
          )}
          {kind === "sophia" && (
            <G>
              <Circle cx="105" cy="105" r="70" fill="none" stroke={accent} strokeOpacity="0.28" strokeWidth="1.5" strokeDasharray="6 6" />
              <Circle cx="105" cy="105" r="48" fill={accentSoft} stroke={accent} strokeWidth="2.5" />
              <Circle cx="105" cy="96" r="18" fill={accent} />
              <Path d="M77 140 C83 123 127 123 133 140" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" />
              <Circle cx="164" cy="64" r="7" fill={accent} />
              <Circle cx="46" cy="144" r="5" fill={accent} fillOpacity="0.6" />
              <Path d="M52 70 Q62 60 72 70" fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
              <Path d="M142 146 Q152 136 162 146" fill="none" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
            </G>
          )}
          {kind === "glows" && (
            <G>
              <Rect x="44" y="34" width="122" height="146" rx="26" fill={paper} stroke={accent} strokeWidth="2.5" />
              <Rect x="58" y="48" width="94" height="8" rx="4" fill={accentSoft} />
              <Rect x="58" y="48" width="54" height="8" rx="4" fill={accent} />
              <Circle cx="105" cy="106" r="30" fill={accentSoft} />
              <Path d="M105 82 L111 99 L128 105 L111 111 L105 128 L99 111 L82 105 L99 99 Z" fill={accent} />
              <Rect x="64" y="148" width="82" height="16" rx="8" fill={accent} />
              <Line x1="80" y1="156" x2="130" y2="156" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
            </G>
          )}
          {kind === "moments" && (
            <G>
              <Rect x="28" y="42" width="154" height="126" rx="24" fill={paper} stroke={accent} strokeWidth="2.2" />
              <Path d="M48 136 C74 136 74 78 105 94 C132 108 138 68 162 72" fill="none" stroke={accent} strokeWidth="3.5" strokeLinecap="round" strokeDasharray="7 6" />
              <Circle cx="48" cy="136" r="10" fill={accent} />
              <Circle cx="105" cy="94" r="11" fill={paper} stroke={accent} strokeWidth="3.5" />
              <Circle cx="162" cy="72" r="12" fill={accent} />
              <Circle cx="162" cy="72" r="4" fill="#FFFFFF" />
            </G>
          )}
          {kind === "deals" && (
            <G>
              <Line x1="105" y1="48" x2="105" y2="156" stroke={accent} strokeWidth="3.5" strokeLinecap="round" />
              <Line x1="56" y1="76" x2="154" y2="76" stroke={accent} strokeWidth="3.5" strokeLinecap="round" />
              <Line x1="72" y1="156" x2="138" y2="156" stroke={accent} strokeWidth="4" strokeLinecap="round" />
              <Path d="M44 114 Q56 128 68 114 Z" fill={accentSoft} stroke={accent} strokeWidth="2.5" />
              <Line x1="56" y1="76" x2="46" y2="114" stroke={accent} strokeWidth="2" />
              <Line x1="56" y1="76" x2="66" y2="114" stroke={accent} strokeWidth="2" />
              <Path d="M142 114 Q154 128 166 114 Z" fill={accentSoft} stroke={accent} strokeWidth="2.5" />
              <Line x1="154" y1="76" x2="144" y2="114" stroke={accent} strokeWidth="2" />
              <Line x1="154" y1="76" x2="164" y2="114" stroke={accent} strokeWidth="2" />
              <Circle cx="105" cy="76" r="8" fill={accent} />
            </G>
          )}
          {kind === "horizon" && (
            <G>
              <Path d="M36 132 A69 69 0 0 1 174 132" fill={accentSoft} stroke={accent} strokeWidth="2.5" />
              <Circle cx="105" cy="112" r="24" fill={accent} />
              <Line x1="30" y1="132" x2="180" y2="132" stroke={accent} strokeWidth="3" strokeLinecap="round" />
              <Rect x="48" y="144" width="114" height="26" rx="13" fill={paper} stroke={accent} strokeWidth="2" />
              <Circle cx="68" cy="157" r="5" fill={accent} />
              <Line x1="82" y1="157" x2="144" y2="157" stroke={ink} strokeOpacity="0.4" strokeWidth="3.5" strokeLinecap="round" />
            </G>
          )}
          {kind === "people" && (
            <G>
              <Circle cx="105" cy="105" r="68" fill="none" stroke={accent} strokeOpacity="0.22" strokeWidth="2" />
              <Circle cx="105" cy="105" r="44" fill="none" stroke={accent} strokeOpacity="0.4" strokeWidth="2" />
              <Circle cx="105" cy="105" r="18" fill={accent} />
              <Circle cx="58" cy="74" r="13" fill={paper} stroke={accent} strokeWidth="2.5" />
              <Circle cx="154" cy="78" r="13" fill={paper} stroke={accent} strokeWidth="2.5" />
              <Circle cx="144" cy="148" r="13" fill={paper} stroke={accent} strokeWidth="2.5" />
              <Circle cx="66" cy="146" r="11" fill={paper} stroke={accent} strokeWidth="2.5" />
            </G>
          )}
          {kind === "ready" && (
            <G>
              <Circle cx="105" cy="105" r="64" fill={accentSoft} />
              <Circle cx="105" cy="105" r="44" fill={accent} />
              <Path d="M86 106 L99 119 L126 91" fill="none" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            </G>
          )}
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 224, height: 224, alignItems: "center", justifyContent: "center" },
  halo: { position: "absolute", width: 184, height: 184, borderRadius: 92 },
});
