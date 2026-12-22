import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { formatTimecode, waveformBars } from "./neural-audio-model";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const PREVIEW_THROTTLE_MS = 160;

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
  onSeekPreview,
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
  onSeekPreview?: (ms: number) => void;
  onLoop: () => void;
  onExportMp3: () => void;
  onExportWav: () => void;
}) {
  const [trackWidth, setTrackWidth] = useState(280);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const scrubRef = useRef<number | null>(null);
  const lastPreviewAt = useRef(0);

  const displayedMs = scrubMs ?? positionMs;
  const progress = durationMs > 0 ? Math.max(0, Math.min(1, displayedMs / durationMs)) : 0;

  const width = useSharedValue(progress);
  const pressScale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const bars = useMemo(() => waveformBars(seed || "studio", 32), [seed]);

  useEffect(() => {
    if (scrubMs !== null) {
      width.value = progress;
    } else {
      width.value = withTiming(progress, { duration: 150, easing: EASE });
    }
  }, [progress, scrubMs, width]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${Math.round(width.value * 1000) / 10}%` }));
  const wavePressStyle = useAnimatedStyle(() => ({
    opacity: pressOpacity.value,
    transform: [{ scaleY: pressScale.value }],
  }));

  function msFromX(x: number) {
    const ratio = trackWidth > 0 ? Math.max(0, Math.min(1, x / trackWidth)) : 0;
    return Math.round(ratio * Math.max(durationMs, 1));
  }

  function handleTouchStart(x: number) {
    const target = msFromX(x);
    scrubRef.current = target;
    setScrubMs(target);
    pressScale.value = withTiming(1.06, { duration: 110, easing: EASE });
    pressOpacity.value = withTiming(0.88, { duration: 110, easing: EASE });
    void Haptics.selectionAsync().catch(() => undefined);
  }

  function handleTouchMove(x: number) {
    const target = msFromX(x);
    scrubRef.current = target;
    setScrubMs(target);
    const now = Date.now();
    if (onSeekPreview && now - lastPreviewAt.current >= PREVIEW_THROTTLE_MS) {
      lastPreviewAt.current = now;
      onSeekPreview(target);
    }
  }

  function handleTouchRelease(x?: number) {
    const target = typeof x === "number" ? msFromX(x) : scrubRef.current;
    scrubRef.current = null;
    setScrubMs(null);
    pressScale.value = withTiming(1, { duration: 140, easing: EASE });
    pressOpacity.value = withTiming(1, { duration: 140, easing: EASE });
    if (typeof target === "number") {
      onSeek(target);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
  }

  return (
    <View style={{ marginHorizontal: 12, marginTop: 12, borderRadius: 18, padding: 12, backgroundColor: "rgba(10,8,12,0.72)", borderWidth: 1, borderColor: "rgba(247,241,230,0.12)", gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: "#F7F1E6", fontWeight: "800", fontSize: 12 }}>{engineLabel}</Text>
        <Text style={{ color: "rgba(247,241,230,0.78)", fontSize: 12 }}>{formatTimecode(displayedMs)} / {formatTimecode(durationMs)}</Text>
      </View>
      <View
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(event) => handleTouchStart(event.nativeEvent.locationX)}
        onResponderMove={(event) => handleTouchMove(event.nativeEvent.locationX)}
        onResponderRelease={(event) => handleTouchRelease(event.nativeEvent.locationX)}
        onResponderTerminate={() => handleTouchRelease()}
        hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
        style={{ height: 52, justifyContent: "flex-end", paddingBottom: 4 }}
      >
        <Animated.View pointerEvents="none" style={[{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 38 }, wavePressStyle]}>
          {bars.map((level, index) => {
            const active = index / bars.length <= progress;
            return <View key={index} style={{ flex: 1, height: 8 + level * 28, borderRadius: 2, backgroundColor: active ? "#F0C27A" : "rgba(247,241,230,0.22)" }} />;
          })}
        </Animated.View>
        <View pointerEvents="none" style={{ height: 4, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.14)", marginTop: 6, overflow: "hidden" }}>
          <Animated.View style={[{ height: 4, backgroundColor: "#F0C27A" }, fillStyle]} />
        </View>
      </View>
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
