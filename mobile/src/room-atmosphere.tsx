/**
 * Focal-point living overlays locked to the photorealistic room plates.
 * Percentage layout, timing-only motion, no WebGL.
 */
import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import type { RoomId } from "./music-model";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

type Box = { w: number; h: number };

function Glow({
  box, x, y, size, color, energy, duration = 1500,
}: {
  box: Box; x: number; y: number; size: number; color: string; energy: number; duration?: number;
}) {
  const pulse = useSharedValue(0.4);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(0.82, { duration, easing: EASE }), -1, true);
  }, [duration, pulse]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(0.9, pulse.value + energy * 0.18),
    transform: [{ scale: 0.94 + pulse.value * 0.1 + energy * 0.05 }],
  }));
  const px = size * Math.min(box.w, box.h);
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x - px / 2,
        top: box.h * y - px / 2,
        width: px,
        height: px,
        borderRadius: px / 2,
        backgroundColor: color,
      }, style]}
    />
  );
}

function Flame({ box, x, y, delay, energy }: { box: Box; x: number; y: number; delay: number; energy: number }) {
  const flicker = useSharedValue(0.55);
  useEffect(() => {
    const timer = setTimeout(() => {
      flicker.value = withRepeat(withTiming(1, { duration: 280 + delay, easing: EASE }), -1, true);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, flicker]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.28 + flicker.value * 0.45 + energy * 0.12,
    transform: [
      { scaleY: 0.82 + flicker.value * 0.28 },
      { scaleX: 0.9 + (1 - flicker.value) * 0.16 },
      { translateY: (1 - flicker.value) * 6 },
    ],
  }));
  const w = box.w * 0.045;
  const h = box.h * 0.07;
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x - w / 2,
        top: box.h * y - h,
        width: w,
        height: h,
        borderRadius: w,
        backgroundColor: "rgba(255, 168, 64, 0.55)",
      }, style]}
    />
  );
}

function Steam({ box, x, y, delay }: { box: Box; x: number; y: number; delay: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      t.value = withRepeat(withTiming(1, { duration: 2800, easing: EASE }), -1, false);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value < 0.15 ? t.value * 3 : (1 - t.value) * 0.55,
    transform: [
      { translateX: Math.sin(t.value * 6.2) * 8 },
      { translateY: -t.value * box.h * 0.08 },
      { rotate: `${Math.sin(t.value * 4) * 12}deg` },
      { scaleX: 0.7 + t.value * 0.6 },
    ],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x,
        top: box.h * y,
        width: 10,
        height: 22,
        borderRadius: 10,
        backgroundColor: "rgba(245, 240, 232, 0.28)",
      }, style]}
    />
  );
}

function Ember({ box, x, y, delay }: { box: Box; x: number; y: number; delay: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      t.value = withRepeat(withTiming(1, { duration: 2200 + delay, easing: EASE }), -1, false);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.2 + (1 - t.value) * 0.7,
    transform: [
      { translateX: Math.sin(t.value * 5 + delay) * 10 },
      { translateY: -t.value * box.h * 0.12 },
    ],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x,
        top: box.h * y,
        width: 3,
        height: 3,
        borderRadius: 3,
        backgroundColor: "rgba(255, 196, 92, 0.9)",
      }, style]}
    />
  );
}

function Snow({ box, x, delay }: { box: Box; x: number; delay: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      t.value = withRepeat(withTiming(1, { duration: 4200 + delay, easing: EASE }), -1, false);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.25 + (1 - Math.abs(t.value - 0.5)) * 0.5,
    transform: [
      { translateX: Math.sin(t.value * 5) * 5 },
      { translateY: t.value * box.h * 0.26 },
    ],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x,
        top: box.h * 0.08,
        width: 2.4,
        height: 2.4,
        borderRadius: 2,
        backgroundColor: "rgba(232, 240, 255, 0.85)",
      }, style]}
    />
  );
}

function Rain({ box, x, delay }: { box: Box; x: number; delay: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withRepeat(withTiming(1, { duration: 980 + delay, easing: Easing.linear }), -1, false);
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.22,
    transform: [{ translateY: t.value * box.h * 0.58 }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x,
        top: box.h * 0.02,
        width: 1.5,
        height: 18,
        borderRadius: 2,
        backgroundColor: "rgba(198, 222, 246, 0.55)",
      }, style]}
    />
  );
}

function Twinkle({ box, x, y, delay }: { box: Box; x: number; y: number; delay: number }) {
  const glow = useSharedValue(0.18);
  useEffect(() => {
    const timer = setTimeout(() => {
      glow.value = withRepeat(withTiming(0.95, { duration: 800 + delay, easing: EASE }), -1, true);
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, glow]);
  const style = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{
        position: "absolute",
        left: box.w * x,
        top: box.h * y,
        width: 2.5,
        height: 2.5,
        borderRadius: 2,
        backgroundColor: "#F4F7FF",
      }, style]}
    />
  );
}

export function RoomAtmosphere({ room, energy, width, height }: { room: RoomId; energy: number; width: number; height: number }) {
  const box = { w: Math.max(1, width), h: Math.max(1, height) };
  if (room === "fireplace") {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Glow box={box} x={0.50} y={0.52} size={0.42} color="rgba(255, 132, 42, 0.26)" energy={energy} duration={900} />
        <Flame box={box} x={0.46} y={0.545} delay={40} energy={energy} />
        <Flame box={box} x={0.50} y={0.535} delay={120} energy={energy} />
        <Flame box={box} x={0.54} y={0.548} delay={80} energy={energy} />
        <Flame box={box} x={0.49} y={0.555} delay={180} energy={energy} />
        {[0.46, 0.49, 0.52, 0.55, 0.48, 0.53].map((x, i) => <Ember key={x} box={box} x={x} y={0.50} delay={i * 160} />)}
        {[0.84, 0.88, 0.91, 0.86, 0.93, 0.89].map((x, i) => <Snow key={x} box={box} x={x} delay={i * 220} />)}
        <Steam box={box} x={0.70} y={0.80} delay={0} />
        <Steam box={box} x={0.73} y={0.79} delay={400} />
        <Steam box={box} x={0.715} y={0.81} delay={800} />
      </View>
    );
  }
  if (room === "loft") {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {[0.40, 0.46, 0.52, 0.58, 0.64, 0.70, 0.76, 0.82, 0.88, 0.50, 0.67, 0.79].map((x, i) => (
          <Rain key={x} box={box} x={x} delay={(i % 5) * 90} />
        ))}
        <Twinkle box={box} x={0.48} y={0.28} delay={80} />
        <Twinkle box={box} x={0.61} y={0.22} delay={200} />
        <Twinkle box={box} x={0.73} y={0.31} delay={140} />
        <Twinkle box={box} x={0.84} y={0.26} delay={260} />
        <Twinkle box={box} x={0.55} y={0.36} delay={180} />
        <Glow box={box} x={0.18} y={0.46} size={0.22} color="rgba(255, 196, 120, 0.16)" energy={energy} />
        <Steam box={box} x={0.86} y={0.84} delay={0} />
        <Steam box={box} x={0.89} y={0.83} delay={500} />
      </View>
    );
  }
  if (room === "lounge") {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Steam box={box} x={0.40} y={0.70} delay={0} />
        <Steam box={box} x={0.43} y={0.69} delay={360} />
        <Steam box={box} x={0.415} y={0.71} delay={720} />
        <Glow box={box} x={0.14} y={0.58} size={0.10} color="rgba(255, 176, 84, 0.22)" energy={energy} duration={700} />
        <Glow box={box} x={0.28} y={0.56} size={0.09} color="rgba(255, 176, 84, 0.2)" energy={energy} duration={820} />
        <Glow box={box} x={0.52} y={0.60} size={0.10} color="rgba(255, 186, 96, 0.22)" energy={energy} duration={760} />
        <Glow box={box} x={0.68} y={0.60} size={0.10} color="rgba(255, 186, 96, 0.2)" energy={energy} duration={880} />
        <Glow box={box} x={0.20} y={0.08} size={0.12} color="rgba(255, 196, 120, 0.16)" energy={energy} duration={1100} />
        <Glow box={box} x={0.42} y={0.12} size={0.13} color="rgba(255, 196, 120, 0.16)" energy={energy} duration={980} />
        <Glow box={box} x={0.78} y={0.10} size={0.13} color="rgba(255, 196, 120, 0.16)" energy={energy} duration={1240} />
      </View>
    );
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Steam box={box} x={0.36} y={0.74} delay={0} />
      <Steam box={box} x={0.39} y={0.73} delay={420} />
      <Steam box={box} x={0.375} y={0.75} delay={780} />
      <Glow box={box} x={0.86} y={0.40} size={0.20} color="rgba(255, 196, 110, 0.2)" energy={energy} duration={1800} />
      {[
        [0.18, 0.08], [0.28, 0.12], [0.36, 0.06], [0.44, 0.14], [0.22, 0.18],
        [0.52, 0.09], [0.14, 0.16], [0.40, 0.20], [0.31, 0.05], [0.48, 0.17],
        [0.25, 0.11], [0.58, 0.13],
      ].map(([x, y], i) => <Twinkle key={`${x}-${y}`} box={box} x={x!} y={y!} delay={i * 90} />)}
    </View>
  );
}
