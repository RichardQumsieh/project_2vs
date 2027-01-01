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
  withSequence,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import { formatTimecode, waveformBars } from "./neural-audio-model";
import { monotonicNow } from "./player/beat-clock";
import { estimatedPositionMs, onPlayerClock, playerClockSample, type PlayerClockSample } from "./player/player-clock";
import { sameTimecode, ScrubThrottle, transportRatio as ratioOf, TransportTimeline } from "./player/transport-timeline";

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
  const dragging = useRef(false);

  const progress = useSharedValue(0);
  const pressScale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const bars = useMemo(() => waveformBars(seed || "studio", 32), [seed]);
  const durationSV = useSharedValue(playerClockSample().durationMs || durationMs);
  const draggingSV = useSharedValue(false);
  const generationSV = useSharedValue(0);

  function sameDisplay(prev: number, ms: number) {
    if (!sameTimecode(prev, ms)) return false;
    if (durationMs <= 0) return true;
    const bar = (value: number) => Math.floor(ratioOf(value, durationMs) * bars.length);
    return bar(prev) === bar(ms);
  }

  function showLabel(ms: number) {
    setLabelMs((prev) => (sameDisplay(prev, ms) ? prev : ms));
  }

  const timelineRef = useRef<TransportTimeline | null>(null);
  if (timelineRef.current === null) {
    timelineRef.current = new TransportTimeline({
      snap: (ratio) => {
        cancelAnimation(progress);
        progress.value = ratio;
      },
      settle: (ratio) => {
        cancelAnimation(progress);
        progress.value = withTiming(ratio, { duration: 160, easing: EASE });
      },
      glide: (duration) => {
        progress.value = withTiming(1, { duration, easing: Easing.linear });
      },
      correct: (ratio, correctionMs, remainingMs) => {
        progress.value = withSequence(
          withTiming(ratio, { duration: correctionMs, easing: Easing.linear }),
          withTiming(1, { duration: remainingMs, easing: Easing.linear }),
        );
      },
    }, labelMs);
  }
  const timeline = timelineRef.current;

  const scrubThrottleRef = useRef<ScrubThrottle | null>(null);
  if (scrubThrottleRef.current === null) {
    scrubThrottleRef.current = new ScrubThrottle((ms) => {
      setScrubMs((prev) => (prev !== null && sameTimecode(prev, ms) ? prev : ms));
    }, monotonicNow);
  }
  const scrubThrottle = scrubThrottleRef.current;

  function applyClock(sample: PlayerClockSample) {
    const duration = sample.durationMs || durationMs;
    if (durationSV.value !== duration) durationSV.value = duration;
    const result = timeline.update(sample, monotonicNow(), durationMs);
    if (generationSV.value !== result.generation) generationSV.value = result.generation;
    showLabel(result.labelMs);
  }

  useEffect(() => {
    timeline.invalidate();
    const off = onPlayerClock((sample) => {
      if (dragging.current) return;
      const duration = sample.durationMs || durationMs;
      if (durationSV.value !== duration) durationSV.value = duration;
      const result = timeline.update(sample, monotonicNow(), durationMs);
      if (generationSV.value !== result.generation) generationSV.value = result.generation;
      setLabelMs((prev) => (sameDisplay(prev, result.labelMs) ? prev : result.labelMs));
    });
    return () => {
      off();
      timeline.invalidate();
      cancelAnimation(progress);
    };
  }, [durationMs, progress, timeline]);

  useEffect(() => () => scrubThrottle.cancel(), [scrubThrottle]);

  function updateLabelFromBar(ms: number, generation: number) {
    if (dragging.current) return;
    const next = timeline.frame(ms, generation, playerClockSample(), monotonicNow());
    if (next !== null) showLabel(next);
  }

  // Keep the label in sync about once a second while playing, from the UI-thread value.
  useAnimatedReaction(
    () => Math.floor((progress.value * durationSV.value) / 1000),
    (second, previous) => {
      if (second !== previous && !draggingSV.value) {
        runOnJS(updateLabelFromBar)(Math.round(progress.value * durationSV.value), generationSV.value);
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
    return Math.round(ratioOf(x, trackWidth) * Math.max(duration, 1));
  }

  function handleTouchStart(x: number) {
    const target = msFromX(x);
    dragging.current = true;
    draggingSV.value = true;
    scrubRef.current = target;
    timeline.invalidate();
    generationSV.value = timeline.generation;
    cancelAnimation(progress);
    progress.value = ratioOf(target, duration);
    scrubThrottle.begin(target);
    pressScale.value = withTiming(1.06, { duration: 110, easing: EASE });
    pressOpacity.value = withTiming(0.88, { duration: 110, easing: EASE });
    void Haptics.selectionAsync().catch(() => undefined);
  }

  function handleTouchMove(x: number) {
    if (!dragging.current) return;
    // Visual preview only: no seek is sent to YouTube until the finger lifts.
    const target = msFromX(x);
    scrubRef.current = target;
    progress.value = ratioOf(target, duration);
    scrubThrottle.push(target);
  }

  function handleTouchRelease(x?: number, cancelled = false) {
    if (!dragging.current) return;
    // A cancelled gesture (e.g. the scroll view took over) must never seek the video.
    const target = cancelled ? null : typeof x === "number" ? msFromX(x) : scrubRef.current;
    scrubThrottle.cancel();
    scrubRef.current = null;
    dragging.current = false;
    draggingSV.value = false;
    pressScale.value = withTiming(1, { duration: 140, easing: EASE });
    pressOpacity.value = withTiming(1, { duration: 140, easing: EASE });
    timeline.invalidate();
    generationSV.value = timeline.generation;
    const before = timeline.generation;
    if (typeof target === "number") {
      progress.value = ratioOf(target, duration);
      onSeek(target);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
    // Cancelled drags, or a seek handler that published nothing, restore the actual clock.
    if (timeline.generation === before) applyClock(playerClockSample());
    setScrubMs(null);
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
