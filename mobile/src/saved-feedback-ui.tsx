import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { BlurView } from "expo-blur";
import { subscribeSavedFeedback } from "./saved-feedback";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const VISIBLE_MS = 2200;

/** Mount once near the root. Fades a small glass pill in and out with timing only. */
export function SavedFeedbackHost({ bottom }: { bottom: number }) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme === "dark" ? "dark" : "light");
  const [text, setText] = useState("");
  const progress = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => subscribeSavedFeedback((next) => {
    setText(next);
    progress.value = withTiming(1, { duration: 220, easing: EASE });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { progress.value = withTiming(0, { duration: 320, easing: EASE }); }, VISIBLE_MS);
  }), [progress]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const style = useAnimatedStyle(() => ({ opacity: progress.value, transform: [{ translateY: (1 - progress.value) * 10 }] }));
  if (!text) return null;
  return (
    <View pointerEvents="none" style={[styles.host, { bottom }]}>
      <Animated.View accessibilityLiveRegion="polite" style={[styles.pill, { borderColor: glass.border }, style]}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden", borderRadius: 999 }]}>
          <GlassOrbs variant={1} />
          <BlurView pointerEvents="none" intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />
        </View>
        <Ionicons name="bookmark" size={14} color={colors.purple} />
        <Text style={[styles.text, { color: colors.ink }]} numberOfLines={2}>{text}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", left: 0, right: 0, alignItems: "center", zIndex: 50 },
  pill: {
    flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "88%",
    paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden",
  },
  text: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
});
