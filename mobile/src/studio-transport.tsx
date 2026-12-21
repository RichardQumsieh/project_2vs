import React, { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { formatTimecode, waveformBars } from "./neural-audio-model";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function StudioTransport({
  playing,
  positionMs,
  durationMs,
  loop,
  seed,
  engineLabel,
  loopLabel,
  exportMp3Label,
  exportWavLabel,
  onToggle,
  onSeek,
  onLoop,
  onExportMp3,
  onExportWav,
}: {
  playing: boolean;
  positionMs: number;
  durationMs: number;
  loop: boolean;
  seed: string;
  engineLabel: string;
  loopLabel: string;
  exportMp3Label: string;
  exportWavLabel: string;
  onToggle: () => void;
  onSeek: (ms: number) => void;
  onLoop: () => void;
  onExportMp3: () => void;
  onExportWav: () => void;
}) {
  const progress = durationMs > 0 ? Math.max(0, Math.min(1, positionMs / durationMs)) : 0;
  const width = useSharedValue(progress);
  const [trackWidth, setTrackWidth] = useState(280);
  const bars = waveformBars(seed || "studio", 32);
  useEffect(() => {
    width.value = withTiming(progress, { duration: 180, easing: EASE });
  }, [progress, width]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${Math.round(width.value * 1000) / 10}%` }));

  function seekFromX(x: number) {
    const ratio = trackWidth > 0 ? Math.max(0, Math.min(1, x / trackWidth)) : 0;
    onSeek(Math.round(ratio * Math.max(durationMs, 1)));
  }

  return (
    <View style={{ marginHorizontal: 12, marginTop: 12, borderRadius: 18, padding: 12, backgroundColor: "rgba(10,8,12,0.72)", borderWidth: 1, borderColor: "rgba(247,241,230,0.12)", gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: "#F7F1E6", fontWeight: "800", fontSize: 12 }}>{engineLabel}</Text>
        <Text style={{ color: "rgba(247,241,230,0.78)", fontSize: 12 }}>{formatTimecode(positionMs)} / {formatTimecode(durationMs)}</Text>
      </View>
      <Pressable
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        onPress={(event) => seekFromX(event.nativeEvent.locationX)}
        onStartShouldSetResponder={() => true}
        onResponderMove={(event) => seekFromX(event.nativeEvent.locationX)}
        style={{ height: 44, justifyContent: "flex-end" }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 36 }}>
          {bars.map((level, index) => {
            const active = index / bars.length <= progress;
            return <View key={index} style={{ flex: 1, height: 8 + level * 26, borderRadius: 2, backgroundColor: active ? "#F0C27A" : "rgba(247,241,230,0.22)" }} />;
          })}
        </View>
        <View style={{ height: 3, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.12)", marginTop: 6, overflow: "hidden" }}>
          <Animated.View style={[{ height: 3, backgroundColor: "#F0C27A" }, fillStyle]} />
        </View>
      </Pressable>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Pressable onPress={onToggle} style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "#F3E6D0" }}>
          <Ionicons name={playing ? "pause" : "play"} size={18} color="#1A120C" />
        </Pressable>
        <Pressable onPress={onLoop} style={{ borderWidth: 1, borderColor: loop ? "#F0C27A" : "rgba(247,241,230,0.22)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: "#F7F1E6", fontWeight: "700", fontSize: 12 }}>{loopLabel}</Text>
        </Pressable>
        <Pressable onPress={onExportMp3} style={{ borderWidth: 1, borderColor: "rgba(247,241,230,0.22)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: "#F7F1E6", fontWeight: "700", fontSize: 12 }}>{exportMp3Label}</Text>
        </Pressable>
        <Pressable onPress={onExportWav} style={{ borderWidth: 1, borderColor: "rgba(247,241,230,0.22)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: "#F7F1E6", fontWeight: "700", fontSize: 12 }}>{exportWavLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}
