import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Image, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { ROOM_PHOTOS } from "./room-photos";
import { ROOM_EASE, RoomAtmosphere } from "./room-atmosphere";
import { ROOM_IDS, type RoomId } from "./music-model";
import { roomIndex } from "./room-swipe";
import {
  MUSIC_ROOM_FADE_MS,
  MUSIC_ROOM_SWITCH_MS,
  MUSIC_ROOM_TIMELINE_MS,
  roomValue,
  safeRoomEnergy,
  shouldPublishRoomFrame,
  timelineDelta,
  type RoomDisplay,
} from "./music-room-motion";

type Transition = {
  shown: RoomId;
  shownStart: number;
  incoming: RoomId | null;
  transitionStart: number;
  zoomStart: number;
};

export default function LiveMusicRoom({
  room,
  energy,
  foreground,
}: {
  room: RoomId;
  energy: number;
  foreground: boolean;
}) {
  const [box, setBox] = useState({ w: 360, h: 780 });
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const [transition, setTransition] = useState<Transition>({
    shown: room,
    shownStart: 0,
    incoming: null,
    transitionStart: 0,
    zoomStart: 0,
  });

  const timeline = useSharedValue(0);
  const display = useSharedValue<RoomDisplay>({
    time: 0,
    energy: safeRoomEnergy(energy),
  });
  const targetEnergy = useSharedValue(safeRoomEnergy(energy));
  const sampler = useSharedValue({ enabled: false, last: -1, previous: 0 });

  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (live) setReduceMotion(value);
      })
      .catch(() => {
        if (live) setReduceMotion(false);
      });
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  const running = foreground && reduceMotion === false;

  const frames = useFrameCallback((info) => {
    "worklet";
    const state = sampler.value;
    if (!state.enabled || !shouldPublishRoomFrame(state.last, info.timestamp))
      return;
    const current = timeline.value;
    const previous = display.value;
    sampler.value = { enabled: true, last: info.timestamp, previous: current };
    display.value = {
      time: previous.time + timelineDelta(state.previous, current),
      energy: targetEnergy.value,
    };
  }, false);
  const setFramesActive = frames.setActive;

  useEffect(() => {
    targetEnergy.value = safeRoomEnergy(energy);
  }, [energy, targetEnergy]);

  useEffect(() => {
    if (!running) return;
    scheduleOnUI(() => {
      "worklet";
      timeline.value = 0;
      sampler.value = { enabled: true, last: -1, previous: 0 };
      timeline.value = withRepeat(
        withTiming(MUSIC_ROOM_TIMELINE_MS, {
          duration: MUSIC_ROOM_TIMELINE_MS,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.Never,
        }),
        -1,
        false,
        undefined,
        ReduceMotion.Never,
      );
    });
    setFramesActive(true);
    return () => {
      setFramesActive(false);
      scheduleOnUI(() => {
        "worklet";
        sampler.value = { enabled: false, last: -1, previous: 0 };
        cancelAnimation(timeline);
      });
    };
  }, [running, sampler, setFramesActive, timeline]);

  const requestedRoom = useRef(room);

  useEffect(() => {
    if (requestedRoom.current === room) return;
    requestedRoom.current = room;
    const now = display.value.time;
    setTransition((previous) => ({
      shown: previous.shown,
      shownStart: previous.shownStart,
      incoming: room === previous.shown ? null : room,
      transitionStart: now,
      zoomStart: now,
    }));
  }, [display, room]);

  const remaining = useRef<{ transition: Transition | null; ms: number }>({
    transition: null,
    ms: MUSIC_ROOM_SWITCH_MS,
  });
  useEffect(() => {
    const incoming = transition.incoming;
    if (!incoming) return;
    if (remaining.current.transition !== transition) {
      remaining.current = { transition, ms: MUSIC_ROOM_SWITCH_MS };
    }
    const finish = () => {
      setTransition((previous) =>
        previous !== transition
          ? previous
          : {
              shown: incoming,
              shownStart: transition.transitionStart,
              incoming: null,
              transitionStart: transition.transitionStart,
              zoomStart: previous.zoomStart,
            },
      );
    };
    if (reduceMotion) {
      finish();
      return;
    }
    if (!running) return;
    const started = Date.now();
    const timer = setTimeout(finish, remaining.current.ms);
    return () => {
      clearTimeout(timer);
      if (remaining.current.transition === transition) {
        remaining.current.ms = Math.max(
          0,
          remaining.current.ms - (Date.now() - started),
        );
      }
    };
  }, [reduceMotion, running, transition]);

  const { incoming, transitionStart, zoomStart } = transition;
  const motion = useAnimatedStyle(() => ({
    transform: [
      {
        scale: roomValue(
          display.value.time - zoomStart,
          1,
          1.055,
          14000,
          0,
          true,
          ROOM_EASE,
        ),
      },
    ],
  }));
  const incomingStyle = useAnimatedStyle(() => {
    const progress = Math.max(
      0,
      Math.min(1, (display.value.time - transitionStart) / MUSIC_ROOM_FADE_MS),
    );
    return { opacity: ROOM_EASE(progress) };
  });
  const outgoingStyle = useAnimatedStyle(() => {
    if (!incoming) return { opacity: 1 };
    const progress = Math.max(
      0,
      Math.min(1, (display.value.time - transitionStart) / MUSIC_ROOM_FADE_MS),
    );
    return { opacity: 1 - ROOM_EASE(progress) };
  });

  return (
    <View
      style={styles.fill}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          setBox((previous) =>
            previous.w === width && previous.h === height
              ? previous
              : { w: width, h: height },
          );
        }
      }}
    >
      <Animated.View style={[styles.fill, motion, outgoingStyle]}>
        <Image
          source={ROOM_PHOTOS[transition.shown]}
          style={styles.photo}
          resizeMode="cover"
        />
        <RoomAtmosphere
          room={transition.shown}
          width={box.w}
          height={box.h}
          display={display}
          start={transition.shownStart}
        />
      </Animated.View>
      {incoming ? (
        <Animated.View style={[styles.fill, motion, incomingStyle]}>
          <Image
            source={ROOM_PHOTOS[incoming]}
            style={styles.photo}
            resizeMode="cover"
          />
          <RoomAtmosphere
            room={incoming}
            width={box.w}
            height={box.h}
            display={display}
            start={transitionStart}
          />
        </Animated.View>
      ) : null}
      <View pointerEvents="none" style={styles.dots}>
        {ROOM_IDS.map((id) => (
          <View
            key={id}
            style={[
              styles.dot,
              { opacity: roomIndex(room) === roomIndex(id) ? 0.95 : 0.32 },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
    backgroundColor: "#07060A",
  },
  photo: { width: "100%", height: "100%" },
  dots: {
    position: "absolute",
    bottom: 228,
    alignSelf: "center",
    flexDirection: "row",
    gap: 6,
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#F7F1E6" },
});
