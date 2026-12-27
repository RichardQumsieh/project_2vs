/**
 * Saved: everything the person bookmarked.
 * - Creations: images and videos the 3D characters made and the person saved. Kept on the server until removed.
 * - Starred: starred chat messages and media. Only ids are synced; the content is read from this phone.
 */
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn } from "react-native-reanimated";
import { foldThread, messageKey } from "../../frontend/lib/chat-extras";
import { messagePreviewText, parseChatPayload } from "../../frontend/lib/chat-payload";
import { listAllLocalMessages } from "../../frontend/lib/idb";
import type { Conversation } from "./api";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { API_URL, api, authHeaders } from "./api";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { replaceStarred, starredIds, toggleStarred } from "./chat-star-store";
import { appLocale, dirIcon, t } from "./i18n";
import { resolveDecryptedMedia } from "./media-decrypt-cache";
import { syncStarredMessages } from "./saved-bookmarks-sync";
import { parseIdList } from "./saved-bookmarks-model";
import { showSavedFeedback } from "./saved-feedback";
import * as SecureStore from "expo-secure-store";
import { sophiaAgentApi, type SophiaMedia } from "./sophia-agent-api";
import { chatLabel } from "./sophia-client-tools";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
type Tab = "creations" | "starred";

type StarredRow = {
  conversationId: string;
  messageKey: string;
  createdAt: string;
  chatName: string;
  chatExists: boolean;
  message: LocalMessage | null;
  text: string;
  media: { kind: "image" | "video"; id: string; k: string; n: string; bytes: number; mime: string } | null;
};

function Glass({ radius = 22 }: { radius?: number }) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme === "dark" ? "dark" : "light");
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: glass.border }]}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />
    </View>
  );
}

function CreationVideo({ uri, headers }: { uri: string; headers: Record<string, string> }) {
  const player = useVideoPlayer({ uri, headers }, (next) => { next.loop = false; });
  return <VideoView player={player} style={styles.media} nativeControls contentFit="contain" />;
}

function StarredMedia({ row, conversationId }: { row: NonNullable<StarredRow["media"]>; conversationId: string }) {
  const colors = useColors();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const ext = row.mime.split("/")[1] ?? "bin";
    resolveDecryptedMedia({ conversationId, mediaId: row.id, bytes: row.bytes, maxBytes: 6_500_000, key: row.k, nonce: row.n, fileName: "saved-" + row.id + "." + ext })
      .then((value) => { if (alive) setUri(value); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [row, conversationId]);
  if (failed) return null;
  if (!uri) return <View style={[styles.starMedia, styles.center]}><ActivityIndicator color={colors.purple} /></View>;
  if (row.kind === "video") return <CreationVideo uri={uri} headers={{}} />;
  return <Image source={{ uri }} style={styles.starMedia} contentFit="cover" transition={200} />;
}

function mediaOf(plaintext: string): StarredRow["media"] {
  try {
    const payload = parseChatPayload(plaintext);
    if (payload.type === "image" || payload.type === "video") {
      return { kind: payload.type, id: payload.id, k: payload.k, n: payload.n, bytes: payload.bytes, mime: payload.mime };
    }
    if (payload.type === "album" && payload.items[0]) {
      const first = payload.items[0];
      return { kind: "image", id: first.id, k: first.k, n: first.n, bytes: first.bytes, mime: first.mime };
    }
  } catch { /* not media */ }
  return null;
}

async function knownStarChats(): Promise<string[]> {
  try { return parseIdList(await SecureStore.getItemAsync("sophia_star_sync_chats")); } catch { return []; }
}

export function SavedScreen({ cookie, onOpenChat, onOpenStudio }: {
  cookie: string;
  onOpenChat: (conversationId: string) => void;
  onOpenStudio: () => void;
}) {
  const colors = useColors();
  const [tab, setTab] = useState<Tab>("creations");
  const [creations, setCreations] = useState<SophiaMedia[] | null>(null);
  const [starred, setStarred] = useState<StarredRow[] | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const date = useMemo(() => new Intl.DateTimeFormat(appLocale() === "ar" ? "ar" : undefined, { month: "short", day: "numeric", year: "numeric" }), []);

  const loadCreations = useCallback(async () => {
    const result = await sophiaAgentApi.savedMedia(cookie);
    setCreations(result.media.filter((item) => item.saved && item.status === "ready"));
  }, [cookie]);

  const loadStarred = useCallback(async () => {
    let stars: { conversationId: string; messageKey: string; createdAt: string }[] = [];
    let offline = false;
    try {
      stars = await syncStarredMessages(cookie, replaceStarred);
    } catch {
      offline = true;
      for (const conversationId of await knownStarChats()) {
        for (const key of await starredIds(conversationId)) stars.push({ conversationId, messageKey: key, createdAt: "" });
      }
    }
    let conversations: Conversation[] = [];
    try { conversations = (await api.conversations(cookie)).conversations; } catch { /* names unavailable */ }
    const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
    const all = await listAllLocalMessages().catch(() => [] as LocalMessage[]);
    const byChat = new Map<string, LocalMessage[]>();
    for (const message of all) {
      const list = byChat.get(message.conversationId) ?? [];
      list.push(message);
      byChat.set(message.conversationId, list);
    }
    const folded = new Map<string, LocalMessage[]>();
    const rows: StarredRow[] = stars.map((star) => {
      if (!folded.has(star.conversationId)) {
        const list = (byChat.get(star.conversationId) ?? []).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        folded.set(star.conversationId, foldThread(list).visible);
      }
      const message = folded.get(star.conversationId)!.find((item) => messageKey(item) === star.messageKey) ?? null;
      const conversation = byId.get(star.conversationId);
      return {
        ...star,
        chatName: conversation ? chatLabel(conversation) : "",
        chatExists: Boolean(conversation) || conversations.length === 0,
        message,
        text: message ? messagePreviewText(message.plaintext) : "",
        media: message ? mediaOf(message.plaintext) : null,
      };
    });
    setStarred(rows);
    if (offline) setError(t("saved.offlineStars"));
  }, [cookie]);

  const load = useCallback(async () => {
    setError("");
    const results = await Promise.allSettled([loadCreations(), loadStarred()]);
    if (results[0]!.status === "rejected") {
      setCreations((current) => current ?? []);
      setError(t("saved.loadFailed"));
    }
  }, [loadCreations, loadStarred]);

  useEffect(() => { void load(); }, [load]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function unsaveCreation(item: SophiaMedia) {
    setCreations((current) => current?.filter((row) => row.id !== item.id) ?? current);
    try {
      await sophiaAgentApi.saveMedia(cookie, item.id, false);
      showSavedFeedback(t("saved.removedFromSaved"));
    } catch {
      setError(t("saved.loadFailed"));
      void loadCreations().catch(() => undefined);
    }
  }

  async function unstar(row: StarredRow) {
    setStarred((current) => current?.filter((item) => !(item.conversationId === row.conversationId && item.messageKey === row.messageKey)) ?? current);
    await toggleStarred(row.conversationId, row.messageKey);
    showSavedFeedback(t("saved.unstarred"));
  }

  return (
    <View style={styles.root}>
      <View pointerEvents="none" style={styles.backdrop}><GlassOrbs variant={0} /></View>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.purple} />}
      >
        <Text style={[styles.subtitle, { color: colors.muted }]}>{t("saved.subtitle")}</Text>
        <View style={[styles.tabs, { borderColor: colors.line }]} accessibilityRole="tablist">
          <Glass radius={999} />
          {(["creations", "starred"] as const).map((item) => {
            const on = tab === item;
            const count = item === "creations" ? creations?.length : starred?.length;
            return (
              <Pressable
                key={item}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setTab(item)}
                style={[styles.tab, on && { backgroundColor: colors.lilac }]}
              >
                <Ionicons name={item === "creations" ? "sparkles-outline" : "star-outline"} size={14} color={on ? colors.purple : colors.muted} />
                <Text style={[styles.tabText, { color: on ? colors.purple : colors.muted }]}>
                  {item === "creations" ? t("saved.tabCreations") : t("saved.tabStarred")}{count ? "  " + count : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {error ? <Text style={[styles.error, { color: colors.muted }]}>{error}</Text> : null}

        {tab === "creations" ? (
          creations === null ? <ActivityIndicator style={styles.loader} color={colors.purple} />
            : creations.length === 0 ? (
              <View style={styles.empty}>
                <Glass />
                <Ionicons name="bookmark-outline" size={26} color={colors.purple} />
                <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("saved.emptyCreationsTitle")}</Text>
                <Text style={[styles.emptyText, { color: colors.muted }]}>{t("saved.emptyCreations")}</Text>
                <Pressable accessibilityRole="button" onPress={onOpenStudio} style={[styles.linkButton, { borderColor: colors.line }]}>
                  <Text style={[styles.linkText, { color: colors.purple }]}>{t("saved.openStudio")}</Text>
                </Pressable>
              </View>
            ) : creations.map((item, index) => {
              const source = item.fileUrl ? { uri: API_URL + item.fileUrl, headers: authHeaders(cookie) } : null;
              return (
                <Animated.View key={item.id} entering={FadeIn.duration(260).delay(Math.min(index, 6) * 40).easing(EASE)} style={styles.card}>
                  <Glass />
                  {source ? (
                    item.kind === "video"
                      ? <CreationVideo uri={source.uri} headers={source.headers} />
                      : <Image source={source} style={styles.media} contentFit="cover" transition={220} accessibilityLabel={item.prompt} />
                  ) : null}
                  <View style={styles.cardBody}>
                    <Text style={[styles.prompt, { color: colors.ink }]} numberOfLines={3}>{item.prompt}</Text>
                    <Text style={[styles.meta, { color: colors.muted }]}>
                      {(item.kind === "video" ? t("saved.video") : t("saved.image"))}
                      {item.kind === "video" && item.durationSeconds ? " · " + Math.round(item.durationSeconds) + "s" : ""}
                      {" · " + t("saved.keptForever")}
                      {item.savedAt ? " · " + date.format(new Date(item.savedAt)) : ""}
                    </Text>
                    <View style={styles.actions}>
                      <Pressable accessibilityRole="button" accessibilityLabel={t("saved.remove")} onPress={() => void unsaveCreation(item)} style={({ pressed }) => [styles.action, { borderColor: colors.line }, pressed && styles.pressed]}>
                        <Ionicons name="bookmark" size={14} color={colors.purple} />
                        <Text style={[styles.actionText, { color: colors.ink }]}>{t("saved.remove")}</Text>
                      </Pressable>
                    </View>
                  </View>
                </Animated.View>
              );
            })
        ) : (
          starred === null ? <ActivityIndicator style={styles.loader} color={colors.purple} />
            : starred.length === 0 ? (
              <View style={styles.empty}>
                <Glass />
                <Ionicons name="star-outline" size={26} color={colors.purple} />
                <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("saved.emptyStarredTitle")}</Text>
                <Text style={[styles.emptyText, { color: colors.muted }]}>{t("saved.emptyStarred")}</Text>
              </View>
            ) : starred.map((row, index) => (
              <Animated.View key={row.conversationId + ":" + row.messageKey} entering={FadeIn.duration(260).delay(Math.min(index, 6) * 40).easing(EASE)} style={styles.card}>
                <Glass />
                <View style={styles.cardBody}>
                  <View style={styles.rowHead}>
                    <Ionicons name="star" size={13} color={colors.purple} />
                    <Text style={[styles.chatName, { color: colors.muted }]} numberOfLines={1}>{row.chatName || t("saved.chat")}</Text>
                    {row.message ? <Text style={[styles.meta, { color: colors.muted }]}>{date.format(new Date(row.message.createdAt))}</Text> : null}
                  </View>
                  {row.media ? <StarredMedia row={row.media} conversationId={row.conversationId} /> : null}
                  <Text style={[styles.prompt, { color: row.message ? colors.ink : colors.muted }]} numberOfLines={6}>
                    {row.message ? row.text : t("saved.notOnThisPhone")}
                  </Text>
                  <View style={styles.actions}>
                    {row.chatExists ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={t("saved.openChat")} onPress={() => onOpenChat(row.conversationId)} style={({ pressed }) => [styles.action, { borderColor: colors.line }, pressed && styles.pressed]}>
                        <Ionicons name="chatbubble-outline" size={14} color={colors.purple} />
                        <Text style={[styles.actionText, { color: colors.ink }]}>{t("saved.openChat")}</Text>
                      </Pressable>
                    ) : null}
                    <Pressable accessibilityRole="button" accessibilityLabel={t("saved.remove")} onPress={() => void unstar(row)} style={({ pressed }) => [styles.action, { borderColor: colors.line }, pressed && styles.pressed]}>
                      <Ionicons name="star" size={14} color={colors.purple} />
                      <Text style={[styles.actionText, { color: colors.ink }]}>{t("saved.unstar")}</Text>
                    </Pressable>
                  </View>
                </View>
              </Animated.View>
            ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { position: "absolute", top: 0, left: 0, right: 0, height: 320, opacity: 0.7 },
  content: { padding: 16, paddingBottom: 120, gap: 12 },
  subtitle: { fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  tabs: { flexDirection: "row", borderRadius: 999, padding: 4, gap: 4 },
  tab: { flex: 1, minHeight: 40, borderRadius: 999, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  tabText: { fontSize: 13, fontWeight: "700" },
  error: { fontSize: 12, paddingHorizontal: 4 },
  loader: { marginTop: 40 },
  card: { borderRadius: 22, overflow: "hidden" },
  media: { width: "100%", aspectRatio: 16 / 10, backgroundColor: "rgba(0,0,0,0.25)" },
  starMedia: { width: "100%", aspectRatio: 4 / 3, borderRadius: 14, overflow: "hidden", marginTop: 4, backgroundColor: "rgba(0,0,0,0.18)" },
  center: { alignItems: "center", justifyContent: "center" },
  cardBody: { padding: 14, gap: 8 },
  prompt: { fontSize: 15, lineHeight: 21, fontWeight: "500" },
  meta: { fontSize: 11 },
  rowHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  chatName: { flex: 1, fontSize: 12, fontWeight: "700" },
  actions: { flexDirection: "row", gap: 8, marginTop: 2 },
  action: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  actionText: { fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.7 },
  empty: { borderRadius: 22, alignItems: "center", padding: 28, gap: 10, marginTop: 8 },
  emptyTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  emptyText: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  linkButton: { marginTop: 6, minHeight: 40, paddingHorizontal: 18, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  linkText: { fontSize: 13, fontWeight: "700" },
});
