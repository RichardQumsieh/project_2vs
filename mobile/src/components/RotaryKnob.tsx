import React, { useMemo, useRef } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { knobArcPath, knobFromAngle, knobFromVerticalDrag } from "../rotary-knob-math";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function RotaryKnob({
  label,
  value,
  min,
  max,
  defaultValue,
  onChange,
  format,
  color = "#C4A574",
  ink = "#F7F1E6",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  onChange: (next: number) => void;
  format?: (value: number) => string;
  color?: string;
  ink?: string;
}) {
  const start = useRef({ value, y: 0, x: 0 });
  const live = useRef({ value, min, max, onChange });
  live.current = { value, min, max, onChange };
  const lastTap = useRef(0);
  const glow = useSharedValue(0);
  const size = 72;
  const path = useMemo(() => knobArcPath(size / 2, size / 2, 28, value, min, max), [value, min, max]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 + glow.value * 0.04 }] }));

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => {
      start.current = { value: live.current.value, y: event.nativeEvent.pageY, x: event.nativeEvent.pageX };
      glow.value = withTiming(1, { duration: 160, easing: EASE });
    },
    onPanResponderMove: (event, gesture) => {
      const { min: lo, max: hi, onChange: emit } = live.current;
      if (Math.abs(gesture.dy) >= Math.abs(gesture.dx)) {
        emit(knobFromVerticalDrag(start.current.value, gesture.dy, lo, hi));
        return;
      }
      const cx = event.nativeEvent.locationX - size / 2;
      const cy = event.nativeEvent.locationY - size / 2;
      emit(knobFromAngle(Math.atan2(cy, cx), lo, hi));
    },
    onPanResponderRelease: () => {
      glow.value = withTiming(0, { duration: 180, easing: EASE });
    },
    onPanResponderTerminate: () => {
      glow.value = withTiming(0, { duration: 180, easing: EASE });
    },
  }), [glow]);

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        onPress={() => {
          const now = Date.now();
          if (now - lastTap.current < 280) onChange(defaultValue);
          lastTap.current = now;
        }}
      >
        <Animated.View {...responder.panHandlers} style={[styles.knob, style]}>
          <Svg width={size} height={size}>
            <Circle cx={size / 2} cy={size / 2} r={30} stroke="rgba(255,255,255,0.12)" strokeWidth={4} fill="rgba(12,10,14,0.55)" />
            <Path d={path} stroke={color} strokeWidth={4} fill="none" strokeLinecap="round" />
            <Circle cx={size / 2} cy={size / 2} r={16} fill="#1A1612" />
          </Svg>
        </Animated.View>
      </Pressable>
      <Pressable onPress={() => onChange(defaultValue)} accessibilityLabel={`${label} reset`}>
        <Text style={[styles.label, { color: ink }]}>{label}</Text>
        <Text style={[styles.value, { color: ink }]}>{format ? format(value) : value.toFixed(2)}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 84, alignItems: "center", gap: 4 },
  knob: { width: 72, height: 72, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 10, fontWeight: "700", textAlign: "center" },
  value: { fontSize: 10, opacity: 0.72, textAlign: "center" },
});
