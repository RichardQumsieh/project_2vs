import React, { memo, useEffect, useMemo, useState } from "react";
import { I18nManager, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { bidiText, directionStyle, hasRtl } from "./bidi";
import type { SophiaConductor } from "./sophia-conductor";
import { tokenizeWords } from "./speech-timing";

/**
 * Sophia's reply, revealed word by word in step with her voice: each word fades
 * in, rises 6 px and comes into focus from a soft blur (text-shadow glow, which
 * works on both platforms). Unrevealed words keep their space, so lines never
 * reflow while she speaks. Reduce-motion shows the whole reply at once.
 *
 * Arabic (and any text with Arabic letters) is drawn as ONE Text instead: separate
 * word views in a row break the Unicode bidi algorithm, which scrambled mixed
 * Arabic/English such as "Software Engineer II" or an email address. The whole
 * paragraph then fades in smoothly, with the direction marks from bidi.ts.
 */
export function RevealText({
  text,
  conductor,
  performanceId,
  reduceMotion,
  style,
  glow,
}: {
  text: string;
  conductor: SophiaConductor;
  /** The conductor plan this line belongs to; any other plan means "fully shown". */
  performanceId: number | null;
  reduceMotion: boolean;
  style: StyleProp<TextStyle>;
  /** Colour of the focus blur. */
  glow: string;
}) {
  const words = useMemo(() => tokenizeWords(text), [text]);
  const [shown, setShown] = useState(() => (isLive(conductor, performanceId) ? -1 : words.length - 1));

  useEffect(() => {
    if (reduceMotion || performanceId === null) {
      setShown(words.length - 1);
      return;
    }
    let frame = 0;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      if (!isLive(conductor, performanceId)) {
        setShown(words.length - 1);
        return;
      }
      const index = conductor.wordIndex(performance.now());
      setShown((current) => (index > current ? index : current));
      frame = requestAnimationFrame(tick);
    };
    tick();
    const unsubscribe = conductor.subscribe(() => {
      if (!isLive(conductor, performanceId)) setShown(words.length - 1);
    });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, [conductor, performanceId, reduceMotion, words.length]);

  const rtl = hasRtl(text);
  const display = rtl ? bidiText(text) : text;
  const dirStyle = rtl ? directionStyle(text, I18nManager.isRTL) : null;

  if (rtl) {
    if (reduceMotion || performanceId === null) return <Text selectable style={[style, dirStyle]}>{display}</Text>;
    return <ParagraphFade text={display} style={[style, dirStyle]} glow={glow} live={shown < words.length - 1} />;
  }
  if (reduceMotion || performanceId === null) {
    return <Text selectable style={style}>{text}</Text>;
  }
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={text}
      style={styles.row}
    >
      {words.map((word, index) => (
        <Word key={word.start + "-" + index} text={word.text} visible={index <= shown} style={style} glow={glow} />
      ))}
    </View>
  );
}

/** Arabic reply: one paragraph that fades in and settles 6 px, with a soft focus glow. Timing only, no springs. */
function ParagraphFade({ text, style, glow, live }: { text: string; style: StyleProp<TextStyle>; glow: string; live: boolean }) {
  const progress = useSharedValue(live ? 0 : 1);
  useEffect(() => {
    progress.value = withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System });
  }, [progress]);
  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 6 }],
    textShadowRadius: (1 - progress.value) * 9,
  }));
  return (
    <Animated.Text
      accessibilityRole="text"
      style={[style, { textShadowColor: glow, textShadowOffset: { width: 0, height: 0 } }, animated]}
    >
      {text}
    </Animated.Text>
  );
}

function isLive(conductor: SophiaConductor, id: number | null) {
  return id !== null && conductor.current?.id === id && !conductorFinished(conductor);
}

function conductorFinished(conductor: SophiaConductor) {
  const plan = conductor.current;
  if (!plan) return true;
  return conductor.wordIndex(performance.now()) >= plan.timeline.words.length - 1 && !conductor.isSpeaking(performance.now());
}

const Word = memo(function Word({ text, visible, style, glow }: { text: string; visible: boolean; style: StyleProp<TextStyle>; glow: string }) {
  const progress = useSharedValue(visible ? 1 : 0);
  useEffect(() => {
    if (visible) {
      progress.value = withTiming(1, { duration: 340, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System });
    }
  }, [progress, visible]);
  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 6 }],
    textShadowRadius: (1 - progress.value) * 9,
  }));
  return (
    <Animated.Text
      importantForAccessibility="no"
      style={[style, styles.word, { textShadowColor: glow, textShadowOffset: { width: 0, height: 0 } }, animated]}
    >
      {text}
    </Animated.Text>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end" },
  word: { marginHorizontal: 2 },
});
