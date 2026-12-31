/**
 * Unified glassmorphic search bar & results panel for the Inbox.
 * Searches:
 * - Person-to-person chats by name (in-memory)
 * - Person-to-person E2EE messages on-device (SQLCipher-backed in-memory index)
 * - Sophia & Oscar AI chats and messages (server-side GET /sophia/search, offline cache fallback)
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn } from "react-native-reanimated";
import { isUnlocked } from "../../frontend/lib/session";
import type { Conversation } from "./api";
import { HighlightedText } from "./chat-search-bar";
import { t } from "./i18n";
import {
  searchAllLocalMessages,
  searchConversationsByName,
  type LocalChatHit,
  type LocalMessageHit,
} from "./local-search";
import { loadSophiaConversationsCache } from "./offline-cache";
import { useScreenColors } from "./screen-colors";
import { matchesSearchQuery } from "./search-text";
import {
  sophiaAgentApi,
  type SophiaSearchConversationHit,
  type SophiaSearchMessageHit,
} from "./sophia-agent-api";
import { useColors } from "./theme";

const ENTER = FadeIn.duration(180).easing(Easing.out(Easing.cubic));

export type AiSearchTarget = {
  conversationId: string;
  seq?: number;
};

export function InboxSearch({
  cookie,
  conversations,
  onOpenChat,
  onOpenMessage,
  onOpenAiChat,
}: {
  cookie: string;
  conversations: readonly Conversation[];
  onOpenChat: (conversation: Conversation) => void;
  onOpenMessage: (conversation: Conversation, messageId: string) => void;
  onOpenAiChat: (target: AiSearchTarget) => void;
}) {
  const colors = useColors();
  const sc = useScreenColors();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [loading, setLoading] = useState(false);
  const [localMessages, setLocalMessages] = useState<LocalMessageHit[]>([]);
  const [aiConversations, setAiConversations] = useState<SophiaSearchConversationHit[]>([]);
  const [aiMessages, setAiMessages] = useState<SophiaSearchMessageHit[]>([]);
  const unlocked = isUnlocked();

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebounced("");
      setLocalMessages([]);
      setAiConversations([]);
      setAiMessages([]);
      setLoading(false);
      return;
    }
    const timer = setTimeout(() => setDebounced(trimmed), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const chatHits: LocalChatHit[] = useMemo(
    () => (debounced ? searchConversationsByName(conversations, debounced, 12) : []),
    [conversations, debounced],
  );

  useEffect(() => {
    if (!debounced) return;
    let alive = true;
    setLoading(true);
    void (async () => {
      const [localRes, aiRes] = await Promise.all([
        searchAllLocalMessages(conversations, debounced, 25).catch(() => [] as LocalMessageHit[]),
        sophiaAgentApi.search(cookie, debounced, 15).catch(async () => {
          // Offline fallback: search locally cached Sophia conversation titles only.
          const cached = await loadSophiaConversationsCache();
          const matched = (cached ?? [])
            .filter((item) => matchesSearchQuery(item.title, debounced))
            .slice(0, 10)
            .map((item) => ({ id: item.id, title: item.title, updatedAt: item.updatedAt }));
          return { conversations: matched, messages: [] as SophiaSearchMessageHit[] };
        }),
      ]);
      if (!alive) return;
      setLocalMessages(localRes);
      setAiConversations(aiRes.conversations);
      setAiMessages(aiRes.messages);
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [cookie, conversations, debounced]);

  const convById = useMemo(
    () => new Map(conversations.map((c) => [c.id, c])),
    [conversations],
  );

  const timeFmt = useMemo(
    () => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }),
    [],
  );

  const active = query.trim().length > 0;
  const totalResults = chatHits.length + aiConversations.length + localMessages.length + aiMessages.length;

  return (
    <View style={styles.root}>
      <View
        style={[
          styles.searchBox,
          {
            backgroundColor: sc.card,
            borderColor: active ? colors.purple : sc.cardBorder,
          },
        ]}
      >
        {sc.glass ? <BlurView pointerEvents="none" intensity={26} tint="dark" style={StyleSheet.absoluteFill} /> : null}
        <Ionicons name="search" size={17} color={active ? colors.purple : sc.secondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("search.inboxPlaceholder")}
          placeholderTextColor={sc.tertiary}
          selectionColor={colors.purple}
          returnKeyType="search"
          autoCorrect={false}
          style={[styles.input, { color: sc.ink }]}
          accessibilityLabel={t("search.inboxPlaceholder")}
        />
        {loading ? <ActivityIndicator size="small" color={colors.purple} /> : null}
        {active ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("search.closeSearch")}
            hitSlop={8}
            onPress={() => setQuery("")}
          >
            <Ionicons name="close-circle" size={18} color={sc.tertiary} />
          </Pressable>
        ) : null}
      </View>

      {debounced ? (
        <Animated.View
          entering={ENTER}
          style={[styles.panel, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}
        >
          {sc.glass ? <BlurView pointerEvents="none" intensity={28} tint="dark" style={StyleSheet.absoluteFill} /> : null}

          <View style={styles.privacyRow}>
            <Ionicons name={unlocked ? "shield-checkmark-outline" : "lock-closed-outline"} size={13} color={sc.secondary} />
            <Text style={[styles.privacyText, { color: sc.secondary }]}>
              {unlocked ? t("search.onDevicePrivacy") : t("search.unlockToSearch")}
            </Text>
          </View>

          {!loading && totalResults === 0 ? (
            <Text style={[styles.empty, { color: sc.secondary }]}>
              {t("search.noResults", { query: debounced })}
            </Text>
          ) : null}

          {chatHits.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: sc.tertiary }]}>{t("search.chatsSection")}</Text>
              {chatHits.map((hit) => (
                <Pressable
                  key={hit.conversation.id}
                  accessibilityRole="button"
                  onPress={() => { setQuery(""); onOpenChat(hit.conversation); }}
                  style={({ pressed }) => [styles.row, { borderColor: sc.separator }, pressed && { opacity: 0.72 }]}
                >
                  <View style={[styles.iconTile, { backgroundColor: sc.iconTile }]}>
                    <Ionicons
                      name={hit.conversation.type === "GROUP" ? "people-outline" : "person-outline"}
                      size={16}
                      color={sc.icon}
                    />
                  </View>
                  <View style={styles.rowBody}>
                    <HighlightedText text={hit.name} query={debounced} style={[styles.rowTitle, { color: sc.ink }]} numberOfLines={1} />
                    {hit.subtitle ? <Text style={[styles.rowSub, { color: sc.secondary }]} numberOfLines={1}>{hit.subtitle}</Text> : null}
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}

          {aiConversations.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: sc.tertiary }]}>{t("search.aiChatsSection")}</Text>
              {aiConversations.map((hit) => (
                <Pressable
                  key={hit.id}
                  accessibilityRole="button"
                  onPress={() => { setQuery(""); onOpenAiChat({ conversationId: hit.id }); }}
                  style={({ pressed }) => [styles.row, { borderColor: sc.separator }, pressed && { opacity: 0.72 }]}
                >
                  <View style={[styles.iconTile, { backgroundColor: sc.iconTile }]}>
                    <Ionicons name="sparkles-outline" size={16} color={colors.purple} />
                  </View>
                  <View style={styles.rowBody}>
                    <HighlightedText text={hit.title} query={debounced} style={[styles.rowTitle, { color: sc.ink }]} numberOfLines={1} />
                    <Text style={[styles.rowSub, { color: sc.tertiary }]}>{timeFmt.format(new Date(hit.updatedAt))}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}

          {localMessages.length > 0 || aiMessages.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: sc.tertiary }]}>{t("search.messagesSection")}</Text>
              {localMessages.map((hit) => {
                const conv = convById.get(hit.conversationId);
                if (!conv) return null;
                return (
                  <Pressable
                    key={`p2p-${hit.messageId}`}
                    accessibilityRole="button"
                    onPress={() => { setQuery(""); onOpenMessage(conv, hit.messageId); }}
                    style={({ pressed }) => [styles.msgRow, { borderColor: sc.separator }, pressed && { opacity: 0.72 }]}
                  >
                    <View style={styles.msgHead}>
                      <Text style={[styles.rowTitle, { color: sc.ink }]} numberOfLines={1}>
                        {hit.conversationName}
                      </Text>
                      <Text style={[styles.when, { color: sc.tertiary }]}>{timeFmt.format(new Date(hit.createdAt))}</Text>
                    </View>
                    <HighlightedText
                      text={hit.fromMe ? `${t("search.youPrefix")}: ${hit.snippet}` : hit.snippet}
                      query={debounced}
                      style={[styles.snippet, { color: sc.secondary }]}
                      numberOfLines={2}
                    />
                  </Pressable>
                );
              })}
              {aiMessages.map((hit) => (
                <Pressable
                  key={`ai-${hit.conversationId}-${hit.seq}`}
                  accessibilityRole="button"
                  onPress={() => { setQuery(""); onOpenAiChat({ conversationId: hit.conversationId, seq: hit.seq }); }}
                  style={({ pressed }) => [styles.msgRow, { borderColor: sc.separator }, pressed && { opacity: 0.72 }]}
                >
                  <View style={styles.msgHead}>
                    <Ionicons name="sparkles" size={12} color={colors.purple} />
                    <Text style={[styles.rowTitle, { color: sc.ink }]} numberOfLines={1}>
                      {hit.conversationTitle}
                    </Text>
                    <Text style={[styles.when, { color: sc.tertiary }]}>{timeFmt.format(new Date(hit.createdAt))}</Text>
                  </View>
                  <HighlightedText
                    text={hit.role === "user" ? `${t("search.youPrefix")}: ${hit.snippet}` : hit.snippet}
                    query={debounced}
                    style={[styles.snippet, { color: sc.secondary }]}
                    numberOfLines={2}
                  />
                </Pressable>
              ))}
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    minHeight: 46,
    overflow: "hidden",
  },
  input: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
    textAlign: "auto",
  },
  panel: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 12,
    gap: 12,
    overflow: "hidden",
  },
  privacyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  privacyText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  empty: {
    fontSize: 13.5,
    textAlign: "center",
    paddingVertical: 16,
  },
  section: {
    gap: 6,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.7,
    textTransform: "uppercase",
    paddingHorizontal: 4,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconTile: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: "700",
    flexShrink: 1,
  },
  rowSub: {
    fontSize: 12,
  },
  msgRow: {
    paddingVertical: 8,
    paddingHorizontal: 6,
    gap: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  msgHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  when: {
    fontSize: 11,
    marginStart: "auto",
  },
  snippet: {
    fontSize: 13,
    lineHeight: 18,
  },
});
