import React, { useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import type { RoomId } from "./music-model";
import { sceneTapGestureConfig, sceneTapShouldToggle } from "./studio-gestures";
import { useColors } from "./theme";
import { avatarBackdropFor } from "./avatar-backdrop";

/**
 * Single calm, lightweight studio backdrop for the Music Studio.
 * Uses the active theme palette with zero room photos, weather particles,
 * or swipe-to-change-room animations.
 */
export const PhotoRoomStage = React.memo(function PhotoRoomStage({
  onSceneTap,
  tapBlocked = false,
}: {
  room?: RoomId;
  energy?: number;
  active?: boolean;
  onRoomChange?: (room: RoomId) => void;
  onSceneTap?: () => void;
  /** True while a sheet or panel covers the room, so taps never toggle playback. */
  tapBlocked?: boolean;
}) {
  const palette = useColors();
  const backdrop = useMemo(() => avatarBackdropFor(palette), [palette]);
  const tapRef = useRef(onSceneTap);
  tapRef.current = onSceneTap;
  const tapBlockedRef = useRef(tapBlocked);
  tapBlockedRef.current = tapBlocked;

  const gesture = useMemo(() => {
    const tapCfg = sceneTapGestureConfig();
    return Gesture.Tap()
      .runOnJS(true)
      .maxDistance(tapCfg.maxDistance)
      .maxDuration(tapCfg.maxDuration)
      .onEnd((_event, success) => {
        if (!success) return;
        const allowed = sceneTapShouldToggle({
          dx: 0,
          dy: 0,
          durationMs: 0,
          sheetOpen: tapBlockedRef.current,
        });
        if (!allowed) return;
        tapRef.current?.();
      });
  }, []);

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.root, { backgroundColor: backdrop.top }]}>
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id="musicStudioBg" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={backdrop.top} />
              <Stop offset="1" stopColor={backdrop.bottom} />
            </LinearGradient>
            <RadialGradient id="musicStudioGlow" cx="50%" cy="38%" rx="72%" ry="40%" fx="50%" fy="38%">
              <Stop offset="0" stopColor={backdrop.glow} stopOpacity="0.45" />
              <Stop offset="0.5" stopColor={backdrop.glow} stopOpacity="0.16" />
              <Stop offset="1" stopColor={backdrop.glow} stopOpacity="0" />
            </RadialGradient>
            <RadialGradient id="musicStudioAccent" cx="50%" cy="100%" rx="80%" ry="42%" fx="50%" fy="100%">
              <Stop offset="0" stopColor={backdrop.accent} stopOpacity="0.16" />
              <Stop offset="1" stopColor={backdrop.accent} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#musicStudioBg)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#musicStudioAccent)" />
          <Ellipse cx="50%" cy="38%" rx="72%" ry="40%" fill="url(#musicStudioGlow)" />
        </Svg>
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, overflow: "hidden" },
});
