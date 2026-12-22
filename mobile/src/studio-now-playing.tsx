import React, { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { t } from "./i18n";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function StudioNowPlaying({
  visible,
  title,
  artist,
  energy,
  bpm,
}: {
  visible: boolean;
  title: string;
  artist?: string;
  energy: number;
  bpm: number;
}) {
  const opacity = useSharedValue(0);
  const pulse = useSharedValue(0.35);
  useEffect(() => {
    opacity.value = withTiming(visible ? 1 : 0, { duration: 280, easing: EASE });
  }, [opacity, visible]);
  useEffect(() => {
    if (!visible) return;
    const beat = Math.max(280, Math.round(60000 / Math.max(48, bpm || 84)));
    const timer = setInterval(() => {
      pulse.value = withTiming(0.35 + Math.min(0.65, energy || 0.4), { duration: Math.round(beat * 0.42), easing: EASE });
      setTimeout(() => {
        pulse.value = withTiming(0.28, { duration: Math.round(beat * 0.5), easing: EASE });
      }, Math.round(beat * 0.42));
    }, beat);
    return () => clearInterval(timer);
  }, [bpm, energy, pulse, visible]);
  const wrap = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateY: (1 - opacity.value) * -8 }] }));
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.45 + pulse.value }] }));
  if (!visible && opacity.value === 0) return null;
  return (
    <Animated.View pointerEvents="none" style={[styles.wrap, wrap]}>
      <Text style={styles.kicker}>{t("studio.playingNow")}</Text>
      <Text style={styles.title} numberOfLines={1}>{title}</Text>
      {artist ? <Text style={styles.artist} numberOfLines={1}>{artist}</Text> : null}
      <View style={styles.bars}>
        {[0, 1, 2, 3, 4].map((index) => (
          <Animated.View key={index} style={[styles.bar, bar, { opacity: 0.45 + (index % 2) * 0.25 }]} />
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", top: 92, alignSelf: "center", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 18, backgroundColor: "rgba(10,8,12,0.42)", maxWidth: "78%", zIndex: 18 },
  kicker: { color: "rgba(247,241,230,0.72)", fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  title: { color: "#F7F1E6", fontSize: 15, fontWeight: "800", marginTop: 2 },
  artist: { color: "rgba(247,241,230,0.78)", fontSize: 12, marginTop: 1 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 3, height: 16, marginTop: 8 },
  bar: { width: 3, height: 14, borderRadius: 2, backgroundColor: "#F0C27A" },
});
