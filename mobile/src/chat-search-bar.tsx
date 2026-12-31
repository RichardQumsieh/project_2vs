/**
 * Glassmorphic in-chat search bar with match counter and up/down navigation,
 * plus a diacritic- and Arabic-aware HighlightedText helper.
 * Timing animations only (no springs), RTL-safe, uses existing theme colors.
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from "react-native";
import Animated, { Easing, FadeIn, FadeOut } from "react-native-reanimated";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { findHighlightRanges } from "./search-text";
import { useColors } from "./theme";

const ENTER = FadeIn.duration(180).easing(Easing.out(Easing.cubic));
const EXIT = FadeOut.duration(140).easing(Easing.in(Easing.cubic));

export function HighlightedText({
  text,
  query,
  style,
  highlightStyle,
  numberOfLines,
  selectable,
}: {
  text: string;
  query: string;
  style?: StyleProp<TextStyle>;
  highlightStyle?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
}) {
  const colors = useColors();
  const ranges = query.trim() ? findHighlightRanges(text, query) : [];
  if (ranges.length === 0) {
    return (
      <Text style={style} numberOfLines={numberOfLines} selectable={selectable}>
        {text}
      </Text>
    );
  }
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i]!;
    if (r.start > cursor) {
      parts.push(text.slice(cursor, r.start));
    }
    parts.push(
      <Text
        key={`h-${i}-${r.start}`}
        style={[
          {
            backgroundColor: withAlpha(colors.purple, colors.scheme === "dark" ? 0.42 : 0.22),
            color: colors.ink,
            fontWeight: "700",
            borderRadius: 3,
          },
          highlightStyle,
        ]}
      >
        {text.slice(r.start, r.end)}
      </Text>,
    );
    cursor = r.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return (
    <Text style={style} numberOfLines={numberOfLines} selectable={selectable}>
      {parts}
    </Text>
  );
}

export function ChatSearchBar({
  query,
  onChangeQuery,
  matchIndex,
  matchCount,
  onPrev,
  onNext,
  onClose,
  autoFocus = true,
}: {
  query: string;
  onChangeQuery: (text: string) => void;
  matchIndex: number;
  matchCount: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  autoFocus?: boolean;
}) {
  const colors = useColors();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const dark = colors.scheme === "dark";

  useEffect(() => {
    if (!autoFocus) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [autoFocus]);

  const hasQuery = query.trim().length > 0;
  const counter = !hasQuery
    ? ""
    : matchCount === 0
      ? t("search.noMatches")
      : t("search.matchCounter", { current: matchIndex + 1, total: matchCount });

  return (
    <Animated.View
      entering={ENTER}
      exiting={EXIT}
      style={[
        styles.bar,
        {
          borderColor: colors.line,
          backgroundColor: dark ? "rgba(18, 20, 34, 0.82)" : "rgba(255, 255, 255, 0.88)",
        },
      ]}
    >
      <BlurView pointerEvents="none" intensity={dark ? 40 : 32} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <Ionicons name="search" size={16} color={colors.muted} />
      <TextInput
        ref={inputRef}
        value={query}
        onChangeText={onChangeQuery}
        placeholder={t("search.inChatPlaceholder")}
        placeholderTextColor={colors.faint}
        selectionColor={colors.purple}
        returnKeyType="search"
        autoCorrect={false}
        style={[styles.input, { color: colors.ink }]}
        accessibilityLabel={t("search.inChatPlaceholder")}
      />
      {counter ? (
        <Text style={[styles.counter, { color: matchCount > 0 ? colors.purple : colors.muted }]}>
          {counter}
        </Text>
      ) : null}
      {hasQuery ? (
        <View style={styles.navGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("search.prevMatch")}
            disabled={matchCount === 0}
            hitSlop={6}
            onPress={onPrev}
            style={({ pressed }) => [styles.navBtn, (pressed || matchCount === 0) && { opacity: 0.45 }]}
          >
            <Ionicons name="chevron-up" size={18} color={colors.ink} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("search.nextMatch")}
            disabled={matchCount === 0}
            hitSlop={6}
            onPress={onNext}
            style={({ pressed }) => [styles.navBtn, (pressed || matchCount === 0) && { opacity: 0.45 }]}
          >
            <Ionicons name="chevron-down" size={18} color={colors.ink} />
          </Pressable>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("search.closeSearch")}
        hitSlop={8}
        onPress={onClose}
        style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
      >
        <Ionicons name="close" size={18} color={colors.muted} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 6,
    marginBottom: 4,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  input: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 8,
    textAlign: "auto",
  },
  counter: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  navGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  navBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
});
