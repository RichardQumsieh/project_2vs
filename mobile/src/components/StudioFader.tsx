import React, { useMemo, useRef } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { faderFromVerticalDrag, faderPositionFromGain, formatFaderDb, resetFaderGain } from "../studio-fader-math";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function StudioFader({
  label,
  value,
  meter = 0,
  mute,
  solo,
  onChange,
  onMute,
  onSolo,
  ink = "#F7F1E6",
  muted = "#C4A574",
}: {
  label: string;
  value: number;
  meter?: number;
  mute: boolean;
  solo: boolean;
  onChange: (next: number) => void;
  onMute: () => void;
  onSolo: () => void;
  ink?: string;
  muted?: string;
}) {
  const start = useRef({ value, y: 0 });
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  const lastTap = useRef(0);
  const fill = useSharedValue(faderPositionFromGain(value));
  fill.value = withTiming(faderPositionFromGain(value), { duration: 160, easing: EASE });
  const meterFill = useSharedValue(Math.max(0, Math.min(1, meter)));
  meterFill.value = withTiming(Math.max(0, Math.min(1, meter)), { duration: 120, easing: EASE });

  const capStyle = useAnimatedStyle(() => ({
    bottom: `${Math.round(fill.value * 100)}%`,
  }));
  const meterStyle = useAnimatedStyle(() => ({
    height: `${Math.round(meterFill.value * 100)}%`,
  }));

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => {
      start.current = { value: live.current.value, y: event.nativeEvent.pageY };
      const now = Date.now();
      if (now - lastTap.current < 280) live.current.onChange(resetFaderGain());
      lastTap.current = now;
    },
    onPanResponderMove: (event) => {
      live.current.onChange(faderFromVerticalDrag(start.current.value, event.nativeEvent.pageY - start.current.y));
    },
  }), []);

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: ink }]} numberOfLines={2}>{label}</Text>
      <View style={styles.fader} {...responder.panHandlers}>
        <View style={styles.track}>
          <Animated.View style={[styles.meter, meterStyle]} />
          <Animated.View style={[styles.cap, capStyle, { backgroundColor: muted }]} />
        </View>
      </View>
      <Text style={[styles.db, { color: ink }]}>{formatFaderDb(value)}</Text>
      <View style={styles.toggles}>
        <Pressable onPress={onMute} style={[styles.ms, { borderColor: mute ? muted : "rgba(255,255,255,0.18)", backgroundColor: mute ? "rgba(196,165,116,0.28)" : "transparent" }]}>
          <Text style={{ color: ink, fontWeight: "800", fontSize: 11 }}>M</Text>
        </Pressable>
        <Pressable onPress={onSolo} style={[styles.ms, { borderColor: solo ? muted : "rgba(255,255,255,0.18)", backgroundColor: solo ? "rgba(196,165,116,0.28)" : "transparent" }]}>
          <Text style={{ color: ink, fontWeight: "800", fontSize: 11 }}>S</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 72, alignItems: "center", gap: 6 },
  label: { fontSize: 10, fontWeight: "700", textAlign: "center", minHeight: 26 },
  fader: { height: 148, width: 36, alignItems: "center", justifyContent: "center" },
  track: { width: 8, height: 140, borderRadius: 8, backgroundColor: "rgba(255,255,255,0.12)", overflow: "hidden", justifyContent: "flex-end" },
  meter: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: "rgba(240,194,122,0.35)" },
  cap: { position: "absolute", left: -8, width: 24, height: 10, borderRadius: 3, marginBottom: -5 },
  db: { fontSize: 10, fontWeight: "700" },
  toggles: { flexDirection: "row", gap: 4 },
  ms: { width: 24, height: 22, borderRadius: 6, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
