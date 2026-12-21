import React, { useEffect, useRef, useState } from "react";
import { Image, PanResponder, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { ROOM_PHOTOS } from "./room-photos";
import { RoomAtmosphere } from "./room-atmosphere";
import type { RoomId } from "./music-model";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function PhotoRoomStage({
  room,
  energy,
  active = true,
}: {
  room: RoomId;
  energy: number;
  active?: boolean;
}) {
  const scale = useSharedValue(1);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const [box, setBox] = useState({ w: 360, h: 780 });

  useEffect(() => {
    if (!active) return;
    scale.value = 1;
    scale.value = withRepeat(withTiming(1.055, { duration: 14000, easing: EASE }), -1, true);
  }, [active, room, scale]);

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) + Math.abs(gesture.dy) > 2,
    onPanResponderMove: (_event, gesture) => {
      panX.value = withTiming(Math.max(-14, Math.min(14, gesture.dx * 0.08)), { duration: 180, easing: EASE });
      panY.value = withTiming(Math.max(-10, Math.min(10, gesture.dy * 0.06)), { duration: 180, easing: EASE });
    },
    onPanResponderRelease: () => {
      panX.value = withTiming(0, { duration: 520, easing: EASE });
      panY.value = withTiming(0, { duration: 520, easing: EASE });
    },
  })).current;

  const motion = useAnimatedStyle(() => ({
    transform: [{ translateX: panX.value }, { translateY: panY.value }, { scale: scale.value }],
  }));

  return (
    <View
      style={styles.fill}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) setBox({ w: width, h: height });
      }}
      {...responder.panHandlers}
    >
      <Animated.View style={[styles.fill, motion]}>
        <Image source={ROOM_PHOTOS[room]} style={styles.photo} resizeMode="cover" />
        <RoomAtmosphere room={room} energy={energy} width={box.w} height={box.h} active={active} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: "hidden", backgroundColor: "#07060A" },
  photo: { width: "100%", height: "100%" },
});
