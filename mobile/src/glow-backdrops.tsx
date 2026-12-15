import React, { useEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { GLOW_BACKGROUNDS, bubbleColors, type GlowBackgroundId, type GlowDesign } from "./glows-model";

/**
 * Living backgrounds for Glows. Everything moves with transforms and opacity driven by
 * Reanimated on the UI thread (no re-renders, no JS per frame), so the drift stays at 60 fps.
 * Motion uses slow sine easing only: no springs, no bounce, no wiggle.
 */

type Size = { width: number; height: number };

/** A slow 0→1→0 loop on the UI thread. */
function useLoop(period: number, calm: boolean, delay = 0) {
  const value = useSharedValue(calm ? 0.5 : 0);
  useEffect(() => {
    if (calm) { value.value = 0.5; return; }
    const start = setTimeout(() => {
      value.value = withRepeat(withTiming(1, { duration: period, easing: Easing.inOut(Easing.sin) }), -1, true);
    }, delay);
    return () => { clearTimeout(start); cancelAnimation(value); };
  }, [calm, delay, period, value]);
  return value;
}

/** A linear 0→1 loop that restarts (for waves that scroll forever). */
function useScroll(period: number, calm: boolean) {
  const value = useSharedValue(0);
  useEffect(() => {
    if (calm) { value.value = 0; return; }
    value.value = withRepeat(withTiming(1, { duration: period, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(value);
  }, [calm, period, value]);
  return value;
}

const BUBBLE_LAYOUT = [
  { x: 0.18, y: 0.2, dx: 0.22, dy: 0.12, size: 0.95, period: 9800, opacity: 0.75 },
  { x: 0.82, y: 0.32, dx: -0.2, dy: 0.16, size: 1.05, period: 11800, opacity: 0.7 },
  { x: 0.3, y: 0.72, dx: 0.18, dy: -0.14, size: 0.9, period: 10600, opacity: 0.65 },
  { x: 0.78, y: 0.85, dx: -0.16, dy: -0.12, size: 0.85, period: 12600, opacity: 0.6 },
  { x: 0.5, y: 0.5, dx: 0.12, dy: 0.18, size: 0.7, period: 9200, opacity: 0.5 },
];

function Bubble({ color, layout, size, calm, index }: { color: string; layout: (typeof BUBBLE_LAYOUT)[number]; size: Size; calm: boolean; index: number }) {
  const t = useLoop(layout.period, calm, index * 350);
  const breathe = useLoop(layout.period * 0.62, calm, index * 500);
  const d = Math.round(Math.max(size.width, size.height) * 0.62 * layout.size);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: size.width * (layout.x + layout.dx * (t.value - 0.5)) - d / 2 },
      { translateY: size.height * (layout.y + layout.dy * Math.sin(t.value * Math.PI)) - d / 2 },
      { scale: 0.9 + breathe.value * 0.2 },
    ],
    opacity: 0.7 + breathe.value * 0.3,
  }));
  const id = "gb" + index + color.slice(1);
  return <Animated.View pointerEvents="none" style={[styles.abs, { width: d, height: d }, style]}>
    <Svg width={d} height={d}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={layout.opacity} />
          <Stop offset="0.35" stopColor={color} stopOpacity={layout.opacity * 0.62} />
          <Stop offset="0.7" stopColor={color} stopOpacity={layout.opacity * 0.18} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={d / 2} cy={d / 2} r={d / 2} fill={"url(#" + id + ")"} />
    </Svg>
  </Animated.View>;
}

/**
 * Soft, blurred colour bubbles drifting behind a photo or video, in the photo's own colours.
 * Feathered radial gradients read as heavy blur on every phone without a blur shader.
 */
export function GlowBubbles({ colors, size, calm = false, base = "#05060F" }: { colors: string[]; size: Size; calm?: boolean; base?: string }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip, { backgroundColor: base }]}>
    {colors.slice(0, BUBBLE_LAYOUT.length).map((color, index) => <Bubble key={index + color} index={index} color={color} layout={BUBBLE_LAYOUT[index]!} size={size} calm={calm} />)}
  </View>;
}

function Gradient({ id, colors, size }: { id: string; colors: string[]; size: Size }) {
  return <Svg width={size.width} height={size.height} style={StyleSheet.absoluteFill}>
    <Defs>
      <LinearGradient id={id} x1="0" y1="0" x2="0.35" y2="1">
        {colors.map((color, index) => <Stop key={index} offset={String(index / Math.max(1, colors.length - 1))} stopColor={color} />)}
      </LinearGradient>
    </Defs>
    <Rect x="0" y="0" width={size.width} height={size.height} fill={"url(#" + id + ")"} />
  </Svg>;
}

/** A fixed skyline (fractions of width and of the skyline height) so every phone draws the same city. */
const SKYLINE: [number, number][] = [
  [0, 0.34], [0.05, 0.52], [0.09, 0.4], [0.13, 0.72], [0.17, 0.48], [0.22, 0.6], [0.26, 0.38], [0.3, 0.86], [0.34, 0.54],
  [0.38, 0.44], [0.62, 0.46], [0.66, 0.66], [0.7, 0.42], [0.74, 1], [0.78, 0.58], [0.82, 0.7], [0.86, 0.44], [0.9, 0.62], [0.95, 0.4],
];

function skylinePath(width: number, horizon: number, tall: number) {
  let d = "M0 " + horizon;
  SKYLINE.forEach(([x, h], index) => {
    const next = index + 1 < SKYLINE.length ? SKYLINE[index + 1]![0] : 1;
    const top = horizon - h * tall;
    d += " L" + (x * width).toFixed(1) + " " + top.toFixed(1) + " L" + (next * width).toFixed(1) + " " + top.toFixed(1);
  });
  return d + " L" + width + " " + horizon + " Z";
}

/**
 * Vice City, redrawn: a dusk sky, a large soft sun sinking behind a dark skyline, a warm haze on
 * the horizon and the sun's reflection shimmering on still water. Gradients and filled shapes
 * only: no strokes or grid lines, so nothing renders as hairlines on any screen density.
 * The halo breathes and the reflection shimmers with slow sine easing (no springs or bounce).
 */
function Synthwave({ size, calm }: { size: Size; calm: boolean }) {
  const breathe = useLoop(6200, calm);
  const shimmer = useLoop(3800, calm, 400);
  const { width, height } = size;
  const horizon = Math.round(height * 0.64);
  const ground = height - horizon;
  const radius = Math.min(width * 0.34, height * 0.2);
  const cx = width / 2;
  const cy = horizon - radius * 0.35;
  const halo = radius * 2.6;
  const skyline = useMemo(() => skylinePath(width, horizon + 1, height * 0.085), [height, horizon, width]);
  const haloStyle = useAnimatedStyle(() => ({ opacity: 0.7 + breathe.value * 0.3, transform: [{ scale: 0.96 + breathe.value * 0.08 }] }));
  const reflectionStyle = useAnimatedStyle(() => ({ opacity: 0.55 + shimmer.value * 0.35, transform: [{ scaleX: 0.92 + shimmer.value * 0.14 }] }));
  const reflectW = radius * 2.2;
  const reflectH = ground * 0.9;
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Animated.View style={[styles.abs, { left: cx - halo, top: cy - halo, width: halo * 2, height: halo * 2 }, haloStyle]}>
      <Svg width={halo * 2} height={halo * 2}>
        <Defs>
          <RadialGradient id="vcHalo" cx="50%" cy="50%" r="50%">
            <Stop offset="0.2" stopColor="#FF8FB8" stopOpacity={0.55} />
            <Stop offset="0.55" stopColor="#FF4F9A" stopOpacity={0.2} />
            <Stop offset="1" stopColor="#FF2D95" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={halo} cy={halo} r={halo} fill="url(#vcHalo)" />
      </Svg>
    </Animated.View>
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="vcSun" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FFF3B0" />
          <Stop offset="0.4" stopColor="#FFC15E" />
          <Stop offset="0.75" stopColor="#FF6F7D" />
          <Stop offset="1" stopColor="#F2338F" />
        </LinearGradient>
        <LinearGradient id="vcHaze" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FF9AC8" stopOpacity={0} />
          <Stop offset="0.7" stopColor="#FF9AC8" stopOpacity={0.4} />
          <Stop offset="1" stopColor="#FFB3A1" stopOpacity={0.55} />
        </LinearGradient>
        <LinearGradient id="vcCity" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#3A0E5E" />
          <Stop offset="1" stopColor="#15042C" />
        </LinearGradient>
        <LinearGradient id="vcWater" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#3B0C5C" />
          <Stop offset="0.3" stopColor="#1C0638" />
          <Stop offset="1" stopColor="#07011A" />
        </LinearGradient>
      </Defs>
      <Circle cx={cx} cy={cy} r={radius} fill="url(#vcSun)" />
      <Rect x={0} y={horizon - height * 0.12} width={width} height={height * 0.12} fill="url(#vcHaze)" />
      <Path d={skyline} fill="url(#vcCity)" />
      <Rect x={0} y={horizon} width={width} height={ground} fill="url(#vcWater)" />
    </Svg>
    <Animated.View style={[styles.abs, { left: cx - reflectW / 2, top: horizon, width: reflectW, height: reflectH }, reflectionStyle]}>
      <Svg width={reflectW} height={reflectH}>
        <Defs>
          <RadialGradient id="vcReflect" cx="50%" cy="0%" rx="50%" ry="100%">
            <Stop offset="0" stopColor="#FFC27A" stopOpacity={0.75} />
            <Stop offset="0.35" stopColor="#FF6F9C" stopOpacity={0.35} />
            <Stop offset="1" stopColor="#FF2D95" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx={reflectW / 2} cy={0} rx={reflectW / 2} ry={reflectH} fill="url(#vcReflect)" />
      </Svg>
    </Animated.View>
  </View>;
}

function AuroraRibbon({ size, color, y, period, index, calm }: { size: Size; color: string; y: number; period: number; index: number; calm: boolean }) {
  const t = useLoop(period, calm, index * 700);
  const w = size.width * 1.8;
  const h = size.height * 0.34;
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: -size.width * 0.4 + (t.value - 0.5) * size.width * 0.35 }, { translateY: size.height * y }, { scaleY: 0.8 + t.value * 0.45 }, { rotate: (t.value - 0.5) * 8 + "deg" }],
    opacity: 0.45 + t.value * 0.4,
  }));
  const id = "aur" + index;
  return <Animated.View style={[styles.abs, { width: w, height: h }, style]}>
    <Svg width={w} height={h}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0" stopColor={color} stopOpacity={0.75} />
          <Stop offset="0.6" stopColor={color} stopOpacity={0.2} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill={"url(#" + id + ")"} />
    </Svg>
  </Animated.View>;
}

function Stars({ size, calm }: { size: Size; calm: boolean }) {
  const twinkle = useLoop(3400, calm);
  const stars = useMemo(() => Array.from({ length: 46 }, (_, i) => {
    const a = Math.sin(i * 12.9898) * 43758.5453;
    const b = Math.sin(i * 78.233) * 12345.6789;
    return { x: (a - Math.floor(a)) * size.width, y: (b - Math.floor(b)) * size.height, r: 0.6 + ((a * 7) % 1 + 1) % 1 * 1.6, odd: i % 2 === 0 };
  }), [size.height, size.width]);
  const oddStyle = useAnimatedStyle(() => ({ opacity: 0.35 + twinkle.value * 0.65 }));
  const evenStyle = useAnimatedStyle(() => ({ opacity: 1 - twinkle.value * 0.6 }));
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    {[true, false].map((odd) => <Animated.View key={String(odd)} style={[StyleSheet.absoluteFill, odd ? oddStyle : evenStyle]}>
      <Svg width={size.width} height={size.height}>{stars.filter((s) => s.odd === odd).map((s, i) => <Circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#FFFFFF" />)}</Svg>
    </Animated.View>)}
  </View>;
}

function Waves({ size, calm }: { size: Size; calm: boolean }) {
  const a = useScroll(9000, calm);
  const b = useScroll(13000, calm);
  const w = size.width;
  const path = (amp: number, base: number) => {
    let d = "M0 " + base;
    for (let x = 0; x <= w * 2; x += w / 8) d += " Q" + (x + w / 16) + " " + (base - amp) + " " + (x + w / 8) + " " + base + " T" + (x + w / 4) + " " + base;
    return d + " V" + size.height + " H0 Z";
  };
  const sa = useAnimatedStyle(() => ({ transform: [{ translateX: -a.value * w }] }));
  const sb = useAnimatedStyle(() => ({ transform: [{ translateX: -(1 - b.value) * w }] }));
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip]}>
    <Animated.View style={[styles.abs, { width: w * 2, height: size.height }, sb]}>
      <Svg width={w * 2} height={size.height}><Path d={path(18, size.height * 0.74)} fill="#90E0EF" fillOpacity={0.18} /></Svg>
    </Animated.View>
    <Animated.View style={[styles.abs, { width: w * 2, height: size.height }, sa]}>
      <Svg width={w * 2} height={size.height}><Path d={path(26, size.height * 0.8)} fill="#48CAE4" fillOpacity={0.24} /></Svg>
    </Animated.View>
  </View>;
}

/** An animated gradient template for Glows without a photo. */
export function GlowTemplateBackground({ id, size, calm = false }: { id: GlowBackgroundId; size: Size; calm?: boolean }) {
  const template = GLOW_BACKGROUNDS[id] ?? GLOW_BACKGROUNDS["vice-city"];
  const shift = useLoop(7000, calm);
  const shiftStyle = useAnimatedStyle(() => ({ opacity: shift.value * 0.55 }));
  const reversed = useMemo(() => [...template.colors].reverse(), [template.colors]);
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip, { backgroundColor: template.colors[0] }]}>
    <Gradient id={"g-" + template.id} colors={template.colors} size={size} />
    <Animated.View style={[StyleSheet.absoluteFill, shiftStyle]}><Gradient id={"g2-" + template.id} colors={reversed} size={size} /></Animated.View>
    {template.scene === "stars" ? <Stars size={size} calm={calm} /> : null}
    {template.scene === "aurora" ? <>
      <AuroraRibbon size={size} color="#34D399" y={0.12} period={8200} index={0} calm={calm} />
      <AuroraRibbon size={size} color="#22D3EE" y={0.26} period={10400} index={1} calm={calm} />
      <AuroraRibbon size={size} color="#A78BFA" y={0.4} period={12200} index={2} calm={calm} />
      <Stars size={size} calm={calm} />
    </> : null}
    <View style={[StyleSheet.absoluteFill, { opacity: template.scene === "synthwave" ? 0.5 : 0.85 }]}><GlowBubbles colors={template.bubbles} size={size} calm={calm} base="transparent" /></View>
    {template.scene === "synthwave" ? <Synthwave size={size} calm={calm} /> : null}
    {template.scene === "waves" ? <Waves size={size} calm={calm} /> : null}
  </View>;
}

/** Background for any Glow: drifting palette bubbles behind media, or the chosen template. */
export function GlowBackdrop({ design, hasMedia, size, calm }: { design: Pick<GlowDesign, "palette" | "background">; hasMedia: boolean; size: Size; calm?: boolean }) {
  if (hasMedia) return <GlowBubbles colors={bubbleColors(design, 5)} size={size} calm={calm} />;
  return <GlowTemplateBackground id={design.background} size={size} calm={calm} />;
}

/** A small static swatch of a template for the picker. */
export function TemplateSwatch({ id, size }: { id: GlowBackgroundId; size: number }) {
  const template = GLOW_BACKGROUNDS[id];
  return <Svg width={size} height={size * 1.4}>
    <Defs>
      <LinearGradient id={"sw-" + id} x1="0" y1="0" x2="0.3" y2="1">
        {template.colors.map((color, index) => <Stop key={index} offset={String(index / (template.colors.length - 1))} stopColor={color} />)}
      </LinearGradient>
    </Defs>
    <Rect x="0" y="0" width={size} height={size * 1.4} rx={12} fill={"url(#sw-" + id + ")"} />
    {template.scene === "synthwave" ? <>
      <Circle cx={size / 2} cy={size * 0.82} r={size * 0.24} fill="#FFB35C" />
      <Rect x="0" y={size * 0.9} width={size} height={size * 0.5} fill="#1C0638" />
    </> : null}
    {template.bubbles.slice(0, 2).map((color, index) => <Circle key={index} cx={size * (0.3 + index * 0.4)} cy={size * (0.35 + index * 0.2)} r={size * 0.18} fill={color} fillOpacity={0.35} />)}
  </Svg>;
}

export type { SharedValue };

const styles = StyleSheet.create({
  abs: { position: "absolute", left: 0, top: 0 },
  clip: { overflow: "hidden" },
});
