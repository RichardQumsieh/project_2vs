import React, { useEffect, useRef } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { t } from "./i18n";
import { monotonicNow } from "./player/beat-clock";
import { BeatPulseScheduler } from "./player/beat-pulse-scheduler";
import { onPlayerClock, playerClockSample } from "./player/player-clock";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function StudioNowPlaying({
  visible,
  title,
  artist,
  energy,
  bpm,
  onPress,
}: {
  visible: boolean;
  title: string;
  artist?: string;
  energy: number;
  bpm: number;
  onPress?: () => void;
}) {
  const opacity = useSharedValue(0);
  const pulse = useSharedValue(0.32);
  const pressScale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = withTiming(visible ? 1 : 0, { duration: 240, easing: EASE });
  }, [opacity, visible]);

  const energyRef = useRef(energy);
  useEffect(() => {
    energyRef.current = energy;
  }, [energy]);

  useEffect(() => {
    if (!visible) {
      cancelAnimation(pulse);
      pulse.value = withTiming(0.28, { duration: 180, easing: EASE });
      return;
    }
    const beat = Math.max(280, Math.round(60000 / Math.max(48, bpm || 84)));
    let independent = false;
    const scheduler = new BeatPulseScheduler(
      () => {
        const peak = 0.35 + Math.min(0.65, energyRef.current || 0.4);
        pulse.value = withSequence(
          withTiming(peak, { duration: Math.round(beat * 0.42), easing: EASE }),
          withTiming(0.26, { duration: Math.round(beat * 0.58), easing: EASE }),
        );
      },
      monotonicNow,
      bpm,
      () => {
        cancelAnimation(pulse);
        pulse.value = withTiming(0.28, { duration: 180, easing: EASE });
      },
    );
    const apply = (sample: ReturnType<typeof playerClockSample>) => {
      if (sample.started === false) {
        if (independent) return;
        independent = true;
        const peak = 0.35 + Math.min(0.65, energyRef.current || 0.4);
        pulse.value = withRepeat(
          withSequence(
            withTiming(peak, { duration: Math.round(beat * 0.42), easing: EASE }),
            withTiming(0.26, { duration: Math.round(beat * 0.58), easing: EASE }),
          ),
          -1,
          false,
        );
        return;
      }
      independent = false;
      scheduler.update(sample);
    };
    let foreground = AppState.currentState !== "background" && AppState.currentState !== "inactive";
    const off = onPlayerClock((sample) => {
      if (foreground) apply(sample);
    });
    const appState = AppState.addEventListener("change", (state) => {
      foreground = state === "active";
      scheduler.stop();
      independent = false;
      if (state === "active") apply(playerClockSample());
      else {
        cancelAnimation(pulse);
        pulse.value = withTiming(0.28, { duration: 180, easing: EASE });
      }
    });
    return () => {
      off();
      appState.remove();
      scheduler.stop();
      cancelAnimation(pulse);
    };
  }, [bpm, pulse, visible]);

  const wrap = useAnimatedStyle(() => ({
    opacity: opacity.value * pressOpacity.value,
    transform: [
      { translateY: (1 - opacity.value) * -8 },
      { scale: pressScale.value },
    ],
  }));
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.45 + pulse.value }] }));

  if (!visible) return null;

  return (
    <Animated.View style={[styles.wrap, wrap]}>
      <Pressable
        onPressIn={() => {
          pressScale.value = withTiming(0.96, { duration: 110, easing: EASE });
          pressOpacity.value = withTiming(0.84, { duration: 110, easing: EASE });
        }}
        onPressOut={() => {
          pressScale.value = withTiming(1, { duration: 150, easing: EASE });
          pressOpacity.value = withTiming(1, { duration: 150, easing: EASE });
        }}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          onPress?.();
        }}
        hitSlop={{ top: 14, bottom: 14, left: 18, right: 18 }}
        style={styles.touchInner}
        accessibilityRole="button"
        accessibilityLabel={t("studio.nowPlaying")}
      >
        <Text style={styles.kicker}>{t("studio.playingNow")}</Text>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        {artist ? <Text style={styles.artist} numberOfLines={1}>{artist}</Text> : null}
        <View pointerEvents="none" style={styles.bars}>
          {[0, 1, 2, 3, 4].map((index) => (
            <Animated.View key={index} style={[styles.bar, bar, { opacity: 0.45 + (index % 2) * 0.25 }]} />
          ))}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", top: 92, alignSelf: "center", borderRadius: 18, backgroundColor: "rgba(10,8,12,0.44)", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", maxWidth: "80%", zIndex: 23 },
  touchInner: { alignItems: "center", paddingHorizontal: 18, paddingVertical: 11 },
  kicker: { color: "rgba(247,241,230,0.72)", fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  title: { color: "#F7F1E6", fontSize: 15, fontWeight: "800", marginTop: 2 },
  artist: { color: "rgba(247,241,230,0.78)", fontSize: 12, marginTop: 1 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 3, height: 16, marginTop: 8 },
  bar: { width: 3, height: 14, borderRadius: 2, backgroundColor: "#F0C27A" },
});
