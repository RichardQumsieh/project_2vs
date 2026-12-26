import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  playlistsApi,
  type ChatPlaylist,
  type ChatPlaylistItemInput,
} from "./chat-playlists-client";
import { t } from "./i18n";
import { PlaylistMosaic } from "./playlist-mosaic";
import { useColors } from "./theme";

export function AddToPlaylistSheet({
  visible,
  conversationId,
  playlists,
  track,
  onClose,
  onPlaylistUpdated,
  onShareNewPlaylistCard,
}: {
  visible: boolean;
  conversationId: string;
  playlists: ChatPlaylist[];
  track: ChatPlaylistItemInput | null;
  onClose: () => void;
  onPlaylistUpdated: (playlist: ChatPlaylist) => void;
  onShareNewPlaylistCard?: (playlist: ChatPlaylist) => void;
}) {
  const colors = useColors();
  const [newName, setNewName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!track) return null;

  const isDark = colors.scheme === "dark";

  async function addToExisting(playlist: ChatPlaylist) {
    if (!track || busyId) return;
    setBusyId(playlist.id);
    setError(null);
    try {
      const res = await playlistsApi.addItem(playlist.id, track);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onPlaylistUpdated(res.playlist);
      onClose();
    } catch {
      setError(t("playlist.addFailed"));
    } finally {
      setBusyId(null);
    }
  }

  async function createAndAdd() {
    const clean = newName.trim();
    if (!clean || !track || busyId) return;
    setBusyId("create");
    setError(null);
    try {
      const res = await playlistsApi.create(conversationId, {
        name: clean,
        initialItem: track,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onPlaylistUpdated(res.playlist);
      onShareNewPlaylistCard?.(res.playlist);
      setNewName("");
      onClose();
    } catch {
      setError(t("playlist.createFailed"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <BlurView
            pointerEvents="none"
            intensity={36}
            tint={isDark ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.handle, { backgroundColor: colors.line }]} />
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.ink }]}>{t("playlist.addToPlaylist")}</Text>
              <Text style={[styles.subtitle, { color: colors.muted }]} numberOfLines={1}>
                {track.title} · {track.artist || (track.kind === "youtube" ? "YouTube" : "Sophia Studio")}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("playlist.close")}
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: colors.lilac }]}
            >
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>

          <View style={[styles.createRow, { borderColor: colors.line, backgroundColor: isDark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.03)" }]}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder={t("playlist.newNamePlaceholder")}
              placeholderTextColor={colors.faint}
              maxLength={80}
              returnKeyType="done"
              onSubmitEditing={() => void createAndAdd()}
              style={[styles.input, { color: colors.ink }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("playlist.createAndAdd")}
              disabled={!newName.trim() || Boolean(busyId)}
              onPress={() => void createAndAdd()}
              style={({ pressed }) => [
                styles.createBtn,
                {
                  backgroundColor: colors.purple,
                  opacity: !newName.trim() || busyId ? 0.45 : pressed ? 0.8 : 1,
                },
              ]}
            >
              {busyId === "create" ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="add" size={16} color="#FFFFFF" />
                  <Text style={styles.createBtnText}>{t("playlist.create")}</Text>
                </>
              )}
            </Pressable>
          </View>

          {error ? <Text style={[styles.error, { color: "#EF4444" }]}>{error}</Text> : null}

          <FlatList
            data={playlists}
            keyExtractor={(item) => item.id}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Ionicons name="musical-notes-outline" size={26} color={colors.faint} />
                <Text style={[styles.emptyText, { color: colors.muted }]}>
                  {t("playlist.emptyAddHint")}
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.name}
                disabled={Boolean(busyId)}
                onPress={() => void addToExisting(item)}
                style={({ pressed }) => [
                  styles.row,
                  {
                    borderColor: colors.line,
                    backgroundColor: isDark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.7)",
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <PlaylistMosaic artworks={item.coverArtworks} size={46} radius={11} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: colors.ink }]} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                    {item.trackCount === 1
                      ? t("playlist.oneSong")
                      : t("playlist.songCount").replace("{count}", String(item.trackCount))}
                  </Text>
                </View>
                {busyId === item.id ? (
                  <ActivityIndicator size="small" color={colors.purple} />
                ) : (
                  <View style={[styles.plusChip, { backgroundColor: colors.lilac }]}>
                    <Ionicons name="add" size={18} color={colors.purple} />
                  </View>
                )}
              </Pressable>
            )}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "76%",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    paddingBottom: 24,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 10,
    marginBottom: 8,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 8,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  createRow: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 18,
    marginTop: 6,
    marginBottom: 10,
    padding: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  createBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  error: {
    fontSize: 12,
    marginHorizontal: 18,
    marginBottom: 8,
  },
  list: {
    maxHeight: 360,
  },
  listContent: {
    paddingHorizontal: 18,
    gap: 8,
    paddingBottom: 12,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  plusChip: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  empty: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 28,
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    textAlign: "center",
  },
});
