/**
 * Focal-point living overlays locked to the photorealistic room plates.
 * Cover-mapped coordinates, timing-only motion, no WebGL.
 */
import React, { createContext, useContext, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { roomValue, type RoomDisplay } from "./music-room-motion";
import type { RoomId } from "./music-model";
import {
  coverFrame,
  photoPoint,
  photoRect,
  ROOM_FOCALS,
  type CoverFrame,
} from "./room-cover";

export const ROOM_EASE = Easing.bezierFn(0.22, 1, 0.36, 1);
const LINEAR = (progress: number) => {
  "worklet";
  return progress;
};

type Motion = { display: SharedValue<RoomDisplay>; start: number };
const MotionContext = createContext<Motion | null>(null);

function useMotion(): Motion {
  const motion = useContext(MotionContext);
  if (!motion) throw new Error("Room effects require a Music Studio timeline.");
  return motion;
}

function Glow({
  frame,
  x,
  y,
  size,
  color,
  duration = 1500,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  size: number;
  color: string;
  duration?: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0.38,
      0.86,
      duration,
      0,
      true,
      ROOM_EASE,
    );
    return {
      opacity: Math.min(0.92, v + display.value.energy * 0.16),
      transform: [{ scale: 0.92 + v * 0.12 + display.value.energy * 0.04 }],
    };
  });
  const px = size * Math.min(frame.drawnW, frame.drawnH);
  const point = photoPoint(frame, x, y);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: point.x - px / 2,
          top: point.y - px / 2,
          width: px,
          height: px,
          borderRadius: px / 2,
          backgroundColor: color,
        },
        style,
      ]}
    />
  );
}

function FlameTongue({
  frame,
  x,
  y,
  delay,
  scale = 1,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  delay: number;
  scale?: number;
}) {
  const { display, start } = useMotion();
  const outer = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0.5,
      1,
      240 + delay,
      delay,
      true,
      ROOM_EASE,
    );
    return {
      opacity: 0.32 + v * 0.42 + display.value.energy * 0.1,
      transform: [
        { scaleY: 0.78 + v * 0.34 },
        { scaleX: 0.86 + (1 - v) * 0.2 },
        { translateY: (1 - v) * 7 },
        { rotate: `${(v - 0.5) * 8}deg` },
      ],
    };
  });
  const inner = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0.5,
      1,
      240 + delay,
      delay,
      true,
      ROOM_EASE,
    );
    return {
      opacity: 0.4 + v * 0.5,
      transform: [{ scaleY: 0.7 + v * 0.28 }, { translateY: (1 - v) * 4 }],
    };
  });
  const w = frame.drawnW * 0.038 * scale;
  const h = frame.drawnH * 0.078 * scale;
  const point = photoPoint(frame, x, y);
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: point.x - w / 2,
            top: point.y - h,
            width: w,
            height: h,
            borderTopLeftRadius: w,
            borderTopRightRadius: w,
            borderBottomLeftRadius: w * 0.45,
            borderBottomRightRadius: w * 0.45,
            backgroundColor: "rgba(255, 132, 36, 0.62)",
          },
          outer,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: point.x - w * 0.22,
            top: point.y - h * 0.72,
            width: w * 0.44,
            height: h * 0.62,
            borderRadius: w,
            backgroundColor: "rgba(255, 226, 140, 0.78)",
          },
          inner,
        ]}
      />
    </>
  );
}

function HeatShimmer({
  frame,
  x,
  y,
  delay,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  delay: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0,
      1,
      1600 + delay,
      delay,
      true,
      ROOM_EASE,
    );
    return {
      opacity: 0.08 + v * 0.1,
      transform: [{ translateX: (v - 0.5) * 10 }, { scaleX: 0.92 + v * 0.16 }],
    };
  });
  const point = photoPoint(frame, x, y);
  const w = frame.drawnW * 0.16;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: point.x - w / 2,
          top: point.y,
          width: w,
          height: 7,
          borderRadius: 8,
          backgroundColor: "rgba(255, 196, 120, 0.35)",
        },
        style,
      ]}
    />
  );
}

function Steam({
  frame,
  x,
  y,
  delay,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  delay: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0,
      1,
      2900,
      delay,
      false,
      ROOM_EASE,
    );
    return {
      opacity: v < 0.12 ? v * 3.2 : (1 - v) * 0.5,
      transform: [
        { translateX: Math.sin(v * 6.4) * 9 },
        { translateY: -v * frame.drawnH * 0.075 },
        { rotate: `${Math.sin(v * 4.2) * 16}deg` },
        { scaleX: 0.65 + v * 0.7 },
        { scaleY: 0.8 + v * 0.55 },
      ],
    };
  });
  const point = photoPoint(frame, x, y);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: point.x,
          top: point.y,
          width: 9,
          height: 24,
          borderRadius: 10,
          backgroundColor: "rgba(245, 240, 232, 0.32)",
        },
        style,
      ]}
    />
  );
}

function Ember({
  frame,
  x,
  y,
  delay,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  delay: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0,
      1,
      2100 + delay,
      delay,
      false,
      ROOM_EASE,
    );
    return {
      opacity: 0.18 + (1 - v) * 0.75,
      transform: [
        { translateX: Math.sin(v * 5.2 + delay) * 11 },
        { translateY: -v * frame.drawnH * 0.11 },
        { scale: 1 - v * 0.45 },
      ],
    };
  });
  const point = photoPoint(frame, x, y);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: point.x,
          top: point.y,
          width: 3.2,
          height: 3.2,
          borderRadius: 3,
          backgroundColor: "rgba(255, 196, 92, 0.92)",
        },
        style,
      ]}
    />
  );
}

function Snow({
  frame,
  x,
  delay,
}: {
  frame: CoverFrame;
  x: number;
  delay: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0,
      1,
      4300 + delay,
      delay,
      false,
      ROOM_EASE,
    );
    return {
      opacity: 0.28 + (1 - Math.abs(v - 0.5)) * 0.5,
      transform: [
        { translateX: Math.sin(v * 5) * 6 },
        { translateY: v * frame.drawnH * 0.34 },
      ],
    };
  });
  const point = photoPoint(frame, x, 0.04);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: point.x,
          top: point.y,
          width: 2.6,
          height: 2.6,
          borderRadius: 2,
          backgroundColor: "rgba(232, 240, 255, 0.88)",
        },
        style,
      ]}
    />
  );
}

function RainDrop({
  frame,
  x,
  delay,
}: {
  frame: CoverFrame;
  x: number;
  delay: number;
}) {
  const { display, start } = useMotion();
  const streak = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0,
      1,
      1400 + delay,
      0,
      false,
      LINEAR,
    );
    return {
      opacity: 0.18 + (1 - Math.abs(v - 0.45)) * 0.22,
      transform: [{ translateY: v * frame.drawnH * 0.58 }],
    };
  });
  const bead = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0,
      1,
      1400 + delay,
      0,
      false,
      LINEAR,
    );
    return {
      opacity: 0.35 + (1 - v) * 0.4,
      transform: [
        { translateY: v * frame.drawnH * 0.58 },
        { translateX: Math.sin(v * 8) * 1.4 },
      ],
    };
  });
  const point = photoPoint(frame, x, 0.02);
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: point.x,
            top: point.y,
            width: 1.6,
            height: 22,
            borderRadius: 2,
            backgroundColor: "rgba(198, 222, 246, 0.5)",
          },
          streak,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: point.x - 0.6,
            top: point.y + 18,
            width: 3.2,
            height: 4.4,
            borderRadius: 3,
            backgroundColor: "rgba(226, 240, 255, 0.72)",
          },
          bead,
        ]}
      />
    </>
  );
}

function Twinkle({
  frame,
  x,
  y,
  delay,
  color = "#F4F7FF",
  size = 2.5,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  delay: number;
  color?: string;
  size?: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(display.value.time - start, 0.16, 0.96, 780 + delay, delay, true, ROOM_EASE);
    return {
      opacity: v,
      transform: [{ scale: 0.7 + v * 0.5 }],
    };
  });
  const point = photoPoint(frame, x, y);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: point.x,
          top: point.y,
          width: size,
          height: size,
          borderRadius: size,
          backgroundColor: color,
        },
        style,
      ]}
    />
  );
}

function CandleFlame({
  frame,
  x,
  y,
  delay,
}: {
  frame: CoverFrame;
  x: number;
  y: number;
  delay: number;
}) {
  const { display, start } = useMotion();
  const style = useAnimatedStyle(() => {
    const v = roomValue(
      display.value.time - start,
      0.45,
      1,
      320 + delay,
      delay,
      true,
      ROOM_EASE,
    );
    return {
      opacity: 0.35 + v * 0.45 + display.value.energy * 0.08,
      transform: [
        { scaleY: 0.82 + v * 0.28 },
        { scaleX: 0.9 + (1 - v) * 0.14 },
      ],
    };
  });
  const point = photoPoint(frame, x, y);
  return (
    <>
      <Glow
        frame={frame}
        x={x}
        y={y}
        size={0.09}
        color="rgba(255, 176, 84, 0.22)"
        duration={680 + delay}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: point.x - 2.2,
            top: point.y - 9,
            width: 4.4,
            height: 10,
            borderRadius: 4,
            backgroundColor: "rgba(255, 214, 130, 0.8)",
          },
          style,
        ]}
      />
    </>
  );
}

export const RoomAtmosphere = React.memo(function RoomAtmosphere({
  room,
  width,
  height,
  display,
  start,
}: {
  room: RoomId;
  width: number;
  height: number;
  display: SharedValue<RoomDisplay>;
  start: number;
}) {
  const frame = useMemo(() => coverFrame(width, height), [width, height]);
  const motion = useMemo(() => ({ display, start }), [display, start]);
  return (
    <MotionContext.Provider value={motion}>
      <RoomEffects room={room} frame={frame} />
    </MotionContext.Provider>
  );
});

function RoomEffects({ room, frame }: { room: RoomId; frame: CoverFrame }) {
  if (room === "fireplace") {
    const window = photoRect(frame, ROOM_FOCALS.fireplace.window);
    const fire = ROOM_FOCALS.fireplace.fire;
    const mug = ROOM_FOCALS.fireplace.mug;
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Glow
          frame={frame}
          x={fire.x}
          y={fire.y}
          size={0.44}
          color="rgba(255, 132, 42, 0.28)"
          duration={860}
        />
        <HeatShimmer frame={frame} x={0.5} y={0.5} delay={0} />
        <HeatShimmer frame={frame} x={0.49} y={0.525} delay={220} />
        <FlameTongue
          frame={frame}
          x={0.455}
          y={0.605}
          delay={40}
          scale={0.92}
        />
        <FlameTongue frame={frame} x={0.5} y={0.595} delay={110} scale={1.12} />
        <FlameTongue frame={frame} x={0.545} y={0.608} delay={70} />
        <FlameTongue
          frame={frame}
          x={0.488}
          y={0.618}
          delay={170}
          scale={0.8}
        />
        {[0.46, 0.49, 0.52, 0.55, 0.5].map((x, i) => (
          <Ember key={x} frame={frame} x={x} y={0.615} delay={i * 150} />
        ))}
        <View pointerEvents="none" style={[styles.clip, window]}>
          {[0.18, 0.38, 0.55, 0.72, 0.88].map((x, i) => (
            <Snow
              key={x}
              frame={{
                ...frame,
                offsetX: 0,
                offsetY: 0,
                drawnW: window.width,
                drawnH: window.height,
              }}
              x={x}
              delay={i * 240}
            />
          ))}
        </View>
        <Steam frame={frame} x={mug.x - 0.012} y={mug.y} delay={0} />
        <Steam frame={frame} x={mug.x + 0.01} y={mug.y - 0.008} delay={380} />
        <Steam frame={frame} x={mug.x} y={mug.y + 0.006} delay={760} />
      </View>
    );
  }

  if (room === "loft") {
    const glass = photoRect(frame, ROOM_FOCALS.loft.glass);
    const mug = ROOM_FOCALS.loft.mug;
    const rainFrame = {
      offsetX: 0,
      offsetY: 0,
      drawnW: glass.width,
      drawnH: glass.height,
    };
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View pointerEvents="none" style={[styles.clip, glass]}>
          {[
            0.08, 0.16, 0.24, 0.33, 0.42, 0.51, 0.6, 0.69, 0.78, 0.87, 0.2,
            0.73,
          ].map((x, i) => (
            <RainDrop key={x} frame={rainFrame} x={x} delay={(i % 5) * 110} />
          ))}
        </View>
        {ROOM_FOCALS.loft.city.map(([x, y], i) => (
          <Twinkle
            key={`${x}-${y}`}
            frame={frame}
            x={x}
            y={y}
            delay={i * 90}
            color="#FFE7B0"
            size={2.8}
          />
        ))}
        <Steam frame={frame} x={mug.x - 0.01} y={mug.y} delay={0} />
        <Steam frame={frame} x={mug.x + 0.008} y={mug.y - 0.006} delay={460} />
        <Steam frame={frame} x={mug.x} y={mug.y + 0.004} delay={820} />
      </View>
    );
  }

  if (room === "lounge") {
    const cup = ROOM_FOCALS.lounge.cup;
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Steam frame={frame} x={cup.x - 0.012} y={cup.y} delay={0} />
        <Steam frame={frame} x={cup.x + 0.01} y={cup.y - 0.008} delay={340} />
        <Steam frame={frame} x={cup.x} y={cup.y + 0.006} delay={680} />
        <Steam frame={frame} x={cup.x + 0.004} y={cup.y - 0.004} delay={980} />
        {ROOM_FOCALS.lounge.candles.map(([x, y], i) => (
          <CandleFlame
            key={`${x}-${y}`}
            frame={frame}
            x={x}
            y={y}
            delay={i * 80}
          />
        ))}
        {ROOM_FOCALS.lounge.pendants.map(([x, y], i) => (
          <Glow
            key={`${x}-${y}`}
            frame={frame}
            x={x}
            y={y}
            size={0.12}
            color="rgba(255, 196, 120, 0.18)"
            duration={980 + i * 140}
          />
        ))}
      </View>
    );
  }

  const mug = ROOM_FOCALS.observatory.mug;
  const lantern = ROOM_FOCALS.observatory.lantern;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Steam frame={frame} x={mug.x - 0.01} y={mug.y} delay={0} />
      <Steam frame={frame} x={mug.x + 0.01} y={mug.y - 0.008} delay={400} />
      <Steam frame={frame} x={mug.x} y={mug.y + 0.005} delay={760} />
      <Glow
        frame={frame}
        x={lantern.x}
        y={lantern.y}
        size={0.22}
        color="rgba(255, 196, 110, 0.24)"
        duration={1900}
      />
      {ROOM_FOCALS.observatory.stars.map(([x, y], i) => (
        <Twinkle key={`${x}-${y}`} frame={frame} x={x} y={y} delay={i * 85} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { position: "absolute", overflow: "hidden" },
});
