import React, { useEffect } from "react";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import { HIGHLIGHT_MS } from "./chat-info-model";

/** Pulses a soft glow behind a message row after "Show in chat" scrolls to it. */
export function MessageHighlight({ active, children }: { active: boolean; children: React.ReactNode }) {
  const glow = useSharedValue(0);
  useEffect(() => {
    if (active) glow.value = withSequence(withTiming(1, { duration: 220 }), withDelay(Math.max(0, HIGHLIGHT_MS - 700), withTiming(0, { duration: 480 })));
    else glow.value = withTiming(0, { duration: 120 });
  }, [active, glow]);
  const style = useAnimatedStyle(() => ({ backgroundColor: "rgba(103,232,249," + (0.24 * glow.value).toFixed(3) + ")" }));
  return <Animated.View style={[{ borderRadius: 14 }, style]}>{children}</Animated.View>;
}
