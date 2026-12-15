/**
 * The full emoji picker, shared by the chat composer, reactions and Glows.
 *
 * Every fully-qualified Unicode emoji (see emoji-data.generated.ts) in the standard sections, with recents,
 * search in English and Arabic, and skin tones on long-press (the last tone chosen becomes the default).
 * Emoji newer than this phone's system font are hidden so nobody sees empty boxes. The grid is a
 * virtualized FlatList with fixed row heights. Motion is timing-based only (no springs).
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type LayoutChangeEvent, type ListRenderItemInfo,
} from "react-native";
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withAlpha } from "./color";
import {
  EMOJI_SECTIONS, EMOJI_TABS, buildGridRows, findEmoji, maxEmojiVersionFor, rowOffsets, searchEmoji, sectionEmoji, toneOf, toneOptions, withTone,
  type EmojiEntry, type EmojiGridRow, type EmojiTab, type SkinTone,
} from "./emoji-model";
import { chooseEmojiTone, recordEmojiUse, useEmojiPrefs } from "./emoji-store";
import { t, type CopyKey } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";

const EASE = Easing.out(Easing.cubic);
const HEADER_HEIGHT = 34;
const MIN_CELL = 44;

const TAB_ICONS: Record<EmojiTab, React.ComponentProps<typeof Ionicons>["name"]> = {
  recents: "time-outline",
  smileys: "happy-outline",
  people: "hand-left-outline",
  animals: "paw-outline",
  food: "fast-food-outline",
  travel: "airplane-outline",
  activities: "football-outline",
  objects: "bulb-outline",
  symbols: "heart-outline",
  flags: "flag-outline",
};

const TAB_LABELS: Record<EmojiTab, CopyKey> = {
  recents: "emoji.section.recents",
  smileys: "emoji.section.smileys",
  people: "emoji.section.people",
  animals: "emoji.section.animals",
  food: "emoji.section.food",
  travel: "emoji.section.travel",
  activities: "emoji.section.activities",
  objects: "emoji.section.objects",
  symbols: "emoji.section.symbols",
  flags: "emoji.section.flags",
};

/** Newest emoji version this device's font draws (computed once). */
const DEVICE_MAX_VERSION = maxEmojiVersionFor(Platform.OS, Platform.Version);

type Cell = { emoji: string; entry?: EmojiEntry };

function tap() {
  void Haptics.selectionAsync().catch(() => undefined);
}

const EmojiRowView = memo(function EmojiRowView({ row, cell, tone, onPick, onHold }: {
  row: EmojiGridRow; cell: number; tone: SkinTone;
  onPick: (emoji: string) => void; onHold: (entry: EmojiEntry) => void;
}) {
  const colors = useColors();
  if (row.kind === "header") {
    return <View style={[styles.header, { height: HEADER_HEIGHT }]}>
      <Text style={[styles.headerText, { color: colors.muted }]} accessibilityRole="header">{t(TAB_LABELS[row.tab])}</Text>
    </View>;
  }
  return <View style={[styles.row, { height: cell }]}>
    {row.cells.map((item) => {
      const shown = item.entry && row.tab !== "recents" ? withTone(item.entry, tone) : item.emoji;
      const toneable = Boolean(item.entry?.tones);
      return <Pressable
        key={item.emoji}
        accessibilityRole="button"
        accessibilityLabel={item.entry?.en.split(" ; ")[0] ?? shown}
        accessibilityHint={toneable ? t("emoji.toneHint") : undefined}
        onPress={() => onPick(shown)}
        onLongPress={toneable && item.entry ? () => onHold(item.entry!) : undefined}
        delayLongPress={320}
        style={({ pressed }) => [styles.cell, { width: cell, height: cell }, pressed && { backgroundColor: withAlpha(colors.purple, 0.14) }]}
      >
        <Text style={{ fontSize: Math.round(cell * 0.62), lineHeight: Math.round(cell * 0.8) }} allowFontScaling={false}>{shown}</Text>
        {toneable ? <View style={[styles.toneDot, { borderColor: colors.faint }]} /> : null}
      </Pressable>;
    })}
  </View>;
});

function TabButton({ tab, active, onPress }: { tab: EmojiTab; active: boolean; onPress: () => void }) {
  const colors = useColors();
  const on = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    on.value = withTiming(active ? 1 : 0, { duration: 200, easing: EASE });
  }, [active, on]);
  const pill = useAnimatedStyle(() => ({ opacity: on.value, transform: [{ scale: 0.8 + on.value * 0.2 }] }));
  return <Pressable
    accessibilityRole="tab"
    accessibilityState={{ selected: active }}
    accessibilityLabel={t(TAB_LABELS[tab])}
    onPress={onPress}
    hitSlop={4}
    style={styles.tab}
  >
    <Animated.View style={[StyleSheet.absoluteFill, styles.tabPill, { backgroundColor: withAlpha(colors.purple, 0.16) }, pill]} />
    <Ionicons name={TAB_ICONS[tab]} size={19} color={active ? colors.purple : colors.muted} />
  </Pressable>;
}

export type EmojiPickerProps = {
  /** Called with the emoji (skin tone applied). */
  onPick: (emoji: string) => void;
  /** Shows a delete key next to search (for text fields). */
  onBackspace?: () => void;
  /** Focus the search field on open. */
  autoFocusSearch?: boolean;
};

/** The picker body: search, section tabs and the grid. Fills its parent. */
export function EmojiPicker({ onPick, onBackspace, autoFocusSearch }: EmojiPickerProps) {
  const colors = useColors();
  const prefs = useEmojiPrefs();
  const [width, setWidth] = useState(0);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<EmojiTab>("smileys");
  const [holding, setHolding] = useState<EmojiEntry | null>(null);
  const list = useRef<FlatList<EmojiGridRow>>(null);
  const jumping = useRef(false);
  const recentsAtOpen = useRef<string[] | null>(null);
  // Recents are frozen while the picker is open so the grid never shifts under the finger.
  if (recentsAtOpen.current === null && prefs.recents.length) recentsAtOpen.current = prefs.recents;
  const recents = recentsAtOpen.current ?? prefs.recents;

  const columns = width > 0 ? Math.max(6, Math.floor(width / MIN_CELL)) : 8;
  const cell = width > 0 ? Math.floor(width / columns) : MIN_CELL;
  const searching = query.trim().length > 0;

  const rows = useMemo(() => {
    if (searching) {
      const found = searchEmoji(query, { maxVersion: DEVICE_MAX_VERSION, limit: 240 });
      return buildGridRows([{ tab: "smileys", cells: found.map((entry) => ({ emoji: entry.emoji, entry })) }], columns).slice(1);
    }
    const sections: { tab: EmojiTab; cells: Cell[] }[] = [
      { tab: "recents", cells: recents.map((emoji) => ({ emoji, entry: findEmoji(emoji) })) },
      ...EMOJI_SECTIONS.map((section) => ({ tab: section as EmojiTab, cells: sectionEmoji(section, DEVICE_MAX_VERSION).map((entry) => ({ emoji: entry.emoji, entry })) })),
    ];
    return buildGridRows(sections, columns);
  }, [searching, query, recents, columns]);
  const offsets = useMemo(() => rowOffsets(rows, HEADER_HEIGHT, cell), [rows, cell]);
  const headerIndex = useMemo(() => {
    const map = new Map<EmojiTab, number>();
    rows.forEach((row, index) => { if (row.kind === "header") map.set(row.tab, index); });
    return map;
  }, [rows]);

  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const pick = useCallback((emoji: string) => {
    tap();
    recordEmojiUse(emoji);
    pickRef.current(emoji);
  }, []);
  const hold = useCallback((entry: EmojiEntry) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setHolding(entry);
  }, []);

  const onViewable = useRef(({ viewableItems }: { viewableItems: ReadonlyArray<{ item: EmojiGridRow; isViewable: boolean }> }) => {
    if (jumping.current) return;
    const first = viewableItems.find((item) => item.isViewable)?.item;
    if (first) setActiveTab(first.tab);
  }).current;

  function jumpTo(tab: EmojiTab) {
    tap();
    setActiveTab(tab);
    const index = headerIndex.get(tab);
    if (index === undefined) return;
    jumping.current = true;
    list.current?.scrollToIndex({ index, animated: true });
    setTimeout(() => { jumping.current = false; }, 450);
  }

  const renderItem = useCallback(({ item }: ListRenderItemInfo<EmojiGridRow>) => (
    <EmojiRowView row={item} cell={cell} tone={prefs.tone} onPick={pick} onHold={hold} />
  ), [cell, prefs.tone, pick, hold]);

  return <View style={styles.fill} onLayout={(event: LayoutChangeEvent) => setWidth(Math.floor(event.nativeEvent.layout.width))}>
    <View style={styles.searchRow}>
      <View style={[styles.search, { backgroundColor: colors.bg, borderColor: colors.line }]}>
        <Ionicons name="search" size={16} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("emoji.search")}
          placeholderTextColor={colors.muted}
          autoFocus={autoFocusSearch}
          autoCorrect={false}
          returnKeyType="search"
          style={[styles.searchInput, { color: colors.ink }]}
          accessibilityLabel={t("emoji.search")}
        />
        {query ? <Pressable accessibilityRole="button" accessibilityLabel={t("emoji.clearSearch")} hitSlop={8} onPress={() => setQuery("")}>
          <Ionicons name="close-circle" size={17} color={colors.muted} />
        </Pressable> : null}
      </View>
      {onBackspace ? <Pressable accessibilityRole="button" accessibilityLabel={t("emoji.backspace")} onPress={() => { tap(); onBackspace(); }} delayLongPress={350}
        style={({ pressed }) => [styles.backspace, pressed && { opacity: 0.6 }]}>
        <Ionicons name="backspace-outline" size={22} color={colors.muted} />
      </Pressable> : null}
    </View>
    {searching ? null : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabBar} contentContainerStyle={styles.tabs} accessibilityRole="tablist" keyboardShouldPersistTaps="handled">
      {EMOJI_TABS.map((tab) => <TabButton key={tab} tab={tab} active={activeTab === tab} onPress={() => jumpTo(tab)} />)}
    </ScrollView>}
    {width > 0 ? <FlatList
      ref={list}
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderItem}
      extraData={prefs.tone}
      getItemLayout={(_, index) => ({ length: (offsets[index + 1] ?? 0) - (offsets[index] ?? 0), offset: offsets[index] ?? 0, index })}
      initialNumToRender={10}
      maxToRenderPerBatch={8}
      windowSize={7}
      removeClippedSubviews={Platform.OS === "android"}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      onViewableItemsChanged={onViewable}
      viewabilityConfig={{ itemVisiblePercentThreshold: 10 }}
      onScrollToIndexFailed={({ index }) => list.current?.scrollToOffset({ offset: offsets[index] ?? 0, animated: true })}
      ListEmptyComponent={<Text style={[styles.empty, { color: colors.muted }]}>{searching ? t("emoji.noResults", { query: query.trim() }) : t("emoji.noRecents")}</Text>}
      style={styles.fill}
    /> : <View style={styles.fill} />}
    {holding ? <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={[StyleSheet.absoluteFill, styles.holdLayer]}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.paper, 0.6) }]} onPress={() => setHolding(null)} accessibilityLabel={t("chatExtras.close")} />
      <View style={[styles.toneCard, { backgroundColor: colors.paper, borderColor: colors.line }]} accessibilityLabel={t("emoji.chooseTone", { emoji: holding.emoji })}>
        <Text style={[styles.toneTitle, { color: colors.muted }]}>{t("emoji.skinTone")}</Text>
        <View style={styles.toneRow}>
          {toneOptions(holding).map((form) => {
            const selected = toneOf(form) === prefs.tone;
            return <Pressable key={form} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={form}
              onPress={() => {
                tap();
                chooseEmojiTone(form);
                setHolding(null);
                pickRef.current(form);
              }}
              style={({ pressed }) => [styles.toneButton, selected && { backgroundColor: withAlpha(colors.purple, 0.16) }, pressed && { opacity: 0.7 }]}>
              <Text style={styles.toneEmoji} allowFontScaling={false}>{form}</Text>
            </Pressable>;
          })}
        </View>
      </View>
    </Animated.View> : null}
  </View>;
}

/** Keeps a component mounted through its closing animation. */
function useClosingMount(open: boolean, ms: number) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const timer = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [open, ms]);
  return mounted;
}

/**
 * The picker as a bottom sheet that glides up (timing, no spring). Used for reactions and Glows.
 * closeOnPick=false keeps it open for picking several emoji.
 */
export function EmojiPickerSheet({ open, onClose, onPick, title, closeOnPick = true }: {
  open: boolean; onClose: () => void; onPick: (emoji: string) => void; title?: string; closeOnPick?: boolean;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const duration = reduceMotion ? 0 : 280;
  const mounted = useClosingMount(open, duration);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(open ? 1 : 0, { duration: open ? duration : Math.round(duration * 0.8), easing: EASE });
  }, [open, duration, progress]);
  const scrim = useAnimatedStyle(() => ({ opacity: progress.value }));
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - progress.value) * 520 }] }));
  if (!mounted) return null;
  return <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
      <Pressable style={styles.fill} onPress={onClose} accessibilityLabel={t("emoji.close")} />
    </Animated.View>
    <Animated.View style={[styles.sheet, { backgroundColor: colors.paper, paddingBottom: Math.max(insets.bottom, 10) }, sheet]}>
      <View style={[styles.handle, { backgroundColor: colors.line }]} />
      <View style={styles.sheetHead}>
        <Text style={[styles.sheetTitle, { color: colors.ink }]} accessibilityRole="header">{title ?? t("emoji.title")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("emoji.close")} hitSlop={10} onPress={onClose}>
          <Ionicons name="close" size={22} color={colors.muted} />
        </Pressable>
      </View>
      <EmojiPicker onPick={(emoji) => { onPick(emoji); if (closeOnPick) onClose(); }} />
    </Animated.View>
  </Modal>;
}

/**
 * The picker as an inline panel under a text field (WhatsApp-style): it takes the keyboard's place so the
 * draft stays visible while picking several emoji. Opens and closes with a timed height change.
 */
export function EmojiPickerPanel({ open, onPick, onBackspace, height = 300 }: {
  open: boolean; onPick: (emoji: string) => void; onBackspace?: () => void; height?: number;
}) {
  const colors = useColors();
  const reduceMotion = useReduceMotion();
  const duration = reduceMotion ? 0 : 240;
  const mounted = useClosingMount(open, duration);
  const size = useSharedValue(0);
  useEffect(() => {
    if (open) Keyboard.dismiss();
    size.value = withTiming(open ? height : 0, { duration, easing: EASE });
  }, [open, height, duration, size]);
  const style = useAnimatedStyle(() => ({ height: size.value, opacity: Math.min(1, size.value / (height * 0.4)) }));
  if (!mounted) return null;
  return <Animated.View style={[styles.panel, { borderColor: colors.line, backgroundColor: colors.paper }, style]} accessibilityLabel={t("emoji.title")}>
    <View style={{ height, paddingTop: 8 }}>
      <EmojiPicker onPick={onPick} onBackspace={onBackspace} />
    </View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { justifyContent: "flex-end", paddingHorizontal: 6, paddingBottom: 6 },
  headerText: { fontSize: 12, fontWeight: "700", letterSpacing: 0.3, textAlign: "left" },
  row: { flexDirection: "row" },
  cell: { alignItems: "center", justifyContent: "center", borderRadius: 10 },
  toneDot: { position: "absolute", right: 5, bottom: 5, width: 4, height: 4, borderRadius: 2, borderWidth: 1 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, paddingBottom: 6 },
  search: { flex: 1, minHeight: 40, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 6 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 6, textAlign: "auto" },
  backspace: { width: 44, height: 40, alignItems: "center", justifyContent: "center" },
  // A ScrollView grows by default (flexGrow 1). Next to the flex:1 grid it took half the height,
  // which was the big empty gap between the category bar and the emoji.
  tabBar: { flexGrow: 0, flexShrink: 0 },
  tabs: { paddingHorizontal: 2, gap: 2, paddingBottom: 4 },
  tab: { width: 40, height: 36, alignItems: "center", justifyContent: "center" },
  tabPill: { borderRadius: 12 },
  empty: { textAlign: "center", paddingVertical: 32, fontSize: 14, paddingHorizontal: 16 },
  holdLayer: { alignItems: "center", justifyContent: "center" },
  toneCard: { borderRadius: 18, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 10, alignItems: "center", gap: 6, elevation: 6, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  toneTitle: { fontSize: 12, fontWeight: "700" },
  toneRow: { flexDirection: "row", gap: 2 },
  toneButton: { width: 46, height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  toneEmoji: { fontSize: 30 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, height: "62%", borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 10, paddingTop: 8 },
  handle: { alignSelf: "center", width: 38, height: 4, borderRadius: 2, marginBottom: 6 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 6, paddingBottom: 8 },
  sheetTitle: { fontSize: 16, fontWeight: "700" },
  panel: { overflow: "hidden", borderRadius: 16, borderWidth: 1, marginBottom: 6, paddingHorizontal: 6 },
});
