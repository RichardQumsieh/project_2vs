/** Search inside a chat and its starred messages. Runs on the phone over decrypted messages only. */
import { Ionicons } from "@expo/vector-icons";
import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { searchMessages, starredMessages, type SearchHit } from "./chat-extras-model";
import { useStarred } from "./chat-star-store";
import { t } from "./i18n";
import { useColors } from "./theme";

type Mode = "all" | "starred";

function Highlighted({ text, query, color, accent }: { text: string; query: string; color: string; accent: string }) {
  const token = query.trim().split(/\s+/)[0] ?? "";
  const at = token ? text.toLocaleLowerCase().indexOf(token.toLocaleLowerCase()) : -1;
  if (at < 0) return <Text style={[styles.snippet, { color }]} numberOfLines={3}>{text}</Text>;
  return (
    <Text style={[styles.snippet, { color }]} numberOfLines={3}>
      {text.slice(0, at)}
      <Text style={{ color: accent, fontWeight: "700" }}>{text.slice(at, at + token.length)}</Text>
      {text.slice(at + token.length)}
    </Text>
  );
}

export function ChatFindPanel({ conversationId, messages, nameOf, onShowInChat }: {
  conversationId: string;
  messages: readonly LocalMessage[];
  nameOf: (message: LocalMessage) => string;
  onShowInChat: (messageId: string) => void;
}) {
  const colors = useColors();
  const starred = useStarred(conversationId);
  const [mode, setMode] = useState<Mode>("all");
  const [query, setQuery] = useState("");
  const hits: SearchHit<LocalMessage>[] = useMemo(() => {
    if (mode === "starred") {
      const list = starredMessages(messages, starred);
      return query.trim() ? searchMessages(list.map((hit) => hit.message), query) : list;
    }
    return searchMessages(messages, query);
  }, [messages, mode, query, starred]);
  const time = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <View style={styles.root}>
      <View style={[styles.searchBox, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <Ionicons name="search" size={16} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("chatExtras.searchPlaceholder")}
          placeholderTextColor={colors.faint}
          selectionColor={colors.purple}
          returnKeyType="search"
          autoCorrect={false}
          style={[styles.searchInput, { color: colors.ink }]}
          accessibilityLabel={t("chatExtras.searchPlaceholder")}
        />
        {query ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("chatExtras.close")} hitSlop={8} onPress={() => setQuery("")}>
            <Ionicons name="close-circle" size={17} color={colors.faint} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.modes} accessibilityRole="tablist">
        {(["all", "starred"] as const).map((item) => {
          const on = mode === item;
          return (
            <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setMode(item)}
              style={[styles.mode, on ? { backgroundColor: colors.lilac, borderColor: colors.lilac2 } : { borderColor: colors.line }]}>
              <Ionicons name={item === "all" ? "chatbubbles-outline" : "star"} size={13} color={on ? colors.purple : colors.muted} />
              <Text style={[styles.modeText, { color: on ? colors.purple : colors.muted }]}>{item === "all" ? t("chatExtras.all") : t("chatExtras.starred") + (starred.length ? " · " + starred.length : "")}</Text>
            </Pressable>
          );
        })}
      </View>
      {mode === "all" && !query.trim() ? (
        <Text style={[styles.empty, { color: colors.muted }]}>{t("chatExtras.searchHint")}</Text>
      ) : !hits.length ? (
        <Text style={[styles.empty, { color: colors.muted }]}>{mode === "starred" && !query.trim() ? t("chatExtras.noStarred") : t("chatExtras.noMatches", { query: query.trim() })}</Text>
      ) : (
        <>
          <Text style={[styles.count, { color: colors.faint }]}>{hits.length === 1 ? t("chatExtras.oneResult") : t("chatExtras.results", { count: hits.length })}</Text>
          {hits.map((hit, index) => (
            <Animated.View key={hit.message.id} entering={FadeIn.duration(160).delay(Math.min(index, 8) * 20)}>
              <Pressable accessibilityRole="button" onPress={() => onShowInChat(hit.message.id)}
                style={({ pressed }) => [styles.hit, { borderColor: colors.line, backgroundColor: colors.paper }, pressed && { opacity: 0.75 }]}>
                <View style={styles.hitHead}>
                  <Text style={[styles.who, { color: colors.ink }]} numberOfLines={1}>{nameOf(hit.message)}</Text>
                  {starred.includes(hit.key) ? <Ionicons name="star" size={12} color={colors.amber} /> : null}
                  <Text style={[styles.when, { color: colors.faint }]}>{time.format(new Date(hit.message.createdAt))}</Text>
                </View>
                <Highlighted text={hit.snippet} query={query} color={colors.muted} accent={colors.purple} />
              </Pressable>
            </Animated.View>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, minHeight: 46 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 10, textAlign: "auto" },
  modes: { flexDirection: "row", gap: 8 },
  mode: { flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 32 },
  modeText: { fontSize: 12, fontWeight: "700" },
  empty: { fontSize: 13, lineHeight: 19, textAlign: "center", paddingVertical: 24, paddingHorizontal: 12 },
  count: { fontSize: 11, fontWeight: "600" },
  hit: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 4 },
  hitHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  who: { fontSize: 13, fontWeight: "700", flexShrink: 1 },
  when: { fontSize: 11, marginStart: "auto" },
  snippet: { fontSize: 13, lineHeight: 19 },
});
