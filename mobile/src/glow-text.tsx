import React, { useEffect, useMemo, useState } from "react";
import { Platform, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming, type SharedValue } from "react-native-reanimated";
import { layerBand, richSegments, safeRichRuns } from "./glow-layout";
import { GLOW_FONT_PRESETS, captionChars, type GlowCaptionAnimation, type GlowFont, type GlowSticker, type GlowTextBoxStyle, type GlowTransform } from "./glows-model";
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
export function GlowStyledText({ text, font, color, size = 34, align = "center", numberOfLines, rich = false }: { text: string; font: GlowFont; color: string; size?: number; align?: "start" | "center" | "end"; numberOfLines?: number; rich?: boolean }) {
  const Body = rich ? RichText : PlainText;
  const base = fontStyle(font, color, size);
  const textAlign = align === "start" ? (isRTL() ? "right" : "left") : align === "end" ? (isRTL() ? "left" : "right") : "center";
  if (GLOW_FONT_PRESETS[font]?.outline) {
    return <View>
      {OUTLINE_OFFSETS.map(([x, y], index) => <Body key={index} text={text} numberOfLines={numberOfLines} style={[base, { textAlign, position: "absolute", left: x, right: -x, top: y, textShadowRadius: 0 }]} />)}
      <Body text={text} numberOfLines={numberOfLines} style={[base, { textAlign, color: "rgba(10,6,24,0.92)", textShadowRadius: 0 }]} />
    </View>;
  }
  return <Body text={text} numberOfLines={numberOfLines} style={[base, { textAlign }]} />;
}

function PlainText({ text, style, numberOfLines }: { text: string; style: StyleProp<TextStyle>; numberOfLines?: number }) {
  return <Text style={style} numberOfLines={numberOfLines}>{text}</Text>;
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
  const [size, setSize] = useState({ width: 0, height: 0 });
  const x = useSharedValue(0);
  const rtl = isRTL() || ARABIC.test(text);
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const fallbackHeight = Math.ceil(((style.lineHeight ?? (style.fontSize ?? 24) * 1.25) * Math.max(1, lines.length)) + 6);

  useEffect(() => {
    if (!box || !size.width || !playing) { x.value = 0; return; }
    const distance = box + size.width;
    x.value = 0;
    x.value = withRepeat(withTiming(1, { duration: Math.max(4000, distance * 14), easing: Easing.linear }), -1, false);
    return () => cancelAnimation(x);
  }, [box, playing, size.width, x]);

  const animated = useAnimatedStyle(() => {
    const distance = box + size.width;
    const offset = box - x.value * distance;
    return { transform: [{ translateX: rtl ? -offset + (box - size.width) : offset }] };
  });

  return (
    <View
      style={[styles.marquee, { minHeight: Math.max(size.height, fallbackHeight) }]}
      onLayout={(e) => setBox(e.nativeEvent.layout.width)}
    >
      {/* Horizontal ScrollView gives the child Text unconstrained width on Android & iOS so long text never truncates with "..." */}
      <ScrollView
        horizontal
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        pointerEvents="none"
        contentContainerStyle={styles.marqueeTrack}
      >
        <Animated.View
          style={[styles.marqueeRow, animated]}
          onLayout={(e) => {
            const { width: w, height: h } = e.nativeEvent.layout;
            setSize((prev) => (Math.abs(prev.width - w) > 1 || Math.abs(prev.height - h) > 1 ? { width: w, height: h } : prev));
          }}
        >
          {lines.map((line, idx) => (
            <Text key={idx} style={[style, styles.marqueeLine]}>{line || " "}</Text>
          ))}
        </Animated.View>
      </ScrollView>
    </View>
  );
}

/**
 * Text with links and @mentions picked out: links underlined, mentions bold. Taps are handled
 * by the viewer's link chips, so this stays a plain Text that never steals the tap-to-advance.
 */
export function RichText({ text, style, numberOfLines }: { text: string; style: StyleProp<TextStyle>; numberOfLines?: number }) {
  const segments = useMemo(() => safeRichRuns(richSegments(text)), [text]);
  if (segments.length === 1 && segments[0]!.kind === "text") return <Text style={style} numberOfLines={numberOfLines}>{text}</Text>;
  return <Text style={style} numberOfLines={numberOfLines}>
    {segments.map((segment, index) => segment.kind === "text" ? segment.text : <Text key={index} style={segment.kind === "link" ? styles.link : styles.mention}>{segment.text}</Text>)}
  </Text>;
}

/**
 * Text that can move: fade, slide, typewriter, wave, glow pulse or marquee ("none" stays still).
 * Smooth sine easing throughout (no springs or bounce). Arabic waves word by word so letters stay
 * joined. Used for the main text of a text Glow and for captions (with a soft pill behind).
 */
function contrastOn(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#0B0820";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58 ? "#0B0820" : "#FFFFFF";
}

export function GlowAnimatedText({ text, animation, color, font, size, align = "center", playing = true, pill = false, boxStyle, maxWidth }: {
  text: string; animation: GlowCaptionAnimation; color: string; font: GlowFont; size: number; align?: "start" | "center" | "end"; playing?: boolean; pill?: boolean; boxStyle?: GlowTextBoxStyle; maxWidth: number;
}) {
  const enter = useSharedValue(0);
  const loop = useRepeat(animation === "wave" ? 2200 : 2600, playing && (animation === "wave" || animation === "pulse" || animation === "fade"), animation !== "wave");
  useEffect(() => {
    enter.value = 0;
    enter.value = withDelay(120, withTiming(1, { duration: 650, easing: Easing.out(Easing.cubic) }));
  }, [animation, enter, text]);
  const resolvedBox: GlowTextBoxStyle = boxStyle ?? (pill ? "pill" : "none");
  const fgColor = resolvedBox === "highlight" ? contrastOn(color) : color;
  const textAlign = align === "start" ? (isRTL() ? "right" : "left") : align === "end" ? (isRTL() ? "left" : "right") : "center";
  const style: TextStyle = { ...fontStyle(font, fgColor, size), textAlign };
  const container = useAnimatedStyle(() => {
    if (animation === "slide") return { opacity: enter.value, transform: [{ translateY: (1 - enter.value) * 26 }] };
    if (animation === "fade") return { opacity: enter.value * (0.72 + loop.value * 0.28) };
    if (animation === "pulse") return { opacity: enter.value, transform: [{ scale: 1 + loop.value * 0.035 }] };
    return { opacity: animation === "none" ? 1 : enter.value };
  });
  const pulseGlow = useAnimatedStyle(() => ({ opacity: animation === "pulse" ? 0.25 + loop.value * 0.55 : 0 }));
  if (!text.trim()) return null;
  const hasBox = resolvedBox !== "none";
  const inner = maxWidth - (hasBox ? 28 : 0);
  let body: React.ReactNode;
  if (animation === "typewriter") body = <TypewriterCaption text={text} style={style} playing={playing} />;
  else if (animation === "marquee") body = <View style={{ width: inner }}><MarqueeCaption text={text} style={style} playing={playing} /></View>;
  else if (animation === "wave") {
    if (ARABIC.test(text)) {
      const words = text.split(/(\s+)/);
      body = (
        <View style={[styles.waveRow, { maxWidth: inner }]}>
          {words.map((unit, index) => (
            <WaveUnit key={index} unit={unit} index={index} clock={loop} style={{ ...style, flexShrink: 1, maxWidth: inner }} />
          ))}
        </View>
      );
    } else {
      // Group into words so normal words wrap at word boundaries, while overly long single words still break cleanly inside maxWidth.
      const tokens = text.split(/(\s+)/);
      let charIndex = 0;
      body = (
        <View style={[styles.waveRow, { maxWidth: inner }]}>
          {tokens.map((token, tokenIdx) => {
            if (!token) return null;
            if (/^\s+$/.test(token)) {
              const idx = charIndex++;
              return <WaveUnit key={`s-${tokenIdx}`} unit={token} index={idx} clock={loop} style={style} />;
            }
            const chars = captionChars(token);
            const start = charIndex;
            charIndex += chars.length;
            return (
              <View key={`w-${tokenIdx}`} style={[styles.waveWord, { maxWidth: inner }]}>
                {chars.map((ch, i) => (
                  <WaveUnit key={i} unit={ch} index={start + i} clock={loop} style={style} />
                ))}
              </View>
            );
          })}
        </View>
      );
    }
  } else body = <GlowStyledText text={text} font={font} color={fgColor} size={size} align={align} rich />;
  const boxViewStyle = resolvedBox === "pill"
    ? styles.captionPill
    : resolvedBox === "highlight"
      ? [styles.highlightBox, { backgroundColor: color }]
      : resolvedBox === "outline"
        ? [styles.outlineBox, { borderColor: color }]
        : null;
  return <Animated.View pointerEvents="none" style={[styles.animatedWrap, container]}>
    {animation === "pulse" ? <Animated.View style={[styles.pulseHalo, { borderColor: color, shadowColor: color }, pulseGlow]} /> : null}
    <View style={[boxViewStyle, { maxWidth }]}>{body}</View>
  </Animated.View>;
}

/**
 * Places a layer by its free transform: centred on (x, y) as fractions of the canvas, then
 * scaled and rotated about its own centre. The zero-height row keeps the box shrink-wrapped to
 * the text (up to maxWidth) and centred on the point, identically in the composer and viewer.
 */
export function GlowLayer({ transform, canvas, children, pointerEvents = "none" }: { transform: GlowTransform; canvas: { width: number; height: number }; children: React.ReactNode; pointerEvents?: "none" | "box-none" | "auto" }) {
  return <View pointerEvents={pointerEvents === "auto" ? "box-none" : pointerEvents} style={[styles.layerRow, { width: canvas.width, ...layerBand(transform.y, canvas), transform: [{ translateX: (transform.x - 0.5) * canvas.width }] }]}>
    <View pointerEvents={pointerEvents} style={{ transform: [{ scale: transform.scale }, { rotate: transform.rotate + "deg" }] }}>{children}</View>
  </View>;
}

/** Stickers placed on the Glow (centre as fractions of the canvas, scale and rotation). */
export function GlowStickerLayer({ stickers, size }: { stickers: GlowSticker[]; size: { width: number; height: number } }) {
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    {stickers.map((sticker, index) => <GlowLayer key={index} canvas={size} transform={{ x: sticker.x, y: sticker.y, scale: sticker.scale, rotate: sticker.rotate }}>
      <Text style={styles.sticker}>{sticker.emoji}</Text>
    </GlowLayer>)}
  </View>;
}

const styles = StyleSheet.create({
  animatedWrap: { alignItems: "center" },
  layerRow: { position: "absolute", left: 0, alignItems: "center", justifyContent: "center", overflow: "visible" },
  captionPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: "rgba(8,6,20,0.42)" },
  highlightBox: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14 },
  outlineBox: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, borderWidth: 1.5, backgroundColor: "rgba(8,6,20,0.28)" },
  pulseHalo: { position: "absolute", top: -4, bottom: -4, left: -4, right: -4, borderRadius: 20, borderWidth: 1.5, shadowOpacity: 0.9, shadowRadius: 16, shadowOffset: { width: 0, height: 0 } },
  waveRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "flex-end" },
  waveWord: { flexDirection: "row", flexWrap: "wrap", flexShrink: 1 },
  marquee: { width: "100%", overflow: "hidden", justifyContent: "center" },
  marqueeTrack: { alignItems: "center" },
  marqueeRow: { flexDirection: "column", alignItems: "flex-start" },
  marqueeLine: { flexShrink: 0 },
  sticker: { fontSize: 44, lineHeight: 54, textAlign: "center" },
  link: { textDecorationLine: "underline", fontWeight: "700" },
  // No backgroundColor: on Android a background span inside glow/outline text (text shadows,
  // stacked outline copies) painted the whole caption in its colour and hid the letters.
  mention: { fontWeight: "800" },
});
