import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { I18nManager, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { TABS, tabIndex, type Tab } from "./app-pages";
import { tabEnterSign, tabSwitchSpec } from "./tab-bar-model";

/** True while this tab is the one on screen. Off-screen tabs pause looping animations with it. */
const TabFocusContext = createContext(true);
export function useTabFocused() {
  return useContext(TabFocusContext);
}

const EASE = Easing.bezier(0.32, 0.72, 0, 1);

function Scene({ active, enterSign, reduceMotion, children }: { active: boolean; enterSign: number; reduceMotion: boolean; children: React.ReactNode }) {
  const shown = useSharedValue(active ? 1 : 0);
  const shift = useSharedValue(0);
  useEffect(() => {
    const spec = tabSwitchSpec(reduceMotion);
    if (active) {
      shift.value = enterSign * spec.drift;
      shift.value = withTiming(0, { duration: spec.duration, easing: EASE });
      shown.value = withTiming(1, { duration: spec.duration, easing: EASE });
    } else {
      shown.value = withTiming(0, { duration: Math.round(spec.duration * 0.6), easing: Easing.out(Easing.quad) });
    }
    // enterSign is read at the moment the tab becomes active.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateX: shift.value }] }));
  return <Animated.View
    pointerEvents={active ? "auto" : "none"}
    accessibilityElementsHidden={!active}
    importantForAccessibility={active ? "auto" : "no-hide-descendants"}
    style={[StyleSheet.absoluteFill, { zIndex: active ? 1 : 0 }, style]}
  >
    <TabFocusContext.Provider value={active}>{children}</TabFocusContext.Provider>
  </Animated.View>;
}

/**
 * Keeps every visited tab mounted, so switching back finds the same scroll position, drafts and
 * loaded data. Tabs mount the first time they're opened. Switching is a short cross-fade with a
 * small drift towards the direction of travel (mirrored in Arabic); reduced motion is a quick fade.
 */
export function TabPager({ active, reduceMotion, render }: { active: Tab; reduceMotion: boolean; render: (tab: Tab) => React.ReactNode }) {
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set([active]));
  const previous = useRef(active);
  const sign = useRef(0);
  if (previous.current !== active) {
    sign.current = tabEnterSign(tabIndex(previous.current), tabIndex(active), I18nManager.isRTL);
    previous.current = active;
  }
  useEffect(() => {
    setVisited((current) => (current.has(active) ? current : new Set([...current, active])));
  }, [active]);
  return <View style={styles.fill}>
    {TABS.map((tab) => (visited.has(tab) || tab === active)
      ? <Scene key={tab} active={tab === active} enterSign={tab === active ? sign.current : 0} reduceMotion={reduceMotion}>{render(tab)}</Scene>
      : null)}
  </View>;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
