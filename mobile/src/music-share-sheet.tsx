import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { request, type Conversation } from "./api";
import { t } from "./i18n";
import { formatTimecode } from "./neural-audio-model";
import { shareableMusicChats, shareTrackToChats } from "./music-share";
import type { PlayerTrack } from "./player/types";
import { StudioGlassSheet } from "./studio-glass-sheet";
import { useColors } from "./theme";
import { Avatar } from "./ui";

const TIMING = { duration: 180, easing: Easing.out(Easing.cubic) };

function RecipientRow({
  chat,
  selected,
  onToggle,
}: {
  chat: Conversation;
  selected: boolean;
  onToggle: () => void;
}) {
  const colors = useColors();
  const checkProgress = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    checkProgress.value = withTiming(selected ? 1 : 0, TIMING);
  }, [selected, checkProgress]);

  const badgeStyle = useAnimatedStyle(() => ({
    opacity: 0.35 + checkProgress.value * 0.65,
    transform: [{ scale: 0.9 + checkProgress.value * 0.1 }],
  }));

  const name = chat.title || chat.peer?.displayName || chat.peer?.username || "Chat";
  const group = chat.type === "GROUP";
  const memberCount = chat.members?.length ?? chat.memberUserIds?.length ?? 0;
  const subtitle = group
    ? memberCount > 0
      ? t("musicShare.groupMembers", { count: String(memberCount) })
      : t("musicShare.groupLabel")
    : chat.peer?.username
      ? `@${chat.peer.username}`
      : null;

  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      onPress={onToggle}
      style={[
        styles.row,
        {
          borderColor: selected ? colors.purple : colors.line,
          backgroundColor: selected
            ? colors.scheme === "dark"
              ? "rgba(139,92,246,0.16)"
              : "rgba(124,58,237,0.08)"
            : "transparent",
        },
      ]}
    >
      <Avatar title={name} size={38} />
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.rowName, { color: colors.ink }]}>
          {name}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={[styles.rowSub, { color: colors.muted }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Animated.View
        style={[
          styles.check,
          badgeStyle,
          {
            backgroundColor: selected ? colors.purple : "transparent",
            borderColor: selected ? colors.purple : colors.line,
          },
        ]}
      >
        {selected ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
      </Animated.View>
    </Pressable>
  );
}

export function MusicShareSheet({
  track,
  onClose,
  onShared,
}: {
  track: PlayerTrack | null;
  onClose: () => void;
  onShared?: (count: number) => void;
}) {
  const colors = useColors();
  const [chats, setChats] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!track) return;
    let alive = true;
    setLoading(true);
    setSelectedIds([]);
    setNote("");
    setQuery("");
    void request<{ conversations: Conversation[] }>("/conversations")
      .then((res) => {
        if (alive) setChats(shareableMusicChats(res.conversations));
      })
      .catch(() => {
        if (alive) setChats([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [track]);

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((chat) => {
      const name = (chat.title || chat.peer?.displayName || "").toLowerCase();
      if (chat.type === "GROUP" && name.includes(q)) return true;
      const username = (chat.peer?.username || "").toLowerCase();
      return name.includes(q) || username.includes(q);
    });
  }, [chats, query]);

  function toggleChat(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleSend() {
    if (!track || selectedIds.length === 0 || sending) return;
    setSending(true);
    try {
      const res = await shareTrackToChats({
        track,
        conversationIds: selectedIds,
        conversations: chats.filter((chat) => selectedIds.includes(chat.id)),
        note: note.trim() || undefined,
      });
      onShared?.(res.sentCount);
      onClose();
      Alert.alert(
        t("musicShare.sentTitle"),
        res.sentCount === 1
          ? t("musicShare.sentSingle", { title: track.title })
          : t("musicShare.sentMultiple", { count: String(res.sentCount), title: track.title }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : t("musicShare.shareFailed");
      Alert.alert(t("musicShare.shareFailedTitle"), message);
    } finally {
      setSending(false);
    }
  }

  const isYoutube = track?.source === "youtube";
  const ctaLabel =
    selectedIds.length === 0
      ? t("musicShare.pickChats")
      : selectedIds.length === 1
        ? t("musicShare.sendToOne")
        : t("musicShare.sendToMany", { count: String(selectedIds.length) });

  return (
    <StudioGlassSheet
      visible={Boolean(track)}
      title={t("musicShare.sheetTitle")}
      onClose={onClose}
    >
      <View style={styles.container}>
        {track ? (
          <View
            style={[
              styles.previewCard,
              {
                borderColor: colors.line,
                backgroundColor:
                  colors.scheme === "dark"
                    ? "rgba(255,255,255,0.06)"
                    : "rgba(15,23,42,0.04)",
              },
            ]}
          >
            {track.artworkUrl ? (
              <Image source={{ uri: track.artworkUrl }} style={styles.art} contentFit="cover" />
            ) : (
              <View
                style={[
                  styles.art,
                  styles.artFallback,
                  { backgroundColor: colors.purple },
                ]}
              >
                <Ionicons name="musical-notes" size={22} color="#FFFFFF" />
              </View>
            )}
            <View style={styles.previewMeta}>
              <View style={styles.badgeRow}>
                <View
                  style={[
                    styles.sourceBadge,
                    {
                      backgroundColor: isYoutube
                        ? "rgba(255,0,51,0.14)"
                        : "rgba(139,92,246,0.16)",
                    },
                  ]}
                >
                  <Ionicons
                    name={isYoutube ? "logo-youtube" : "sparkles"}
                    size={11}
                    color={isYoutube ? "#FF0033" : colors.purple}
                  />
                  <Text
                    style={[
                      styles.sourceText,
                      { color: isYoutube ? "#FF0033" : colors.purple },
                    ]}
                  >
                    {isYoutube ? "YouTube" : t("musicShare.studioBadge")}
                  </Text>
                </View>
                {track.durationMs ? (
                  <Text style={[styles.duration, { color: colors.muted }]}>
                    {formatTimecode(track.durationMs)}
                  </Text>
                ) : null}
              </View>
              <Text numberOfLines={1} style={[styles.trackTitle, { color: colors.ink }]}>
                {track.title}
              </Text>
              <Text numberOfLines={1} style={[styles.trackArtist, { color: colors.muted }]}>
                {track.artist}
              </Text>
            </View>
          </View>
        ) : null}

        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("musicShare.searchChats")}
          placeholderTextColor={colors.faint}
          style={[
            styles.input,
            { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper },
          ]}
        />

        {loading ? (
          <ActivityIndicator color={colors.purple} style={styles.loader} />
        ) : filteredChats.length === 0 ? (
          <Text style={[styles.empty, { color: colors.muted }]}>
            {t("musicShare.noChats")}
          </Text>
        ) : (
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {filteredChats.map((chat) => (
              <RecipientRow
                key={chat.id}
                chat={chat}
                selected={selectedIds.includes(chat.id)}
                onToggle={() => toggleChat(chat.id)}
              />
            ))}
          </ScrollView>
        )}

        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder={t("musicShare.notePlaceholder")}
          placeholderTextColor={colors.faint}
          maxLength={300}
          style={[
            styles.input,
            { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper },
          ]}
        />

        <Pressable
          accessibilityRole="button"
          disabled={selectedIds.length === 0 || sending}
          onPress={() => void handleSend()}
          style={[
            styles.sendButton,
            {
              backgroundColor: colors.purple,
              opacity: selectedIds.length === 0 || sending ? 0.45 : 1,
            },
          ]}
        >
          {sending ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <>
              <Ionicons name="paper-plane" size={16} color="#FFFFFF" />
              <Text style={styles.sendLabel}>{ctaLabel}</Text>
            </>
          )}
        </Pressable>
      </View>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  previewCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  art: { width: 56, height: 56, borderRadius: 12 },
  artFallback: { alignItems: "center", justifyContent: "center" },
  previewMeta: { flex: 1, gap: 2 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sourceBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  sourceText: { fontSize: 10.5, fontWeight: "700" },
  duration: { fontSize: 11, fontWeight: "600" },
  trackTitle: { fontSize: 15, fontWeight: "700" },
  trackArtist: { fontSize: 12.5 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
  },
  loader: { marginVertical: 24 },
  empty: { textAlign: "center", fontSize: 13.5, paddingVertical: 20 },
  list: { maxHeight: 220 },
  listContent: { gap: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  rowText: { flex: 1, gap: 1 },
  rowName: { fontSize: 14.5, fontWeight: "600" },
  rowSub: { fontSize: 12 },
  check: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  sendButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    marginTop: 2,
  },
  sendLabel: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
