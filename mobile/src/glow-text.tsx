import React, { useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet, Text, View, type TextStyle } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming, type SharedValue } from "react-native-reanimated";
import { GLOW_FONT_PRESETS, captionChars, type GlowCaptionAnimation, type GlowFont, type GlowPosition, type GlowSticker } from "./glows-model";
import { isRTL } from "./i18n";

const ARABIC = /\p{Script=Arabic}/u;

export function fontStyle(font: GlowFont, color: string, size: number): TextStyle {
  const preset = GLOW_FONT_PRESETS[font] ?? GLOW_FONT_PRESETS.neon;
  const style: TextStyle = {
    fontFamily: Platform.select({ ios: preset.ios, default: preset.android }),
    fontWeight: preset.weight,
    letterSpacing: preset.letterSpacing,
    fontSize: Math.round(size * preset.sizeScale),
    lineHeight: Math.round(size * preset.sizeScale * 1.22),
    color,
    textTransform: preset.uppercase ? "uppercase" : "none",
  };
  if (preset.glow) Object.assign(style, { textShadowColor: color, textShadowRadius: preset.glow, textShadowOffset: { width: 0, height: 0 } });
  else if (preset.offsetShadow) Object.assign(style, { textShadowColor: color === "#111827" ? "#FF2D95" : "rgba(0,0,0,0.75)", textShadowRadius: 0.01, textShadowOffset: { width: 3, height: 3 } });
  else Object.assign(style, { textShadowColor: "rgba(0,0,0,0.35)", textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } });
  return style;
}

const OUTLINE_OFFSETS = [[-1.5, 0], [1.5, 0], [0, -1.5], [0, 1.5], [-1.1, -1.1], [1.1, 1.1], [-1.1, 1.1], [1.1, -1.1]] as const;

/** Text in one of the writing styles. Outline draws offset copies behind a dark fill. */
export function GlowStyledText({ text, font, color, size = 34, align = "center", numberOfLines }: { text: string; font: GlowFont; color: string; size?: number; align?: "start" | "center" | "end"; numberOfLines?: number }) {
  const base = fontStyle(font, color, size);
  const textAlign = align === "start" ? (isRTL() ? "right" : "left") : align === "end" ? (isRTL() ? "left" : "right") : "center";
  if (GLOW_FONT_PRESETS[font]?.outline) {
    return <View>
      {OUTLINE_OFFSETS.map(([x, y], index) => <Text key={index} numberOfLines={numberOfLines} style={[base, { textAlign, position: "absolute", left: x, right: -x, top: y, textShadowRadius: 0 }]}>{text}</Text>)}
      <Text numberOfLines={numberOfLines} style={[base, { textAlign, color: "rgba(10,6,24,0.92)", textShadowRadius: 0 }]}>{text}</Text>
    </View>;
  }
  return <Text numberOfLines={numberOfLines} style={[base, { textAlign }]}>{text}</Text>;
}

function useRepeat(duration: number, enabled: boolean, reverse = true) {
  const value = useSharedValue(0);
  useEffect(() => {
    if (!enabled) { value.value = 1; return; }
    value.value = 0;
    value.value = withRepeat(withTiming(1, { duration, easing: reverse ? Easing.inOut(Easing.sin) : Easing.linear }), -1, reverse);
    return () => cancelAnimation(value);
  }, [duration, enabled, reverse, value]);
  return value;
}

function WaveUnit({ unit, index, clock, style }: { unit: string; index: number; clock: SharedValue<number>; style: TextStyle }) {
  const animated = useAnimatedStyle(() => ({ transform: [{ translateY: Math.sin(clock.value * Math.PI * 2 + index * 0.45) * 5 }] }));
  return <Animated.Text style={[style, animated]}>{unit}</Animated.Text>;
}

function TypewriterCaption({ text, style, playing }: { text: string; style: TextStyle; playing: boolean }) {
  const chars = useMemo(() => captionChars(text), [text]);
  const [count, setCount] = useState(playing ? 0 : chars.length);
  useEffect(() => {
    if (!playing) { setCount(chars.length); return; }
    setCount(0);
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      // Hold the full line for a moment before typing it again.
      setCount(n > chars.length + 30 ? (n = 0) : Math.min(n, chars.length));
    }, 55);
    return () => clearInterval(timer);
  }, [chars, playing]);
  return <Text style={style}>{chars.slice(0, count).join("")}<Text style={{ opacity: 0.7 }}>{count < chars.length ? "▍" : ""}</Text></Text>;
}

function MarqueeCaption({ text, style, playing }: { text: string; style: TextStyle; playing: boolean }) {
  const [box, setBox] = useState(0);
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const rtl = isRTL() || ARABIC.test(text);
  useEffect(() => {
    if (!box || !width || !playing) { x.value = 0; return; }
    const distance = box + width;
    x.value = 0;
    x.value = withRepeat(withTiming(1, { duration: Math.max(4000, distance * 14), easing: Easing.linear }), -1, false);
    return () => cancelAnimation(x);
  }, [box, playing, width, x]);
  const animated = useAnimatedStyle(() => {
    const distance = box + width;
    const offset = box - x.value * distance;
    return { transform: [{ translateX: rtl ? -offset + (box - width) : offset }] };
  });
  return <View style={styles.marquee} onLayout={(e) => setBox(e.nativeEvent.layout.width)}>
    <Animated.View style={[styles.marqueeRow, animated]}>
      <Text numberOfLines={1} style={[style, { flexShrink: 0 }]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>{text}</Text>
    </Animated.View>
  </View>;
}

/**
 * A caption that moves: fade, slide, typewriter, wave, glow pulse or marquee. Smooth sine
 * easing throughout (no springs or bounce). Arabic waves word by word so letters stay joined.
 */
export function GlowCaption({ text, animation, color, position, font = "classic", playing = true }: { text: string; animation: GlowCaptionAnimation; color: string; position: GlowPosition; font?: GlowFont; playing?: boolean }) {
  const enter = useSharedValue(0);
  const loop = useRepeat(animation === "wave" ? 2200 : 2600, playing && (animation === "wave" || animation === "pulse" || animation === "fade"), animation !== "wave");
  useEffect(() => {
    enter.value = 0;
    enter.value = withDelay(120, withTiming(1, { duration: 650, easing: Easing.out(Easing.cubic) }));
  }, [animation, enter, text]);
  const style = { ...fontStyle(font, color, 20), textAlign: "center" as const };
  const container = useAnimatedStyle(() => {
    if (animation === "slide") return { opacity: enter.value, transform: [{ translateY: (1 - enter.value) * 26 }] };
    if (animation === "fade") return { opacity: enter.value * (0.72 + loop.value * 0.28) };
    if (animation === "pulse") return { opacity: enter.value, transform: [{ scale: 1 + loop.value * 0.035 }] };
    return { opacity: enter.value };
  });
  const pulseGlow = useAnimatedStyle(() => ({ opacity: animation === "pulse" ? 0.25 + loop.value * 0.55 : 0 }));
  if (!text.trim()) return null;
  const place = position === "top" ? styles.top : position === "center" ? styles.center : styles.bottom;
  let body: React.ReactNode;
  if (animation === "typewriter") body = <TypewriterCaption text={text} style={style} playing={playing} />;
  else if (animation === "marquee") body = <MarqueeCaption text={text} style={style} playing={playing} />;
  else if (animation === "wave") {
    const units = ARABIC.test(text) ? text.split(/(\s+)/) : captionChars(text);
    body = <View style={styles.waveRow}>{units.map((unit, index) => <WaveUnit key={index} unit={unit} index={index} clock={loop} style={style} />)}</View>;
  } else body = <Text style={style}>{text}</Text>;
  return <Animated.View pointerEvents="none" style={[styles.captionWrap, place, container]}>
    {animation === "pulse" ? <Animated.View style={[styles.pulseHalo, { borderColor: color, shadowColor: color }, pulseGlow]} /> : null}
    <View style={styles.captionPill}>{body}</View>
  </Animated.View>;
}

/** Stickers placed on the Glow (positions are fractions of the canvas). */
export function GlowStickerLayer({ stickers, size }: { stickers: GlowSticker[]; size: { width: number; height: number } }) {
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    {stickers.map((sticker, index) => <Text key={index} style={[styles.sticker, { left: sticker.x * size.width - 24, top: sticker.y * size.height - 24, transform: [{ scale: sticker.scale }, { rotate: sticker.rotate + "deg" }] }]}>{sticker.emoji}</Text>)}
  </View>;
}

const styles = StyleSheet.create({
  captionWrap: { position: "absolute", left: 18, right: 18, alignItems: "center" },
  top: { top: "14%" },
  center: { top: "46%" },
  bottom: { bottom: "16%" },
  captionPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: "rgba(8,6,20,0.32)", maxWidth: "100%", overflow: "hidden" },
  pulseHalo: { position: "absolute", top: -4, bottom: -4, left: -4, right: -4, borderRadius: 20, borderWidth: 1.5, shadowOpacity: 0.9, shadowRadius: 16, shadowOffset: { width: 0, height: 0 } },
  waveRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center" },
  marquee: { width: "100%", overflow: "hidden", height: 30, justifyContent: "center" },
  marqueeRow: { flexDirection: "row", position: "absolute", left: 0 },
  sticker: { position: "absolute", fontSize: 44, width: 48, height: 56, textAlign: "center" },
});

