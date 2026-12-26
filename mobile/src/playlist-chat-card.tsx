import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import React, { createContext, useContext } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { PlaylistCardPayload } from "../../frontend/lib/playlist-payload";
import type { ChatPlaylist } from "./chat-playlists-client";
import { t } from "./i18n";
import { PlaylistMosaic } from "./playlist-mosaic";
import { useColors } from "./theme";

export type ChatPlaylistsContextValue = {
  playlists: ChatPlaylist[];
  onOpenPlaylist: (playlistId: string) => void;
  onStartPlaylistTogether: (playlistId: string) => void;
};

export const ChatPlaylistsContext = createContext<ChatPlaylistsContextValue | null>(null);

export function PlaylistChatCard({
  payload,
  fromMe,
}: {
  payload: PlaylistCardPayload;
  fromMe: boolean;
}) {
  const colors = useColors();
  const ctx = useContext(ChatPlaylistsContext);
  const live = ctx?.playlists.find((p) => p.id === payload.playlistId);

  const name = live?.name ?? payload.name;
  const trackCount = live ? live.trackCount : payload.trackCount;
  const artworks = live && live.coverArtworks.length > 0 ? live.coverArtworks : payload.coverArtworks;

  const isDark = colors.scheme === "dark";
  const surface = fromMe
    ? isDark
      ? "rgba(255,255,255,0.12)"
      : "rgba(255,255,255,0.18)"
    : isDark
      ? "rgba(255,255,255,0.06)"
      : "rgba(255,255,255,0.78)";
  const border = fromMe ? "rgba(255,255,255,0.24)" : colors.line;
  const ink = fromMe ? "#FFFFFF" : colors.ink;
  const muted = fromMe ? "rgba(255,255,255,0.78)" : colors.muted;
  const accent = fromMe ? "#FFFFFF" : colors.purple;

  const open = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    ctx?.onOpenPlaylist(payload.playlistId);
  };

  const listenTogether = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    ctx?.onStartPlaylistTogether(payload.playlistId);
  };

  return (
    <View style={[styles.card, { backgroundColor: surface, borderColor: border }]}>
      <BlurView
        pointerEvents="none"
        intensity={fromMe ? 18 : 28}
        tint={isDark ? "dark" : "light"}
        style={StyleSheet.absoluteFill}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("playlist.sharedPlaylist")}: ${name}`}
        onPress={open}
        style={styles.topRow}
      >
        <PlaylistMosaic artworks={artworks} size={62} radius={14} />
        <View style={styles.meta}>
          <View style={styles.badgeRow}>
            <Ionicons name="list" size={12} color={accent} />
            <Text style={[styles.badge, { color: accent }]} numberOfLines={1}>
              {t("playlist.sharedPlaylist")}
            </Text>
          </View>
          <Text style={[styles.title, { color: ink }]} numberOfLines={2}>
            {name}
          </Text>
          <Text style={[styles.sub, { color: muted }]} numberOfLines={1}>
            {trackCount === 1
              ? t("playlist.oneSong")
              : t("playlist.songCount").replace("{count}", String(trackCount))}
            {payload.creatorName ? ` · ${payload.creatorName}` : ""}
          </Text>
        </View>
      </Pressable>

      <View style={[styles.actions, { borderTopColor: border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("playlist.openPlaylist")}
          onPress={open}
          style={({ pressed }) => [
            styles.btn,
            {
              backgroundColor: fromMe ? "rgba(255,255,255,0.2)" : colors.lilac,
              opacity: pressed ? 0.78 : 1,
            },
          ]}
        >
          <Ionicons name="musical-notes-outline" size={14} color={accent} />
          <Text style={[styles.btnLabel, { color: accent }]} numberOfLines={1}>
            {t("playlist.openPlaylist")}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("playlist.listenTogether")}
          onPress={listenTogether}
          style={({ pressed }) => [
            styles.btn,
            {
              backgroundColor: fromMe ? "rgba(255,255,255,0.12)" : colors.paper,
              borderColor: border,
              borderWidth: StyleSheet.hairlineWidth,
              opacity: pressed ? 0.78 : 1,
            },
          ]}
        >
          <Ionicons name="headset-outline" size={14} color={ink} />
          <Text style={[styles.btnLabel, { color: ink }]} numberOfLines={1}>
            {t("playlist.listenTogether")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    maxWidth: 262,
    alignSelf: "stretch",
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    gap: 12,
    minWidth: 0,
  },
  meta: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  badge: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 19,
  },
  sub: {
    fontSize: 12,
    fontWeight: "500",
  },
  actions: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  btn: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 11,
  },
  btnLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
});
