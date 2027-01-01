import { t } from "./i18n";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import { formatTimecode, waveformBars } from "./neural-audio-model";
import { estimatedPositionMs, isSmoothAdvance, onPlayerClock, playerClockSample } from "./player/player-clock";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/**
 * Scrubber + transport. Subscribes to the playback clock directly, so clock
 * ticks never re-render the studio or Now Playing panels. Between ticks the
 * fill glides forward on the UI thread; the time label updates once per second.
 * Dragging only moves the preview visually; one seek is sent on release.
 */
export const StudioTransport = React.memo(function StudioTransport({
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
  onSeekPreview?: (ms: number) => void;
  onLoop: () => void;
  onExportMp3: () => void;
  onExportWav: () => void;
}) {
  const [trackWidth, setTrackWidth] = useState(280);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [labelMs, setLabelMs] = useState(() => estimatedPositionMs(playerClockSample()) || positionMs);
  const scrubRef = useRef<number | null>(null);
  const lastClockMs = useRef(playerClockSample().positionMs);
  const lastSeekSeq = useRef(playerClockSample().seekSeq);
  const dragging = useRef(false);

  const progress = useSharedValue(0);
  const pressScale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const bars = useMemo(() => waveformBars(seed || "studio", 32), [seed]);
  const durationSV = useSharedValue(playerClockSample().durationMs || durationMs);
  const draggingSV = useSharedValue(false);

  function ratioOf(ms: number, duration: number) {
    return duration > 0 ? Math.max(0, Math.min(1, ms / duration)) : 0;
  }

  useEffect(() => onPlayerClock((sample) => {
    if (dragging.current) {
      lastClockMs.current = sample.positionMs;
      return;
    }
    const duration = sample.durationMs || durationMs;
    durationSV.value = duration;
    const now = estimatedPositionMs(sample);
    const target = ratioOf(now, duration);
    const smooth = sample.seekSeq === lastSeekSeq.current && isSmoothAdvance(lastClockMs.current, sample.positionMs);
    lastSeekSeq.current = sample.seekSeq;
    lastClockMs.current = sample.positionMs;
    cancelAnimation(progress);
    if (!sample.playing || duration <= 0) {
      // Paused or buffering: the beat clock is frozen, so hold the bar where the clock is.
      progress.value = smooth ? withTiming(target, { duration: 160, easing: EASE }) : target;
    } else {
      if (!smooth) progress.value = target;
      // Glide at the beat clock's slewed rate so the bar follows the master without jumping.
      const rate = sample.rate && sample.rate > 0 ? sample.rate : 1;
      const remaining = Math.max(0, duration - now) / rate;
      progress.value = withTiming(1, { duration: Math.max(1, remaining), easing: Easing.linear });
    }
    setLabelMs((prev) => {
      const next = Math.round(now);
      // A loop wrap (repeat) snaps back to the start even when the jump is under 3 s.
      if (duration > 0 && prev >= duration - 2500 && next <= 2000) return next;
      return smooth && sample.playing ? Math.max(prev, next) : next;
    });
  }), [durationMs, progress]);

  // The bar and the clock ticks both feed the label; never let the label step backwards
  // during normal playback (only a user seek or track change may move it back).
  function updateLabelFromBar(ms: number) {
    if (dragging.current) return;
    const seq = playerClockSample().seekSeq;
    setLabelMs((prev) => {
      const duration = durationSV.value;
      if (duration > 0 && prev >= duration - 2500 && ms <= 2000) return ms;
      return seq === lastSeekSeq.current && ms < prev && prev - ms < 3000 ? prev : ms;
    });
  }

  // Keep the label in sync about once a second while playing, from the UI-thread value.
  useAnimatedReaction(
    () => Math.floor((progress.value * durationSV.value) / 1000),
    (second, previous) => {
      if (second !== previous && !draggingSV.value) {
        runOnJS(updateLabelFromBar)(Math.round(progress.value * durationSV.value));
      }
    },
    [durationMs],
  );

  const fillStyle = useAnimatedStyle(() => ({ width: `${Math.round(progress.value * 1000) / 10}%` }));
  const wavePressStyle = useAnimatedStyle(() => ({
    opacity: pressOpacity.value,
    transform: [{ scaleY: pressScale.value }],
  }));

  const duration = durationMs;
  const shownMs = scrubMs ?? labelMs;
  const shownRatio = ratioOf(shownMs, duration);

  function msFromX(x: number) {
    const ratio = trackWidth > 0 ? Math.max(0, Math.min(1, x / trackWidth)) : 0;
    return Math.round(ratio * Math.max(duration, 1));
  }

  function handleTouchStart(x: number) {
    const target = msFromX(x);
    dragging.current = true;
    draggingSV.value = true;
    scrubRef.current = target;
    setScrubMs(target);
    cancelAnimation(progress);
    progress.value = ratioOf(target, duration);
    pressScale.value = withTiming(1.06, { duration: 110, easing: EASE });
    pressOpacity.value = withTiming(0.88, { duration: 110, easing: EASE });
    void Haptics.selectionAsync().catch(() => undefined);
  }

  function handleTouchMove(x: number) {
    // Visual preview only: no seek is sent to YouTube until the finger lifts.
    const target = msFromX(x);
    scrubRef.current = target;
    setScrubMs(target);
    progress.value = ratioOf(target, duration);
  }

  function handleTouchRelease(x?: number, cancelled = false) {
    // A cancelled gesture (e.g. the scroll view took over) must never seek the video.
    const target = cancelled ? null : typeof x === "number" ? msFromX(x) : scrubRef.current;
    scrubRef.current = null;
    setScrubMs(null);
    dragging.current = false;
    draggingSV.value = false;
    pressScale.value = withTiming(1, { duration: 140, easing: EASE });
    pressOpacity.value = withTiming(1, { duration: 140, easing: EASE });
    if (typeof target === "number") {
      setLabelMs(target);
      progress.value = ratioOf(target, duration);
      onSeek(target);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
  }

  return (
    <View style={{ marginHorizontal: 12, marginTop: 12, borderRadius: 18, padding: 12, backgroundColor: "rgba(10,8,12,0.72)", borderWidth: 1, borderColor: "rgba(247,241,230,0.12)", gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: "#F7F1E6", fontWeight: "800", fontSize: 12 }}>{engineLabel}</Text>
        <Text style={{ color: "rgba(247,241,230,0.78)", fontSize: 12 }}>{formatTimecode(shownMs)} / {formatTimecode(duration)}</Text>
      </View>
      <View
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(event) => handleTouchStart(event.nativeEvent.locationX)}
        onResponderMove={(event) => handleTouchMove(event.nativeEvent.locationX)}
        onResponderRelease={(event) => handleTouchRelease(event.nativeEvent.locationX)}
        onResponderTerminate={() => handleTouchRelease(undefined, true)}
        hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
        style={{ height: 52, justifyContent: "flex-end", paddingBottom: 4 }}
      >
        <Animated.View pointerEvents="none" style={[{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 38 }, wavePressStyle]}>
          {bars.map((level, index) => {
            const active = index / bars.length <= shownRatio;
            return <View key={index} style={{ flex: 1, height: 8 + level * 28, borderRadius: 2, backgroundColor: active ? "#F0C27A" : "rgba(247,241,230,0.22)" }} />;
          })}
        </Animated.View>
        <View pointerEvents="none" style={{ height: 4, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.14)", marginTop: 6, overflow: "hidden" }}>
          <Animated.View style={[{ height: 4, backgroundColor: "#F0C27A" }, fillStyle]} />
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Pressable accessibilityRole="button" accessibilityLabel={playing ? t("a11yLaunch.pause") : t("a11yLaunch.play")} onPress={onToggle} style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "#F3E6D0" }}>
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
});
