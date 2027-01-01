import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { I18nManager, Platform, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import type { Tab } from "./app-pages";
import { t } from "./i18n";
import { PressableScale } from "./motion";
import { badgeText, indicatorOffset, tabIndicatorWidth } from "./tab-bar-model";
import { subscribeTabBadges, tabBadges } from "./tab-events";
import type { Palette } from "./theme";

export type TabSpec = { id: Tab; title: string; icon: keyof typeof Ionicons.glyphMap; selected: keyof typeof Ionicons.glyphMap };

const INDICATOR_W = 58;
const INDICATOR_H = 30;
const EASE = Easing.bezier(0.32, 0.72, 0, 1);

function useBadges() {
  const [badges, setBadges] = useState(tabBadges());
  useEffect(() => subscribeTabBadges(() => setBadges(tabBadges())), []);
  return badges;
}

/**
 * The bottom bar: a soft pill glides (timing, no spring) to the selected tab, badges show unread chats
 * and new Glows, and it slides out of the way for settings pages.
 * Mirrored in Arabic: the first tab sits on the right and the pill travels the other way.
 */
export function TabBar({ tabs, active, onSelect, onReselect, colors, floating, dark, background, bottomInset, shown, onHeight, reduceMotion, disabled, youAvatar }: {
  tabs: TabSpec[];
  active: Tab;
  onSelect: (tab: Tab) => void;
  onReselect: (tab: Tab) => void;
  colors: Palette;
  floating: boolean;
  dark: boolean;
  background: string;
  bottomInset: number;
  /** 1 while a tab page is showing, 0 while a settings sub-page covers it. */
  shown: SharedValue<number>;
  onHeight: (height: number) => void;
  reduceMotion: boolean;
  disabled: boolean;
  /** The person's avatar, shown as the You tab's icon. */
  youAvatar?: (selected: boolean, accent: string) => React.ReactNode;
}) {
  const badges = useBadges();
  const rtl = I18nManager.isRTL;
  const [rowWidth, setRowWidth] = useState(0);
  const [height, setHeight] = useState(72);
  const tabWidth = rowWidth / Math.max(1, tabs.length);
  const indicatorW = tabIndicatorWidth(tabWidth, tabs.length);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === active));
  const x = useSharedValue(0);
  const ready = rowWidth > 0;
  useEffect(() => {
    if (!ready) return;
    const target = indicatorOffset(index, tabWidth, rtl);
    x.value = reduceMotion ? target : withTiming(target, { duration: 280, easing: EASE });
  }, [index, tabWidth, rtl, ready, reduceMotion, x]);

  const barStyle = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * height }],
  }));
  const indicatorStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const accent = floating ? "#67E8F9" : colors.purple;

  return <Animated.View
    pointerEvents={disabled ? "none" : "auto"}
    accessibilityElementsHidden={disabled}
    importantForAccessibility={disabled ? "no-hide-descendants" : "auto"}
    onLayout={(event: LayoutChangeEvent) => { const h = event.nativeEvent.layout.height; setHeight(h); onHeight(h); }}
    accessibilityRole="tablist"
    style={[styles.bar, barStyle, { backgroundColor: background, paddingBottom: bottomInset + (Platform.OS === "ios" ? 1 : 6) }, floating ? { borderTopColor: "rgba(186,230,253,0.28)" } : { borderTopColor: colors.line }]}
  >
    <View style={styles.row} onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}>
      {ready ? <Animated.View pointerEvents="none" style={[styles.indicator, { start: (tabWidth - indicatorW) / 2, width: indicatorW, backgroundColor: floating || dark ? colors.lilac : "#EFE9F8" }, indicatorStyle]} /> : null}
      {tabs.map((tab) => {
        const selected = tab.id === active;
        const badge = badgeText(badges[tab.id]);
        const title = tab.id === "you" ? t("you.openProfile") : tab.title;
        const label = badge === null ? title : badge === "" ? t("tabs.a11yNew", { label: title }) : t("tabs.a11yUnread", { label: title, count: badge });
        return <PressableScale
          key={tab.id}
          accessibilityRole="tab"
          accessibilityLabel={label}
          accessibilityHint={selected ? t("tabs.a11yHint") : undefined}
          accessibilityState={{ selected }}
          pressedScale={0.92}
          sound={selected ? false : "tap"}
          onPress={() => (selected ? onReselect(tab.id) : onSelect(tab.id))}
          style={styles.tab}
        >
          <View style={[styles.icon, { minWidth: indicatorW }]}>
            {tab.id === "you" && youAvatar ? youAvatar(selected, accent) : <Ionicons name={selected ? tab.selected : tab.icon} size={21} color={selected ? accent : colors.muted} />}
            {badge !== null ? <View style={[badge === "" ? styles.dot : styles.badge, { borderColor: background }]}>
              {badge !== "" ? <Text style={styles.badgeText} maxFontSizeMultiplier={1.2}>{badge}</Text> : null}
            </View> : null}
          </View>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={1.3} style={[styles.label, { color: selected ? accent : colors.muted }, selected && styles.labelActive]}>{tab.title}</Text>
        </PressableScale>;
      })}
    </View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6, paddingTop: 5 },
  row: { flexDirection: "row", minHeight: 56 },
  indicator: { position: "absolute", top: 5, width: INDICATOR_W, height: INDICATOR_H, borderRadius: 15 },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, minHeight: 56 },
  icon: { height: INDICATOR_H, minWidth: INDICATOR_W, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 10.5, fontWeight: "600", alignSelf: "stretch", textAlign: "center", paddingHorizontal: 1 },
  labelActive: { fontWeight: "700" },
  badge: { position: "absolute", top: 0, end: 10, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: "#E5484D", alignItems: "center", justifyContent: "center", borderWidth: 2 },
  dot: { position: "absolute", top: 3, end: 15, width: 10, height: 10, borderRadius: 5, backgroundColor: "#A855F7", borderWidth: 2 },
  badgeText: { color: "white", fontSize: 9.5, fontWeight: "800" },
});
