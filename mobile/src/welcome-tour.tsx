/**
 * Story-style new-user welcome tour (Instagram/big-app style):
 * - Full-screen slides with segmented progress bars at the top
 * - Auto-advances smoothly (pauses while holding)
 * - Tap leading/trailing sides to step back/forward (RTL-aware)
 * - Always-visible Skip button
 * - Shown once after first sign-up; re-openable anytime from Settings ("App tour")
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dirIcon, isRTL, t } from "./i18n";
import { PressableScale, useReduceMotion } from "./motion";
import { useColors } from "./theme";
import { WelcomeTourArt } from "./welcome-tour-art";
import {
  WELCOME_SLIDES,
  nextSlideIndex,
  prevSlideIndex,
  tapDirectionForX,
} from "./welcome-tour-model";
import {
  hasSeenWelcomeTour,
  markWelcomeTourSeen,
  subscribeWelcomeTour,
} from "./welcome-tour-store";

const PROGRESS_EASE = Easing.linear;

function ProgressSegment({
  state,
  durationMs,
  paused,
  accent,
  trackColor,
}: {
  state: "done" | "active" | "pending";
  durationMs: number;
  paused: boolean;
  accent: string;
  trackColor: string;
}) {
  const fill = useSharedValue(state === "done" ? 1 : 0);

  useEffect(() => {
    cancelAnimation(fill);
    if (state === "done") {
      fill.value = 1;
      return;
    }
    if (state === "pending") {
      fill.value = 0;
      return;
    }
    if (paused) return;
    const remaining = Math.max(80, Math.round((1 - fill.value) * durationMs));
    fill.value = withTiming(1, { duration: remaining, easing: PROGRESS_EASE });
    return () => cancelAnimation(fill);
  }, [state, paused, durationMs, fill]);

  useEffect(() => {
    if (state === "active") fill.value = 0;
  }, [state, fill]);

  const barStyle = useAnimatedStyle(() => ({
    width: `${Math.min(100, Math.max(0, fill.value * 100))}%`,
  }));

  return (
    <View style={[styles.segTrack, { backgroundColor: trackColor }]}>
      <Animated.View style={[styles.segFill, { backgroundColor: accent }, barStyle]} />
    </View>
  );
}

export function WelcomeTourModal({
  visible,
  onDone,
}: {
  visible: boolean;
  onDone: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const rtl = isRTL();

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const holdStarted = useRef(0);
  const remainingRef = useRef(WELCOME_SLIDES[0].durationMs);
  const timerStartedRef = useRef(0);

  const slide = WELCOME_SLIDES[index] ?? WELCOME_SLIDES[0];
  const isLast = index === WELCOME_SLIDES.length - 1;

  useEffect(() => {
    if (visible) {
      setIndex(0);
      setPaused(false);
      remainingRef.current = WELCOME_SLIDES[0].durationMs;
    }
  }, [visible]);

  const finish = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    onDone();
  }, [onDone]);

  const advance = useCallback(() => {
    const next = nextSlideIndex(index, WELCOME_SLIDES.length);
    if (next === "done") {
      finish();
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    remainingRef.current = WELCOME_SLIDES[next].durationMs;
    setIndex(next);
  }, [index, finish]);

  const stepBack = useCallback(() => {
    const prev = prevSlideIndex(index);
    if (prev === index) return;
    void Haptics.selectionAsync().catch(() => undefined);
    remainingRef.current = WELCOME_SLIDES[prev].durationMs;
    setIndex(prev);
  }, [index]);

  // Smooth auto-advance timer (pauses cleanly while holding)
  useEffect(() => {
    if (!visible || paused || reduceMotion) return;
    timerStartedRef.current = Date.now();
    const timer = setTimeout(() => {
      if (!isLast) advance();
    }, remainingRef.current);
    return () => {
      clearTimeout(timer);
      const elapsed = Date.now() - timerStartedRef.current;
      remainingRef.current = Math.max(250, remainingRef.current - elapsed);
    };
  }, [visible, paused, index, isLast, reduceMotion, advance]);

  if (!visible) return null;

  const trackColor = colors.scheme === "dark" ? "rgba(255,255,255,0.16)" : "rgba(39,36,51,0.12)";

  return (
    <Modal visible={visible} animationType="fade" presentationStyle="fullScreen" onRequestClose={finish}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 10, paddingBottom: Math.max(insets.bottom, 20) + 12 }]}>
        {/* Top segmented progress bars */}
        <View style={styles.progressRow}>
          {WELCOME_SLIDES.map((item, i) => (
            <ProgressSegment
              key={item.id}
              state={i < index ? "done" : i === index ? "active" : "pending"}
              durationMs={item.durationMs}
              paused={paused || reduceMotion || isLast}
              accent={slide.accent}
              trackColor={trackColor}
            />
          ))}
        </View>

        {/* Header: wordmark + step counter + Skip button */}
        <View style={styles.header}>
          <Text style={[styles.wordmark, { color: colors.ink }]}>sophia</Text>
          <View style={styles.headerRight}>
            <Text style={[styles.counter, { color: colors.muted }]}>
              {t("tour.stepOf", { step: index + 1, total: WELCOME_SLIDES.length })}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("tour.skip")}
              hitSlop={10}
              onPress={finish}
              style={({ pressed }) => [styles.skipBtn, { backgroundColor: colors.lilac, opacity: pressed ? 0.72 : 1 }]}
            >
              <Text style={[styles.skipText, { color: colors.purple }]}>{t("tour.skip")}</Text>
            </Pressable>
          </View>
        </View>

        {/* Interactive story canvas: tap left/right to navigate, hold to pause */}
        <Pressable
          style={styles.stage}
          onPressIn={() => {
            holdStarted.current = Date.now();
            setPaused(true);
          }}
          onPressOut={(e) => {
            setPaused(false);
            const heldMs = Date.now() - holdStarted.current;
            if (heldMs > 280) return; // Long hold was just pausing
            const dir = tapDirectionForX(e.nativeEvent.locationX, width, rtl);
            if (dir === "prev") stepBack();
            else if (!isLast) advance();
          }}
        >
          <WelcomeTourArt
            kind={slide.id}
            accent={slide.accent}
            accentSoft={slide.accentSoft}
            ink={colors.ink}
            paper={colors.paper}
          />

          <Animated.View key={slide.id} entering={FadeIn.duration(reduceMotion ? 80 : 280)} style={styles.copy}>
            <Text style={[styles.eyebrow, { color: slide.accent }]}>{t(slide.eyebrowKey)}</Text>
            <Text style={[styles.title, { color: colors.ink }]}>{t(slide.titleKey)}</Text>
            <Text style={[styles.body, { color: colors.muted }]}>{t(slide.bodyKey)}</Text>
          </Animated.View>
        </Pressable>

        {/* Bottom controls */}
        <View style={styles.footer}>
          <Text style={[styles.hint, { color: colors.faint }]}>{t("tour.tapHint")}</Text>
          <View style={styles.footerButtons}>
            {index > 0 ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={t("tour.back")}
                onPress={stepBack}
                style={[styles.backBtn, { borderColor: colors.line, backgroundColor: colors.paper }]}
              >
                <Ionicons name={dirIcon("chevron-back")} size={20} color={colors.ink} />
              </PressableScale>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              onPress={isLast ? finish : advance}
              style={[styles.primaryBtn, { backgroundColor: slide.accent }]}
            >
              <Text style={styles.primaryText}>{isLast ? t("tour.startWithSophia") : t("tour.next")}</Text>
              <Ionicons name={isLast ? "sparkles" : dirIcon("arrow-forward")} size={17} color="#FFFFFF" />
            </PressableScale>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Hosts the welcome tour inside the signed-in app shell:
 * - Shows automatically once right after first sign-up (triggerOnMount = true)
 * - Listens for Settings -> "App tour" replay requests
 * - Reports visibility so InterviewHost waits until the tour finishes
 */
export function WelcomeTourHost({
  userId,
  triggerOnMount,
  onVisibilityChange,
}: {
  userId: string;
  triggerOnMount: boolean;
  onVisibilityChange?: (visible: boolean) => void;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    onVisibilityChange?.(visible);
  }, [visible, onVisibilityChange]);

  useEffect(() => {
    if (!triggerOnMount) return;
    let alive = true;
    void hasSeenWelcomeTour(userId).then((seen) => {
      if (alive && !seen) setVisible(true);
    });
    return () => { alive = false; };
  }, [userId, triggerOnMount]);

  useEffect(() => subscribeWelcomeTour(() => setVisible(true)), []);

  const handleDone = useCallback(() => {
    setVisible(false);
    void markWelcomeTourSeen(userId);
  }, [userId]);

  return <WelcomeTourModal visible={visible} onDone={handleDone} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, justifyContent: "space-between" },
  progressRow: { flexDirection: "row", gap: 5, marginBottom: 14 },
  segTrack: { flex: 1, height: 3, borderRadius: 2, overflow: "hidden" },
  segFill: { height: "100%", borderRadius: 2 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 40 },
  wordmark: { fontFamily: "Georgia", fontSize: 21, letterSpacing: -0.5 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  counter: { fontSize: 12, fontWeight: "600" },
  skipBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16 },
  skipText: { fontSize: 13, fontWeight: "700" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", gap: 28, paddingVertical: 12 },
  copy: { alignItems: "center", gap: 10, paddingHorizontal: 8, maxWidth: 360 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 1.4, textTransform: "uppercase" },
  title: { fontFamily: "Georgia", fontSize: 27, lineHeight: 34, textAlign: "center", letterSpacing: -0.4 },
  body: { fontSize: 15, lineHeight: 23, textAlign: "center" },
  footer: { gap: 12 },
  hint: { fontSize: 12, textAlign: "center" },
  footerButtons: { flexDirection: "row", alignItems: "center", gap: 10 },
  backBtn: { width: 52, height: 52, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  primaryBtn: { flex: 1, height: 52, borderRadius: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
