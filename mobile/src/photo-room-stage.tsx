import React, { useEffect, useRef, useState } from "react";
import { Image, PanResponder, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { ROOM_PHOTOS } from "./room-photos";
import { RoomAtmosphere } from "./room-atmosphere";
import { ROOM_IDS, type RoomId } from "./music-model";
import { nextRoom, roomIndex, roomSwipeDirection } from "./room-swipe";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function PhotoRoomStage({
  room,
  energy,
  active = true,
  onRoomChange,
}: {
  room: RoomId;
  energy: number;
  active?: boolean;
  onRoomChange?: (room: RoomId) => void;
}) {
  const scale = useSharedValue(1);
  const fade = useSharedValue(1);
  const [box, setBox] = useState({ w: 360, h: 780 });
  const [shown, setShown] = useState<RoomId>(room);
  const [incoming, setIncoming] = useState<RoomId | null>(null);
  const roomRef = useRef(room);
  roomRef.current = room;

  useEffect(() => {
    if (!active) return;
    scale.value = 1;
    scale.value = withRepeat(withTiming(1.055, { duration: 14000, easing: EASE }), -1, true);
  }, [active, room, scale]);

  useEffect(() => {
    if (room === shown) return;
    setIncoming(room);
    fade.value = 0;
    fade.value = withTiming(1, { duration: 420, easing: EASE });
    const timer = setTimeout(() => {
      setShown(room);
      setIncoming(null);
      fade.value = 1;
    }, 430);
    return () => clearTimeout(timer);
  }, [fade, room, shown]);

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderRelease: (_event, gesture) => {
      const direction = roomSwipeDirection(gesture.dx, gesture.dy);
      if (!direction || !onRoomChange) return;
      onRoomChange(nextRoom(roomRef.current, direction));
    },
  })).current;

  const motion = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  const incomingStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const outgoingStyle = useAnimatedStyle(() => ({ opacity: incoming ? 1 - fade.value : 1 }));

  return (
    <View
      style={styles.fill}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) setBox({ w: width, h: height });
      }}
      {...responder.panHandlers}
    >
      <Animated.View style={[styles.fill, motion, outgoingStyle]}>
        <Image source={ROOM_PHOTOS[shown]} style={styles.photo} resizeMode="cover" />
        <RoomAtmosphere room={shown} energy={energy} width={box.w} height={box.h} active={active} />
      </Animated.View>
      {incoming ? (
        <Animated.View style={[styles.fill, motion, incomingStyle]}>
          <Image source={ROOM_PHOTOS[incoming]} style={styles.photo} resizeMode="cover" />
          <RoomAtmosphere room={incoming} energy={energy} width={box.w} height={box.h} active={active} />
        </Animated.View>
      ) : null}
      <View pointerEvents="none" style={styles.dots}>
        {ROOM_IDS.map((id) => (
          <View key={id} style={[styles.dot, { opacity: roomIndex(room) === roomIndex(id) ? 0.95 : 0.32 }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: "hidden", backgroundColor: "#07060A" },
  photo: { width: "100%", height: "100%" },
  dots: { position: "absolute", bottom: 148, alignSelf: "center", flexDirection: "row", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#F7F1E6" },
});
