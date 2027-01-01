import React, {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, {
  Defs,
  Ellipse,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import type { RoomId } from "./music-model";
import {
  roomPanGestureConfig,
  sceneTapGestureConfig,
  sceneTapShouldToggle,
} from "./studio-gestures";
import { useColors } from "./theme";
import { avatarBackdropFor } from "./avatar-backdrop";
import { nextRoom, roomSwipeDirection } from "./room-swipe";
import { isForegroundState } from "./music-room-motion";

/** Room photos and live effects load only when the Music Studio is opened. */
const LiveMusicRoom = lazy(() => import("./live-music-room"));

const LoadingBackdrop = React.memo(function LoadingBackdrop() {
  const palette = useColors();
  const backdrop = useMemo(() => avatarBackdropFor(palette), [palette]);
  return (
    <View
      pointerEvents="none"
      style={[styles.root, { backgroundColor: backdrop.top }]}
    >
      <Svg
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        width="100%"
        height="100%"
      >
        <Defs>
          <LinearGradient id="musicStudioBg" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={backdrop.top} />
            <Stop offset="1" stopColor={backdrop.bottom} />
          </LinearGradient>
          <RadialGradient
            id="musicStudioGlow"
            cx="50%"
            cy="38%"
            rx="72%"
            ry="40%"
            fx="50%"
            fy="38%"
          >
            <Stop offset="0" stopColor={backdrop.glow} stopOpacity="0.45" />
            <Stop offset="0.5" stopColor={backdrop.glow} stopOpacity="0.16" />
            <Stop offset="1" stopColor={backdrop.glow} stopOpacity="0" />
          </RadialGradient>
          <RadialGradient
            id="musicStudioAccent"
            cx="50%"
            cy="100%"
            rx="80%"
            ry="42%"
            fx="50%"
            fy="100%"
          >
            <Stop offset="0" stopColor={backdrop.accent} stopOpacity="0.16" />
            <Stop offset="1" stopColor={backdrop.accent} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="url(#musicStudioBg)"
        />
        <Rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="url(#musicStudioAccent)"
        />
        <Ellipse
          cx="50%"
          cy="38%"
          rx="72%"
          ry="40%"
          fill="url(#musicStudioGlow)"
        />
      </Svg>
    </View>
  );
});

export const PhotoRoomStage = React.memo(function PhotoRoomStage({
  room = "loft",
  energy = 0.12,
  active = true,
  paused = false,
  onRoomChange,
  onSceneTap,
  tapBlocked = false,
}: {
  room?: RoomId;
  energy?: number;
  active?: boolean;
  /** Pause motion while fullscreen media completely covers the room. */
  paused?: boolean;
  onRoomChange?: (room: RoomId) => void;
  onSceneTap?: () => void;
  /** True while a sheet or panel covers the room, so taps never toggle playback. */
  tapBlocked?: boolean;
}) {
  const [foreground, setForeground] = useState(() =>
    isForegroundState(AppState.currentState),
  );
  const [ready, setReady] = useState(false);
  const roomRef = useRef(room);
  roomRef.current = room;
  const changeRef = useRef(onRoomChange);
  changeRef.current = onRoomChange;
  const tapRef = useRef(onSceneTap);
  tapRef.current = onSceneTap;
  const tapBlockedRef = useRef(tapBlocked);
  tapBlockedRef.current = tapBlocked;

  useEffect(() => {
    if (!active) return;
    setForeground(isForegroundState(AppState.currentState));
    const subscription = AppState.addEventListener("change", (state) => {
      setForeground(isForegroundState(state));
    });
    return () => subscription.remove();
  }, [active]);

  useEffect(() => {
    if (!active) {
      setReady(false);
      return;
    }
    if (ready || !foreground || paused || !isForegroundState(AppState.currentState)) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setReady(true), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer !== null) clearTimeout(timer);
    };
  }, [active, foreground, paused, ready]);

  const gesture = useMemo(() => {
    const panCfg = roomPanGestureConfig();
    const tapCfg = sceneTapGestureConfig();
    const pan = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX(panCfg.activeOffsetX)
      .failOffsetY(panCfg.failOffsetY)
      .onEnd((event) => {
        const direction = roomSwipeDirection(
          event.translationX,
          event.translationY,
        );
        if (!direction || !changeRef.current) return;
        changeRef.current(nextRoom(roomRef.current, direction));
      });
    const tap = Gesture.Tap()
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
    return Gesture.Exclusive(pan, tap);
  }, []);

  if (!active) return null;

  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.root}>
        {ready ? (
          <Suspense fallback={<LoadingBackdrop />}>
            <LiveMusicRoom
              room={room}
              energy={energy}
              foreground={foreground && !paused}
            />
          </Suspense>
        ) : (
          <LoadingBackdrop />
        )}
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, overflow: "hidden" },
});
