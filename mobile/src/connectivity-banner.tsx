/**
 * App-wide safe-area aware connectivity notice ("You're offline" / "Back online").
 * Uses calm withTiming slide/fade transitions (no springs), RTL + Arabic copy,
 * existing theme colors, and screen-reader announcements.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, I18nManager, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useConnectivity, type ConnectivityState } from "./connectivity";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export const ConnectivityBanner = React.memo(function ConnectivityBanner() {
  const state = useConnectivity();
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const visible = state === "offline" || state === "reconnected";
  const [rendered, setRendered] = useState(visible);
  const [shownKind, setShownKind] = useState<"offline" | "reconnected">("offline");
  const prevStateRef = useRef<ConnectivityState>("online");

  const progress = useSharedValue(visible ? 1 : 0);

  useEffect(() => {
    if (state === "offline" || state === "reconnected") {
      setShownKind(state);
      setRendered(true);
      progress.value = withTiming(1, { duration: 220, easing: EASE });
      if (prevStateRef.current !== state) {
        const announcement = state === "offline" ? t("connectivity.offline") : t("connectivity.backOnline");
        void AccessibilityInfo.announceForAccessibility?.(announcement);
      }
    } else {
      progress.value = withTiming(0, { duration: 200, easing: EASE });
      const timer = setTimeout(() => setRendered(false), 210);
      prevStateRef.current = state;
      return () => clearTimeout(timer);
    }
    prevStateRef.current = state;
  }, [state, progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * -14 }],
  }));

  if (!rendered) return null;

  const isOffline = shownKind === "offline";
  const isDark = colors.scheme === "dark";
  const accent = isOffline ? colors.muted : colors.green;
  const bg = isDark ? withAlpha(colors.paper, 0.94) : withAlpha(colors.paper, 0.96);
  const border = withAlpha(isOffline ? colors.ink : colors.green, isOffline ? 0.14 : 0.32);
  const label = isOffline ? t("connectivity.offline") : t("connectivity.backOnline");

  return (
    <View
      pointerEvents="none"
      style={[styles.host, { top: insets.top + 8 }]}
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        accessibilityRole="alert"
        accessibilityLabel={label}
        style={[
          styles.pill,
          {
            backgroundColor: bg,
            borderColor: border,
            flexDirection: I18nManager.isRTL ? "row-reverse" : "row",
          },
          animatedStyle,
        ]}
      >
        <View style={[styles.dot, { backgroundColor: accent }]} />
        <Ionicons
          name={isOffline ? "cloud-offline-outline" : "checkmark-circle-outline"}
          size={15}
          color={isOffline ? colors.ink : colors.green}
        />
        <Text numberOfLines={1} style={[styles.text, { color: colors.ink }]}>
          {label}
        </Text>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    zIndex: 9999,
  },
  pill: {
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  text: {
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.1,
  },
});
