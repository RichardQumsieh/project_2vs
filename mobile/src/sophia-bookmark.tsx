import React from "react";
import { I18nManager, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeInLeft, FadeOutLeft, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useInCall } from "./call-session";
import { MOTION, PressableScale } from "./motion";
import { t } from "./i18n";

/**
 * A slim neon ribbon on the left edge of every screen except Sophia's own page. Tapping it,
 * or pulling it to the right, turns the book back to her. It hides during calls and PiP.
 */
export function SophiaBookmark({ visible, onOpen, top }: { visible: boolean; onOpen: () => void; top: number }) {
  const inCall = useInCall();
  const pull = useSharedValue(0);
  const pan = Gesture.Pan()
    .activeOffsetX([-8, 8])
    .failOffsetY([-16, 16])
    .onUpdate((event) => {
      "worklet";
      const dx = I18nManager.isRTL ? -event.translationX : event.translationX;
      pull.value = Math.max(0, Math.min(56, dx * 0.6));
    })
    .onEnd((event) => {
      "worklet";
      const dx = I18nManager.isRTL ? -event.translationX : event.translationX;
      if (dx > 36 || event.velocityX * (I18nManager.isRTL ? -1 : 1) > 500) scheduleOnRN(onOpen);
      pull.value = withSpring(0, MOTION.pressOut);
    })
    .onFinalize(() => {
      "worklet";
      pull.value = withSpring(0, MOTION.pressOut);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: I18nManager.isRTL ? -pull.value : pull.value }] }));
  if (!visible || inCall) return null;
  return (
    <Animated.View entering={FadeInLeft.duration(260)} exiting={FadeOutLeft.duration(180)} pointerEvents="box-none" style={[styles.wrap, { top }]}>
      <GestureDetector gesture={pan}>
        <Animated.View style={style}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={t("sophiaBookmark.backToSophia")}
            accessibilityHint={t("sophiaBookmark.turnsThePageBack")}
            haptic
            pressedScale={0.92}
            hitSlop={{ top: 8, bottom: 8, right: 10 }}
            onPress={onOpen}
            style={styles.ribbon}
          >
            <View style={styles.mark}><Text style={styles.letter}>s</Text></View>
            <View style={styles.notch} />
          </PressableScale>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", start: 0, zIndex: 50, elevation: 50 },
  ribbon: {
    width: 26,
    height: 66,
    borderTopEndRadius: 14,
    borderBottomEndRadius: 14,
    backgroundColor: "rgba(28, 22, 52, 0.9)",
    borderWidth: 1,
    borderStartWidth: 0,
    borderColor: "rgba(103, 232, 249, 0.6)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#22D3EE",
    shadowOpacity: 0.7,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  mark: { width: 18, height: 18, borderRadius: 7, backgroundColor: "#67E8F9", alignItems: "center", justifyContent: "center" },
  letter: { color: "#071018", fontFamily: "Georgia", fontStyle: "italic", fontSize: 14, marginTop: -2 },
  notch: { position: "absolute", bottom: 7, width: 8, height: 2, borderRadius: 1, backgroundColor: "rgba(103,232,249,0.7)" },
});
