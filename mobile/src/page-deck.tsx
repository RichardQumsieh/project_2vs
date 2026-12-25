import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { playUi } from "./sounds";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { I18nManager, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { MOTION, PressableScale } from "./motion";
import { canStartAppPageTurn, dragTurn, pageAngle, pageShade, PAGE_PERSPECTIVE, settleTarget, spineFor, underScale, underShadow } from "./page-turn-math";
import { t } from "./i18n";

export type DeckSide = "home" | "app";

type Props = {
  /** Which page is showing. Changing it from outside turns the page with the default hinge. */
  side: DeckSide;
  /** Called the moment a drag commits to a side, or a tap on the edge tab asks to turn. */
  onSideChange: (side: DeckSide) => void;
  /** Chats can be turned back to Sophia only from a top-level tab, never from inside a flow. */
  canTurnFromApp: boolean;
  /** Height at the bottom of Sophia's page (composer, chips) where horizontal drags belong to her controls. */
  homeReservedBottom: number;
  homeBackground: string;
  appBackground: string;
  /** Sophia's page. `live` is false while chats are settled, so her 3D stage can sleep. */
  renderHome: (live: boolean) => React.ReactNode;
  app: React.ReactNode;
  reduceMotion?: boolean;
};

const AnimatedView = Animated.View;

/**
 * Two pages of a book: Sophia on top, chats underneath. Dragging sideways lifts Sophia's page
 * off its spine with perspective, shading and a paper-weight spring; it follows the finger,
 * can be caught mid-turn, and settles on whichever side the drag or flick commits to.
 */
export function PageDeck({ side, onSideChange, canTurnFromApp, homeReservedBottom, homeBackground, appBackground, renderHome, app, reduceMotion = false }: Props) {
  const { width, height } = useWindowDimensions();
  const rtl = I18nManager.isRTL;
  const defaultSpine: 1 | -1 = rtl ? 1 : -1;
  const turn = useSharedValue(side === "app" ? 1 : 0);
  const spine = useSharedValue<1 | -1>(defaultSpine);
  const start = useSharedValue(0);
  const dragging = useSharedValue(false);
  const targetRef = useRef<DeckSide>(side);
  const [homeLive, setHomeLive] = useState(side === "home");
  const [interactive, setInteractive] = useState<DeckSide>(side);
  const sleepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const wake = useCallback(() => {
    if (sleepTimer.current) clearTimeout(sleepTimer.current);
    sleepTimer.current = null;
    setHomeLive(true);
  }, []);

  const settled = useCallback((target: DeckSide) => {
    if (targetRef.current !== target) return;
    setInteractive(target);
    if (sleepTimer.current) clearTimeout(sleepTimer.current);
    if (target === "app") {
      // Let Sophia's stage rest once chats have the screen, so the 3D loop stops drawing.
      sleepTimer.current = setTimeout(() => setHomeLive(false), 1200);
    }
  }, []);

  useEffect(() => () => { if (sleepTimer.current) clearTimeout(sleepTimer.current); }, []);

  const animateTo = useCallback((target: DeckSide) => {
    targetRef.current = target;
    if (target === "home") wake();
    const value = target === "app" ? 1 : 0;
    const done = (finished?: boolean) => {
      "worklet";
      if (finished) scheduleOnRN(settled, target);
    };
    turn.value = withTiming(
      value,
      { duration: reduceMotion ? MOTION.fadeMs : 320, easing: Easing.out(Easing.cubic) },
      done,
    );
  }, [reduceMotion, settled, turn, wake]);

  // Turns asked for from outside (header avatar, back button, Sophia opening a chat).
  useEffect(() => {
    if (targetRef.current === side) return;
    spine.value = defaultSpine;
    animateTo(side);
  }, [animateTo, defaultSpine, side, spine]);

  const commit = useCallback((target: DeckSide) => {
    const changed = targetRef.current !== target;
    animateTo(target);
    if (changed) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      playUi("page");
      onSideChange(target);
    }
  }, [animateTo, onSideChange]);

  const makePan = (from: DeckSide) => Gesture.Pan()
    .enabled(from === "home" ? interactive === "home" : interactive === "app" && canTurnFromApp)
    .activeOffsetX(from === "app" ? (rtl ? [-28, 9999] : [-9999, 28]) : [-22, 22])
    .failOffsetY([-12, 12])
    .onTouchesDown((event, manager) => {
      "worklet";
      const touch = event.allTouches[0];
      if (!touch) {
        manager.fail();
        return;
      }
      if (from === "home" && touch.absoluteY > height - homeReservedBottom) {
        manager.fail();
        return;
      }
      if (from === "app" && !canStartAppPageTurn({ canTurnFromApp, absoluteX: touch.absoluteX, width, rtl })) {
        manager.fail();
      }
    })
    .onStart((event) => {
      "worklet";
      cancelAnimation(turn);
      dragging.value = true;
      start.value = turn.value;
      spine.value = spineFor(event.translationX, turn.value < 0.5, defaultSpine);
      if (from === "app") scheduleOnRN(wake);
    })
    .onUpdate((event) => {
      "worklet";
      turn.value = dragTurn(start.value, event.translationX, width, spine.value);
    })
    .onEnd((event) => {
      "worklet";
      if (!dragging.value) return;
      dragging.value = false;
      const target = settleTarget(start.value, turn.value, event.velocityX, spine.value);
      scheduleOnRN(commit, target === 1 ? "app" : "home");
    })
    .onFinalize((_event, success) => {
      "worklet";
      // A drag cancelled mid-turn (another gesture won) springs back to where it began.
      if (!success && dragging.value) scheduleOnRN(commit, start.value < 0.5 ? "home" : "app");
      dragging.value = false;
    });

  const homePan = makePan("home");
  const appPan = makePan("app");

  const pageStyle = useAnimatedStyle(() => {
    const half = (width / 2) * spine.value;
    return {
      opacity: turn.value > 0.985 ? 0 : 1,
      transform: [
        { perspective: PAGE_PERSPECTIVE },
        { translateX: half },
        { rotateY: `${pageAngle(turn.value, spine.value)}deg` },
        { translateX: -half },
      ],
    };
  });
  const shadeStyle = useAnimatedStyle(() => ({ opacity: pageShade(turn.value) }));
  const towardRight = useAnimatedStyle(() => ({ opacity: spine.value === 1 ? 1 : 0 }));
  const towardLeft = useAnimatedStyle(() => ({ opacity: spine.value === 1 ? 0 : 1 }));
  const underStyle = useAnimatedStyle(() => ({ transform: [{ scale: underScale(turn.value) }] }));
  const underShadeStyle = useAnimatedStyle(() => ({ opacity: underShadow(turn.value) }));

  const homeHidden = interactive === "app";
  return (
    <View style={[styles.fill, { backgroundColor: appBackground }]}>
      <GestureDetector gesture={appPan}>
        <AnimatedView
          style={[styles.fill, { backgroundColor: appBackground }, underStyle]}
          importantForAccessibility={homeHidden ? "auto" : "no-hide-descendants"}
          accessibilityElementsHidden={!homeHidden}
        >
          {app}
          <AnimatedView pointerEvents="none" style={[StyleSheet.absoluteFill, styles.underShade, underShadeStyle]} />
        </AnimatedView>
      </GestureDetector>
      <GestureDetector gesture={homePan}>
        <AnimatedView
          pointerEvents={homeHidden ? "none" : "auto"}
          style={[StyleSheet.absoluteFill, { backgroundColor: homeBackground, backfaceVisibility: "hidden" }, pageStyle]}
          importantForAccessibility={homeHidden ? "no-hide-descendants" : "auto"}
          accessibilityElementsHidden={homeHidden}
        >
          {renderHome(homeLive)}
          {/* Paper shading: the page darkens away from the light as it lifts, deepest at the free edge. */}
          <AnimatedView pointerEvents="none" style={[StyleSheet.absoluteFill, shadeStyle]}>
            <AnimatedView style={[StyleSheet.absoluteFill, towardRight]}><PageGradient width={width} height={height} freeEdge="left" /></AnimatedView>
            <AnimatedView style={[StyleSheet.absoluteFill, towardLeft]}><PageGradient width={width} height={height} freeEdge="right" /></AnimatedView>
          </AnimatedView>
          {!homeHidden ? (
            <EdgeTab rtl={rtl} onPress={() => commit("app")} />
          ) : null}
        </AnimatedView>
      </GestureDetector>
    </View>
  );
}

function PageGradient({ width, height, freeEdge }: { width: number; height: number; freeEdge: "left" | "right" }) {
  const id = `page-shade-${freeEdge}`;
  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id={id} x1={freeEdge === "left" ? "0" : "1"} y1="0" x2={freeEdge === "left" ? "1" : "0"} y2="0">
          <Stop offset="0" stopColor="#000000" stopOpacity={0.95} />
          <Stop offset="0.55" stopColor="#000000" stopOpacity={0.55} />
          <Stop offset="0.92" stopColor="#000000" stopOpacity={0.18} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.12} />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={width} height={height} fill={`url(#${id})`} />
    </Svg>
  );
}

/** A slim tab on the page's free edge: a visible promise that the page turns, and a tap target for it. */
function EdgeTab({ rtl, onPress }: { rtl: boolean; onPress: () => void }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={t("avatarRoom.openChats")}
      accessibilityHint={t("pageDeck.turnsSophiaSPage")}
      haptic
      pressedScale={0.9}
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      onPress={onPress}
      style={[styles.edgeTab, rtl ? styles.edgeTabLeft : styles.edgeTabRight]}
    >
      <Ionicons name="chatbubbles" size={15} color="#F4F7FF" />
      <Ionicons name={rtl ? "chevron-forward" : "chevron-back"} size={13} color="rgba(244,247,255,0.8)" />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  underShade: { backgroundColor: "#000000" },
  edgeTab: {
    position: "absolute",
    top: "44%",
    width: 30,
    height: 74,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(28, 22, 52, 0.62)",
    borderColor: "rgba(186, 230, 253, 0.35)",
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: "#67E8F9",
    shadowOpacity: 0.4,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  edgeTabRight: { right: 0, borderTopLeftRadius: 16, borderBottomLeftRadius: 16 },
  edgeTabLeft: { left: 0, borderTopRightRadius: 16, borderBottomRightRadius: 16 },
});
