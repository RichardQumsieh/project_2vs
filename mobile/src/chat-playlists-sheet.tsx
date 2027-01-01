import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { api } from "./api";
import {
  formatPlaylistDuration,
  formatTrackDuration,
  playlistsApi,
  playlistToTogetherQueue,
  reorderItemsLocally,
  type ChatPlaylist,
  type ChatPlaylistItem,
  type ChatPlaylistItemInput,
} from "./chat-playlists-client";
import { t } from "./i18n";
import {
  extractYoutubeVideoId,
  type TogetherControlMode,
  type TogetherMedia,
  type TogetherQueueState,
} from "./listen-together-sync";
import { mimeForAudioUri, resolveMusicStreamUrl } from "./music-share";
import type { SavedSong } from "./music-model";
import { PlaylistMosaic } from "./playlist-mosaic";
import { presenceApi } from "./presence-api";
import { listSavedSongs } from "./studio-library";
import { useColors } from "./theme";
import {
  onPlayerRuntime,
  playTracks,
  repeatQueue,
  runtimeState,
  shuffleQueue,
  skipNext,
  skipPrevious,
  togglePlay,
} from "./player/player-runtime";
import { currentTrack } from "./player/queue-store";
import type { PlayerTrack } from "./player/types";

const ROW_HEIGHT = 76;

type YtSearchHit = {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  artworkUrl: string;
  durationMs?: number;
};

function DraggablePlaylistRow({
  item,
  index,
  total,
  isPlaying,
  dragEnabled,
  onPlay,
  onVote,
  onRemove,
  onMove,
}: {
  item: ChatPlaylistItem;
  index: number;
  total: number;
  isPlaying: boolean;
  dragEnabled: boolean;
  onPlay: () => void;
  onVote: () => void;
  onRemove: () => void;
  onMove: (fromIndex: number, toIndex: number) => void;
}) {
  const colors = useColors();
  const isDark = colors.scheme === "dark";
  const translateY = useSharedValue(0);
  const dragging = useSharedValue(0);
  const lastStepRef = useRef(0);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .enabled(dragEnabled && total > 1)
        .activateAfterLongPress(140)
        .onStart(() => {
          dragging.value = withTiming(1, { duration: 140, easing: Easing.out(Easing.cubic) });
          lastStepRef.current = 0;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
        })
        .onUpdate((e) => {
          translateY.value = e.translationY;
          const step = Math.round(e.translationY / ROW_HEIGHT);
          if (step !== lastStepRef.current) {
            lastStepRef.current = step;
            void Haptics.selectionAsync().catch(() => undefined);
          }
        })
        .onEnd((e) => {
          const delta = Math.round(e.translationY / ROW_HEIGHT);
          const target = Math.max(0, Math.min(total - 1, index + delta));
          translateY.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.cubic) });
          dragging.value = withTiming(0, { duration: 160, easing: Easing.out(Easing.cubic) });
          if (target !== index) {
            onMove(index, target);
          }
        })
        .onFinalize(() => {
          translateY.value = withTiming(0, { duration: 160, easing: Easing.out(Easing.cubic) });
          dragging.value = withTiming(0, { duration: 160, easing: Easing.out(Easing.cubic) });
        }),
    [dragEnabled, total, index, onMove, translateY, dragging],
  );

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: translateY.value },
      { scale: 1 + dragging.value * 0.02 },
    ],
    zIndex: dragging.value > 0.1 ? 30 : 1,
    elevation: dragging.value > 0.1 ? 8 : 0,
  }));

  const rowBg = isPlaying
    ? isDark
      ? "rgba(139,92,246,0.22)"
      : "rgba(109,85,165,0.12)"
    : isDark
      ? "rgba(255,255,255,0.045)"
      : "rgba(255,255,255,0.82)";

  return (
    <Animated.View
      style={[
        styles.trackRow,
        {
          backgroundColor: rowBg,
          borderColor: isPlaying ? colors.purple : colors.line,
        },
        animStyle,
      ]}
    >
      {dragEnabled && total > 1 ? (
        <GestureDetector gesture={pan}>
          <View
            accessible
            accessibilityLabel={t("playlist.dragToReorder")}
            style={styles.dragHandle}
          >
            <Ionicons name="reorder-two" size={20} color={colors.faint} />
          </View>
        </GestureDetector>
      ) : (
        <View style={styles.rankBadge}>
          <Text style={[styles.rankText, { color: colors.faint }]}>{index + 1}</Text>
        </View>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.title}
        onPress={onPlay}
        style={styles.trackMain}
      >
        <View style={[styles.thumb, { backgroundColor: colors.lilac }]}>
          {item.artworkUrl ? (
            <Image source={{ uri: item.artworkUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : (
            <Ionicons name="musical-note" size={18} color={colors.purple} />
          )}
          {isPlaying ? (
            <View style={styles.playingOverlay}>
              <Ionicons name="volume-high" size={14} color="#FFFFFF" />
            </View>
          ) : null}
        </View>

        <View style={styles.trackMeta}>
          <Text
            style={[styles.trackTitle, { color: isPlaying ? colors.purple : colors.ink }]}
            numberOfLines={1}
          >
            {item.title}
          </Text>
          <Text style={[styles.trackSub, { color: colors.muted }]} numberOfLines={1}>
            {item.artist}
            {item.durationMs ? ` · ${formatTrackDuration(item.durationMs)}` : ""}
          </Text>
          <Text style={[styles.addedBy, { color: colors.faint }]} numberOfLines={1}>
            {t("playlist.addedBy").replace("{name}", item.addedByName)}
          </Text>
        </View>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("playlist.upvote")}
        onPress={onVote}
        style={({ pressed }) => [
          styles.votePill,
          {
            backgroundColor: item.votedByMe ? colors.purple : colors.lilac,
            opacity: pressed ? 0.78 : 1,
          },
        ]}
      >
        <Ionicons
          name={item.votedByMe ? "arrow-up" : "arrow-up-outline"}
          size={13}
          color={item.votedByMe ? "#FFFFFF" : colors.purple}
        />
        <Text
          style={[
            styles.voteCount,
            { color: item.votedByMe ? "#FFFFFF" : colors.purple },
          ]}
        >
          {item.voteCount}
        </Text>
      </Pressable>

      {item.canRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("playlist.removeSong")}
          onPress={onRemove}
          hitSlop={6}
          style={styles.removeBtn}
        >
          <Ionicons name="trash-outline" size={16} color={colors.faint} />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

export function ChatPlaylistsSheet({
  visible,
  conversationId,
  playlists,
  initialPlaylistId,
  onClose,
  onRefresh,
  onPlaylistUpdated,
  onPlaylistDeleted,
  onSharePlaylistCard,
  onStartListenTogetherQueue,
}: {
  visible: boolean;
  conversationId: string;
  playlists: ChatPlaylist[];
  initialPlaylistId?: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onPlaylistUpdated: (playlist: ChatPlaylist) => void;
  onPlaylistDeleted: (playlistId: string) => void;
  onSharePlaylistCard: (playlist: ChatPlaylist) => void;
  onStartListenTogetherQueue: (
    media: TogetherMedia,
    controlMode: TogetherControlMode,
    queue: TogetherQueueState,
  ) => Promise<void>;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const isDark = colors.scheme === "dark";

  const [selectedId, setSelectedId] = useState<string | null>(initialPlaylistId ?? null);
  const [creatingName, setCreatingName] = useState("");
  const [creating, setCreating] = useState(false);
  const [addingMode, setAddingMode] = useState(false);
  const [pickerTab, setPickerTab] = useState<"youtube" | "studio">("youtube");
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [ytResults, setYtResults] = useState<YtSearchHit[]>([]);
  const [studioSongs, setStudioSongs] = useState<SavedSong[]>([]);
  const [busyAddId, setBusyAddId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Global music player state (playlists route into the shared player queue)
  const [globalRuntime, setGlobalRuntime] = useState(() => runtimeState());
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastVis = useSharedValue(0);

  useEffect(() => onPlayerRuntime(setGlobalRuntime), []);

  const showToast = useCallback(
    (msg: string) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToastText(msg);
      toastVis.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      toastTimerRef.current = setTimeout(() => {
        toastVis.value = withTiming(0, { duration: 200, easing: Easing.in(Easing.cubic) });
        toastTimerRef.current = setTimeout(() => setToastText(null), 210);
      }, 2200);
    },
    [toastVis],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const toastAnimStyle = useAnimatedStyle(() => ({
    opacity: toastVis.value,
    transform: [{ translateY: (1 - toastVis.value) * -8 }],
  }));

  useEffect(() => {
    if (visible) {
      onRefresh();
      if (initialPlaylistId) setSelectedId(initialPlaylistId);
    } else {
      setAddingMode(false);
      setRenaming(false);
      setError(null);
    }
  }, [visible, initialPlaylistId]);

  useEffect(() => {
    if (addingMode && pickerTab === "studio") {
      void listSavedSongs()
        .then((songs) => setStudioSongs(songs.filter((s) => Boolean(s.neuralUri))))
        .catch(() => setStudioSongs([]));
    }
  }, [addingMode, pickerTab]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedId) ?? null,
    [playlists, selectedId],
  );

  const globalCurrent = currentTrack(globalRuntime.queue);
  const activePlayingIndex = useMemo(() => {
    if (!activePlaylist || !globalCurrent) return null;
    const idx = activePlaylist.items.findIndex(
      (it) =>
        globalCurrent.id === `pl:${it.id}` ||
        (it.kind === "youtube" && it.videoId && globalCurrent.source === "youtube" && globalCurrent.videoId === it.videoId),
    );
    return idx >= 0 ? idx : null;
  }, [activePlaylist, globalCurrent]);

  const activePlayingItem =
    activePlaylist && activePlayingIndex !== null
      ? activePlaylist.items[activePlayingIndex] ?? null
      : null;

  const playPlaylistInGlobal = useCallback(
    async (playlist: ChatPlaylist, startIndex: number) => {
      if (!playlist.items.length || loadingQueue) return;
      setLoadingQueue(true);
      setError(null);
      try {
        const resolved = await Promise.all(
          playlist.items.map(async (item): Promise<PlayerTrack | null> => {
            if (item.kind === "youtube" && item.videoId) {
              return {
                id: `pl:${item.id}`,
                source: "youtube",
                videoId: item.videoId,
                title: item.title,
                artist: item.artist,
                artworkUrl: item.artworkUrl,
                durationMs: item.durationMs,
              };
            }
            if (item.kind === "generated" && item.trackId) {
              try {
                const res = await api.musicTrackStreamUrl(item.trackId, conversationId);
                return {
                  id: `pl:${item.id}`,
                  source: "neural",
                  uri: resolveMusicStreamUrl(res.url),
                  title: item.title,
                  artist: item.artist,
                  artworkUrl: item.artworkUrl,
                  durationMs: item.durationMs,
                };
              } catch {
                return null;
              }
            }
            return null;
          }),
        );
        const targetId = `pl:${playlist.items[startIndex]?.id ?? ""}`;
        const tracks = resolved.filter((tr): tr is PlayerTrack => tr !== null);
        if (!tracks.length) {
          setError(t("together.trackError"));
          return;
        }
        const mappedIndex = Math.max(0, tracks.findIndex((tr) => tr.id === targetId));
        await playTracks(tracks, mappedIndex);
      } catch {
        setError(t("together.trackError"));
      } finally {
        setLoadingQueue(false);
      }
    },
    [conversationId, loadingQueue],
  );

  async function handleCreatePlaylist() {
    const clean = creatingName.trim();
    if (!clean || creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await playlistsApi.create(conversationId, { name: clean });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setCreatingName("");
      onPlaylistUpdated(res.playlist);
      setSelectedId(res.playlist.id);
    } catch {
      setError(t("playlist.createFailed"));
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleSortByVotes() {
    if (!activePlaylist) return;
    void Haptics.selectionAsync().catch(() => undefined);
    try {
      const res = await playlistsApi.update(activePlaylist.id, {
        sortByVotes: !activePlaylist.sortByVotes,
      });
      onPlaylistUpdated(res.playlist);
    } catch {
      setError(t("playlist.updateFailed"));
    }
  }

  async function handleSaveRename() {
    if (!activePlaylist) return;
    const clean = renameDraft.trim();
    if (!clean) return;
    try {
      const res = await playlistsApi.update(activePlaylist.id, { name: clean });
      onPlaylistUpdated(res.playlist);
      setRenaming(false);
    } catch {
      setError(t("playlist.updateFailed"));
    }
  }

  function confirmDeletePlaylist() {
    if (!activePlaylist) return;
    Alert.alert(
      t("playlist.deleteTitle"),
      t("playlist.deleteConfirm").replace("{name}", activePlaylist.name),
      [
        { text: t("cancel"), style: "cancel" },
        {
          text: t("delete"),
          style: "destructive",
          onPress: () => {
            const id = activePlaylist.id;
            void playlistsApi
              .remove(id)
              .then(() => {
                onPlaylistDeleted(id);
                setSelectedId(null);
              })
              .catch(() => setError(t("playlist.deleteFailed")));
          },
        },
      ],
    );
  }

  async function handleVote(item: ChatPlaylistItem) {
    if (!activePlaylist) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    try {
      const res = await playlistsApi.toggleVote(activePlaylist.id, item.id);
      onPlaylistUpdated(res.playlist);
    } catch {
      setError(t("playlist.voteFailed"));
    }
  }

  async function handleRemoveItem(item: ChatPlaylistItem) {
    if (!activePlaylist) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    try {
      const res = await playlistsApi.removeItem(activePlaylist.id, item.id);
      onPlaylistUpdated(res.playlist);
    } catch {
      setError(t("playlist.removeFailed"));
    }
  }

  const handleMoveItem = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (!activePlaylist) return;
      const reordered = reorderItemsLocally(activePlaylist.items, fromIndex, toIndex);
      onPlaylistUpdated({ ...activePlaylist, items: reordered });
      void playlistsApi
        .reorder(
          activePlaylist.id,
          reordered.map((i) => i.id),
        )
        .then((res) => onPlaylistUpdated(res.playlist))
        .catch(() => {
          setError(t("playlist.reorderFailed"));
          onRefresh();
        });
    },
    [activePlaylist, onPlaylistUpdated, onRefresh],
  );

  async function handleLaunchTogether(startIndex = 0) {
    if (!activePlaylist) return;
    const queue = playlistToTogetherQueue(activePlaylist, {
      startIndex,
      shuffle: globalRuntime.queue.shuffle,
      repeat: globalRuntime.queue.repeat,
    });
    if (!queue) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    try {
      await onStartListenTogetherQueue(queue.items[queue.currentIndex], "host-only", queue);
      onClose();
    } catch {
      setError(t("together.startFailed"));
    }
  }

  async function runYoutubeSearch() {
    const q = searchQuery.trim();
    if (!q || extractYoutubeVideoId(q)) return;
    setSearching(true);
    setError(null);
    try {
      const res = await presenceApi.musicSearch(q);
      const hits: YtSearchHit[] = [];
      for (const item of res.tracks) {
        if (typeof item.videoId === "string" && item.videoId.length === 11) {
          hits.push({
            id: item.videoId,
            videoId: item.videoId,
            title: item.title || "YouTube Video",
            artist: item.artist || item.channelTitle || "YouTube",
            artworkUrl:
              item.artworkUrl || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
            durationMs: item.durationMs,
          });
        }
      }
      setYtResults(hits);
    } catch {
      setError(t("studio.searchFailed"));
    } finally {
      setSearching(false);
    }
  }

  async function addYoutubeItem(item: {
    videoId: string;
    title: string;
    artist: string;
    artworkUrl?: string;
    durationMs?: number;
  }) {
    if (!activePlaylist || busyAddId) return;
    setBusyAddId(item.videoId);
    setError(null);
    try {
      const input: ChatPlaylistItemInput = {
        kind: "youtube",
        videoId: item.videoId,
        title: item.title,
        artist: item.artist,
        artworkUrl: item.artworkUrl,
        durationMs: item.durationMs,
      };
      const res = await playlistsApi.addItem(activePlaylist.id, input);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onPlaylistUpdated(res.playlist);
      showToast(t("playlist.musicAdded"));
    } catch {
      setError(t("playlist.addFailed"));
    } finally {
      setBusyAddId(null);
    }
  }

  async function addStudioSong(song: SavedSong) {
    if (!activePlaylist || !song.neuralUri || busyAddId) return;
    setBusyAddId(song.id);
    setError(null);
    try {
      const audioBase64 = await new File(song.neuralUri).base64();
      const { track } = await api.uploadMusicTrack({
        title: song.title.trim().slice(0, 160) || "Sophia Studio Track",
        artist: "Sophia Studio",
        mimeType: mimeForAudioUri(song.neuralUri),
        audioBase64,
      });
      await api.shareMusicTrack(track.id, [conversationId]);
      const res = await playlistsApi.addItem(activePlaylist.id, {
        kind: "generated",
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        durationMs: track.durationMs ?? undefined,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onPlaylistUpdated(res.playlist);
      showToast(t("playlist.musicAdded"));
    } catch {
      setError(t("playlist.addFailed"));
    } finally {
      setBusyAddId(null);
    }
  }

  const pastedVideoId = extractYoutubeVideoId(searchQuery);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={[styles.root, { backgroundColor: colors.bg }]}>
          {/* Top Navigation Bar */}
          <View style={[styles.navBar, { borderBottomColor: colors.line, paddingTop: Math.max(insets.top + 8, 16), backgroundColor: colors.paper }]}>
            {activePlaylist ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("playlist.back")}
                onPress={() => {
                  if (addingMode) {
                    setAddingMode(false);
                  } else {
                    setSelectedId(null);
                  }
                }}
                style={[styles.navIconBtn, { backgroundColor: colors.lilac }]}
              >
                <Ionicons name="chevron-back" size={18} color={colors.ink} />
              </Pressable>
            ) : (
              <View style={[styles.navIconBtn, { backgroundColor: colors.lilac }]}>
                <Ionicons name="musical-notes" size={17} color={colors.purple} />
              </View>
            )}

            <View style={{ flex: 1 }}>
              <Text style={[styles.navTitle, { color: colors.ink }]} numberOfLines={1}>
                {addingMode
                  ? t("playlist.addSong")
                  : activePlaylist
                    ? activePlaylist.name
                    : t("playlist.title")}
              </Text>
              <Text style={[styles.navSub, { color: colors.muted }]} numberOfLines={1}>
                {addingMode
                  ? activePlaylist?.name ?? ""
                  : activePlaylist
                    ? `${activePlaylist.trackCount === 1 ? t("playlist.oneSong") : t("playlist.songCount").replace("{count}", String(activePlaylist.trackCount))}${activePlaylist.totalDurationMs > 0 ? ` · ${formatPlaylistDuration(activePlaylist.totalDurationMs)}` : ""}`
                    : t("playlist.subtitle")}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("playlist.close")}
              onPress={onClose}
              style={[styles.navIconBtn, { backgroundColor: colors.lilac }]}
            >
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>

          {error ? (
            <View style={[styles.errorBanner, { backgroundColor: isDark ? "rgba(239,68,68,0.16)" : "rgba(239,68,68,0.1)" }]}>
              <Text style={[styles.errorText, { color: "#EF4444" }]}>{error}</Text>
            </View>
          ) : null}

          {toastText ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.toastBanner,
                {
                  backgroundColor: isDark ? "rgba(139,92,246,0.22)" : "rgba(139,92,246,0.12)",
                  borderColor: colors.purple,
                },
                toastAnimStyle,
              ]}
            >
              <Ionicons name="checkmark-circle" size={16} color={colors.purple} />
              <Text style={[styles.toastText, { color: colors.ink }]}>{toastText}</Text>
            </Animated.View>
          ) : null}

          {/* VIEW 1: PLAYLIST LIST */}
          {!activePlaylist ? (
            <View style={styles.flex}>
              <View style={[styles.createBar, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <TextInput
                  value={creatingName}
                  onChangeText={setCreatingName}
                  placeholder={t("playlist.newNamePlaceholder")}
                  placeholderTextColor={colors.faint}
                  maxLength={80}
                  returnKeyType="done"
                  onSubmitEditing={() => void handleCreatePlaylist()}
                  style={[styles.createInput, { color: colors.ink }]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("playlist.create")}
                  disabled={!creatingName.trim() || creating}
                  onPress={() => void handleCreatePlaylist()}
                  style={({ pressed }) => [
                    styles.primaryPill,
                    {
                      backgroundColor: colors.purple,
                      opacity: !creatingName.trim() || creating ? 0.45 : pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  {creating ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="add" size={16} color="#FFFFFF" />
                      <Text style={styles.primaryPillText}>{t("playlist.create")}</Text>
                    </>
                  )}
                </Pressable>
              </View>

              <FlatList
                data={playlists}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.listPad}
                ListEmptyComponent={
                  <View style={[styles.emptyState, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                    <View style={[styles.emptyIcon, { backgroundColor: colors.lilac }]}>
                      <Ionicons name="musical-notes" size={30} color={colors.purple} />
                    </View>
                    <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                      {t("playlist.emptyTitle")}
                    </Text>
                    <Text style={[styles.emptyDesc, { color: colors.muted }]}>
                      {t("playlist.emptyDesc")}
                    </Text>
                  </View>
                }
                renderItem={({ item }) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={item.name}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setSelectedId(item.id);
                    }}
                    style={({ pressed }) => [
                      styles.playlistCard,
                      {
                        backgroundColor: colors.paper,
                        borderColor: colors.line,
                        opacity: pressed ? 0.84 : 1,
                      },
                    ]}
                  >
                    <PlaylistMosaic artworks={item.coverArtworks} size={64} radius={15} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={[styles.playlistName, { color: colors.ink }]} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={[styles.playlistMeta, { color: colors.muted }]} numberOfLines={1}>
                        {item.trackCount === 1
                          ? t("playlist.oneSong")
                          : t("playlist.songCount").replace("{count}", String(item.trackCount))}
                        {item.totalDurationMs > 0
                          ? ` · ${formatPlaylistDuration(item.totalDurationMs)}`
                          : ""}
                      </Text>
                      <Text style={[styles.playlistBy, { color: colors.faint }]} numberOfLines={1}>
                        {t("playlist.createdBy").replace("{name}", item.createdByName)}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.faint} />
                  </Pressable>
                )}
              />
            </View>
          ) : addingMode ? (
            /* VIEW 3: ADD SONG PICKER (YouTube + Studio Library) */
            <View style={styles.flex}>
              <View style={[styles.tabRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <Pressable
                  onPress={() => setPickerTab("youtube")}
                  style={[
                    styles.tabBtn,
                    pickerTab === "youtube" && { backgroundColor: colors.purple },
                  ]}
                >
                  <Ionicons
                    name="logo-youtube"
                    size={15}
                    color={pickerTab === "youtube" ? "#FFFFFF" : colors.muted}
                  />
                  <Text
                    style={[
                      styles.tabLabel,
                      { color: pickerTab === "youtube" ? "#FFFFFF" : colors.muted },
                    ]}
                  >
                    YouTube
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setPickerTab("studio")}
                  style={[
                    styles.tabBtn,
                    pickerTab === "studio" && { backgroundColor: colors.purple },
                  ]}
                >
                  <Ionicons
                    name="sparkles"
                    size={15}
                    color={pickerTab === "studio" ? "#FFFFFF" : colors.muted}
                  />
                  <Text
                    style={[
                      styles.tabLabel,
                      { color: pickerTab === "studio" ? "#FFFFFF" : colors.muted },
                    ]}
                  >
                    {t("playlist.studioLibrary")}
                  </Text>
                </Pressable>
              </View>

              {pickerTab === "youtube" ? (
                <View style={styles.flex}>
                  <View style={[styles.createBar, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    <Ionicons name="search" size={16} color={colors.faint} style={{ marginLeft: 6 }} />
                    <TextInput
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      placeholder={t("playlist.searchYoutubePlaceholder")}
                      placeholderTextColor={colors.faint}
                      returnKeyType="search"
                      onSubmitEditing={() => void runYoutubeSearch()}
                      style={[styles.createInput, { color: colors.ink }]}
                    />
                    <Pressable
                      onPress={() => void runYoutubeSearch()}
                      disabled={!searchQuery.trim() || searching}
                      style={[styles.primaryPill, { backgroundColor: colors.purple, opacity: !searchQuery.trim() ? 0.45 : 1 }]}
                    >
                      {searching ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.primaryPillText}>{t("playlist.search")}</Text>
                      )}
                    </Pressable>
                  </View>

                  {pastedVideoId ? (
                    <Pressable
                      onPress={() =>
                        void addYoutubeItem({
                          videoId: pastedVideoId,
                          title: "YouTube Video",
                          artist: "YouTube",
                        })
                      }
                      style={[styles.pastedRow, { backgroundColor: colors.lilac, borderColor: colors.purple }]}
                    >
                      <Ionicons name="link" size={18} color={colors.purple} />
                      <Text style={[styles.pastedText, { color: colors.ink }]} numberOfLines={1}>
                        {t("playlist.addPastedVideo")} ({pastedVideoId})
                      </Text>
                      {busyAddId === pastedVideoId ? (
                        <ActivityIndicator size="small" color={colors.purple} />
                      ) : (
                        <Ionicons name="add-circle" size={22} color={colors.purple} />
                      )}
                    </Pressable>
                  ) : null}

                  <FlatList
                    data={ytResults}
                    keyExtractor={(item) => item.id}
                    contentContainerStyle={styles.listPad}
                    ListEmptyComponent={
                      <View style={styles.emptySearch}>
                        <Ionicons name="search-outline" size={28} color={colors.faint} />
                        <Text style={[styles.emptyDesc, { color: colors.muted }]}>
                          {t("playlist.searchYoutubeHint")}
                        </Text>
                      </View>
                    }
                    renderItem={({ item }) => {
                      const existingItem = activePlaylist?.items.find(
                        (it) => it.kind === "youtube" && it.videoId === item.videoId,
                      );
                      return (
                        <Pressable
                          onPress={() => {
                            if (!existingItem) void addYoutubeItem(item);
                          }}
                          disabled={Boolean(busyAddId) || Boolean(existingItem)}
                          style={({ pressed }) => [
                            styles.pickerRow,
                            {
                              backgroundColor: colors.paper,
                              borderColor: existingItem ? colors.purple : colors.line,
                              opacity: pressed ? 0.85 : 1,
                            },
                          ]}
                        >
                          <Image source={{ uri: item.artworkUrl }} style={styles.thumb} contentFit="cover" />
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
                              {item.title}
                            </Text>
                            <Text style={[styles.trackSub, { color: colors.muted }]} numberOfLines={1}>
                              {item.artist}
                              {item.durationMs ? ` · ${formatTrackDuration(item.durationMs)}` : ""}
                            </Text>
                          </View>
                          {busyAddId === item.videoId ? (
                            <ActivityIndicator size="small" color={colors.purple} />
                          ) : existingItem ? (
                            <View style={styles.addedRowActions}>
                              <View style={[styles.addedChip, { backgroundColor: colors.lilac }]}>
                                <Ionicons name="checkmark" size={13} color={colors.purple} />
                                <Text style={[styles.addedChipText, { color: colors.purple }]}>
                                  {t("playlist.added")}
                                </Text>
                              </View>
                              {existingItem.canRemove ? (
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={t("playlist.removeSong")}
                                  onPress={() => void handleRemoveItem(existingItem)}
                                  hitSlop={6}
                                  style={styles.removeBtn}
                                >
                                  <Ionicons name="trash-outline" size={17} color="#EF4444" />
                                </Pressable>
                              ) : null}
                            </View>
                          ) : (
                            <Ionicons name="add-circle-outline" size={24} color={colors.purple} />
                          )}
                        </Pressable>
                      );
                    }}
                  />
                </View>
              ) : (
                <FlatList
                  data={studioSongs}
                  keyExtractor={(item) => item.id}
                  contentContainerStyle={styles.listPad}
                  ListEmptyComponent={
                    <View style={styles.emptySearch}>
                      <Ionicons name="sparkles-outline" size={28} color={colors.faint} />
                      <Text style={[styles.emptyDesc, { color: colors.muted }]}>
                        {t("playlist.studioEmpty")}
                      </Text>
                    </View>
                  }
                  renderItem={({ item }) => {
                    const existingItem = activePlaylist?.items.find(
                      (it) => it.kind === "generated" && it.title === item.title,
                    );
                    return (
                      <Pressable
                        onPress={() => {
                          if (!existingItem) void addStudioSong(item);
                        }}
                        disabled={Boolean(busyAddId) || Boolean(existingItem)}
                        style={({ pressed }) => [
                          styles.pickerRow,
                          {
                            backgroundColor: colors.paper,
                            borderColor: existingItem ? colors.purple : colors.line,
                            opacity: pressed ? 0.85 : 1,
                          },
                        ]}
                      >
                        <View style={[styles.thumb, { backgroundColor: colors.lilac }]}>
                          <Ionicons name="sparkles" size={18} color={colors.purple} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.trackTitle, { color: colors.ink }]} numberOfLines={1}>
                            {item.title}
                          </Text>
                          <Text style={[styles.trackSub, { color: colors.muted }]} numberOfLines={1}>
                            Sophia Studio
                          </Text>
                        </View>
                        {busyAddId === item.id ? (
                          <ActivityIndicator size="small" color={colors.purple} />
                        ) : existingItem ? (
                          <View style={styles.addedRowActions}>
                            <View style={[styles.addedChip, { backgroundColor: colors.lilac }]}>
                              <Ionicons name="checkmark" size={13} color={colors.purple} />
                              <Text style={[styles.addedChipText, { color: colors.purple }]}>
                                {t("playlist.added")}
                              </Text>
                            </View>
                            {existingItem.canRemove ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t("playlist.removeSong")}
                                onPress={() => void handleRemoveItem(existingItem)}
                                hitSlop={6}
                                style={styles.removeBtn}
                              >
                                <Ionicons name="trash-outline" size={17} color="#EF4444" />
                              </Pressable>
                            ) : null}
                          </View>
                        ) : (
                          <Ionicons name="add-circle-outline" size={24} color={colors.purple} />
                        )}
                      </Pressable>
                    );
                  }}
                />
              )}
            </View>
          ) : (
            /* VIEW 2: PLAYLIST DETAIL */
            <View style={styles.flex}>
              <ScrollView contentContainerStyle={styles.detailScroll}>
                {/* Glass Hero Card */}
                <View style={[styles.heroCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <BlurView
                    pointerEvents="none"
                    intensity={28}
                    tint={isDark ? "dark" : "light"}
                    style={StyleSheet.absoluteFill}
                  />
                  <View style={styles.heroTop}>
                    <PlaylistMosaic artworks={activePlaylist.coverArtworks} size={92} radius={20} />
                    <View style={styles.heroInfo}>
                      {renaming ? (
                        <View style={styles.renameRow}>
                          <TextInput
                            value={renameDraft}
                            onChangeText={setRenameDraft}
                            maxLength={80}
                            autoFocus
                            returnKeyType="done"
                            onSubmitEditing={() => void handleSaveRename()}
                            style={[styles.renameInput, { color: colors.ink, borderColor: colors.purple }]}
                          />
                          <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.saveRename")} onPress={() => void handleSaveRename()} style={styles.iconTiny}>
                            <Ionicons name="checkmark" size={18} color={colors.purple} />
                          </Pressable>
                          <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.cancelRename")} onPress={() => setRenaming(false)} style={styles.iconTiny}>
                            <Ionicons name="close" size={18} color={colors.muted} />
                          </Pressable>
                        </View>
                      ) : (
                        <View style={styles.nameRow}>
                          <Text style={[styles.heroTitle, { color: colors.ink }]} numberOfLines={2}>
                            {activePlaylist.name}
                          </Text>
                          {activePlaylist.canManage ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("playlist.rename")}
                              onPress={() => {
                                setRenameDraft(activePlaylist.name);
                                setRenaming(true);
                              }}
                              hitSlop={8}
                            >
                              <Ionicons name="pencil-outline" size={15} color={colors.muted} />
                            </Pressable>
                          ) : null}
                        </View>
                      )}
                      <Text style={[styles.heroMeta, { color: colors.muted }]}>
                        {t("playlist.createdBy").replace("{name}", activePlaylist.createdByName)}
                      </Text>
                      <View style={styles.heroUtilityRow}>
                        <Pressable
                          onPress={() => {
                            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                            onSharePlaylistCard(activePlaylist);
                            showToast(t("playlist.sharedInChat"));
                          }}
                          style={[styles.miniChip, { backgroundColor: colors.lilac }]}
                        >
                          <Ionicons name="paper-plane-outline" size={12} color={colors.purple} />
                          <Text style={[styles.miniChipText, { color: colors.purple }]}>
                            {t("playlist.shareToChat")}
                          </Text>
                        </Pressable>
                        {activePlaylist.canManage ? (
                          <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.deletePlaylist")}
                            onPress={confirmDeletePlaylist}
                            style={[styles.miniChip, { backgroundColor: isDark ? "rgba(239,68,68,0.14)" : "rgba(239,68,68,0.08)" }]}
                          >
                            <Ionicons name="trash-outline" size={12} color={"#EF4444"} />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>

                  {/* Primary Playback & Add Controls */}
                  <View style={styles.heroActions}>
                    <Pressable
                      disabled={activePlaylist.items.length === 0}
                      onPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                        void playPlaylistInGlobal(activePlaylist, 0);
                      }}
                      style={({ pressed }) => [
                        styles.heroBtn,
                        {
                          backgroundColor: colors.purple,
                          opacity: activePlaylist.items.length === 0 ? 0.45 : pressed ? 0.82 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="play" size={15} color="#FFFFFF" />
                      <Text style={styles.heroBtnLight}>{t("playlist.playSolo")}</Text>
                    </Pressable>

                    <Pressable
                      disabled={activePlaylist.items.length === 0}
                      onPress={() => void handleLaunchTogether(activePlayingIndex ?? 0)}
                      style={({ pressed }) => [
                        styles.heroBtn,
                        {
                          backgroundColor: colors.lilac,
                          opacity: activePlaylist.items.length === 0 ? 0.45 : pressed ? 0.82 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="headset" size={15} color={colors.purple} />
                      <Text style={[styles.heroBtnAccent, { color: colors.purple }]}>
                        {t("playlist.listenTogether")}
                      </Text>
                    </Pressable>

                    <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.addSongs")}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setAddingMode(true);
                      }}
                      style={({ pressed }) => [
                        styles.addSongIconBtn,
                        {
                          borderColor: colors.line,
                          backgroundColor: colors.bg,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="add" size={20} color={colors.ink} />
                    </Pressable>
                  </View>
                </View>

                {/* Sort by Votes Toggle Bar */}
                <View style={styles.sortBar}>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: activePlaylist.sortByVotes }}
                    onPress={() => void handleToggleSortByVotes()}
                    style={[
                      styles.sortPill,
                      {
                        backgroundColor: activePlaylist.sortByVotes ? colors.purple : colors.paper,
                        borderColor: activePlaylist.sortByVotes ? colors.purple : colors.line,
                      },
                    ]}
                  >
                    <Ionicons
                      name="flame-outline"
                      size={14}
                      color={activePlaylist.sortByVotes ? "#FFFFFF" : colors.purple}
                    />
                    <Text
                      style={[
                        styles.sortPillText,
                        { color: activePlaylist.sortByVotes ? "#FFFFFF" : colors.ink },
                      ]}
                    >
                      {t("playlist.sortByVotes")}
                    </Text>
                  </Pressable>
                  <Text style={[styles.sortHint, { color: colors.faint }]} numberOfLines={1}>
                    {activePlaylist.sortByVotes
                      ? t("playlist.sortedByVotesHint")
                      : t("playlist.dragHint")}
                  </Text>
                </View>

                {/* Track List */}
                {activePlaylist.items.length === 0 ? (
                  <View style={[styles.emptyState, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                    <Ionicons name="disc-outline" size={30} color={colors.purple} />
                    <Text style={[styles.emptyTitle, { color: colors.ink }]}>
                      {t("playlist.emptyTracksTitle")}
                    </Text>
                    <Text style={[styles.emptyDesc, { color: colors.muted }]}>
                      {t("playlist.emptyTracksDesc")}
                    </Text>
                    <Pressable
                      onPress={() => setAddingMode(true)}
                      style={[styles.primaryPill, { backgroundColor: colors.purple, marginTop: 6 }]}
                    >
                      <Ionicons name="add" size={16} color="#FFFFFF" />
                      <Text style={styles.primaryPillText}>{t("playlist.addSong")}</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.trackList}>
                    {activePlaylist.items.map((item, idx) => (
                      <DraggablePlaylistRow
                        key={item.id}
                        item={item}
                        index={idx}
                        total={activePlaylist.items.length}
                        isPlaying={activePlayingIndex === idx}
                        dragEnabled={!activePlaylist.sortByVotes}
                        onPlay={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          void playPlaylistInGlobal(activePlaylist, idx);
                        }}
                        onVote={() => void handleVote(item)}
                        onRemove={() => void handleRemoveItem(item)}
                        onMove={handleMoveItem}
                      />
                    ))}
                  </View>
                )}
              </ScrollView>

              {/* Synced Global Player Bar (controls global queue without hiding YouTube video) */}
              {activePlayingItem ? (
                <View style={[styles.soloBar, { backgroundColor: colors.paper, borderTopColor: colors.line, paddingBottom: Math.max(insets.bottom + 8, 12) }]}>
                  <BlurView
                    pointerEvents="none"
                    intensity={34}
                    tint={isDark ? "dark" : "light"}
                    style={StyleSheet.absoluteFill}
                  />
                  <View style={styles.soloRow}>
                    <View style={[styles.soloThumb, { backgroundColor: colors.lilac }]}>
                      {activePlayingItem.artworkUrl ? (
                        <Image source={{ uri: activePlayingItem.artworkUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
                      ) : (
                        <Ionicons name="musical-note" size={16} color={colors.purple} />
                      )}
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.soloTitle, { color: colors.ink }]} numberOfLines={1}>
                        {activePlayingItem.title}
                      </Text>
                      <Text style={[styles.soloArtist, { color: colors.muted }]} numberOfLines={1}>
                        {activePlayingItem.artist}
                      </Text>
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.shuffle")}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        shuffleQueue();
                      }}
                      hitSlop={6}
                    >
                      <Ionicons
                        name="shuffle"
                        size={18}
                        color={globalRuntime.queue.shuffle ? colors.purple : colors.faint}
                      />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.previous")} onPress={() => void skipPrevious()} hitSlop={6}>
                      <Ionicons name="play-skip-back" size={19} color={colors.ink} />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={globalRuntime.queue.playing ? t("a11yLaunch.pause") : t("a11yLaunch.play")}
                      onPress={() => void togglePlay()}
                      style={[styles.soloPlayBtn, { backgroundColor: colors.purple }]}
                    >
                      {loadingQueue ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Ionicons name={globalRuntime.queue.playing ? "pause" : "play"} size={16} color="#FFFFFF" />
                      )}
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.next")} onPress={() => void skipNext()} hitSlop={6}>
                      <Ionicons name="play-skip-forward" size={19} color={colors.ink} />
                    </Pressable>
                    <Pressable onPress={() => repeatQueue()} hitSlop={6} style={styles.repeatBtn}>
                      <Ionicons
                        name="repeat"
                        size={18}
                        color={globalRuntime.queue.repeat !== "off" ? colors.purple : colors.faint}
                      />
                      {globalRuntime.queue.repeat === "one" ? (
                        <Text style={[styles.repeatOne, { color: colors.purple }]}>1</Text>
                      ) : null}
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  navBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  navIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  navTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  navSub: {
    fontSize: 12,
    marginTop: 1,
  },
  errorBanner: {
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: "500",
  },
  createBar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    padding: 6,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  createInput: {
    flex: 1,
    fontSize: 14,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  primaryPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 11,
  },
  primaryPillText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  listPad: {
    padding: 16,
    gap: 10,
    paddingBottom: 32,
  },
  playlistCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  playlistName: {
    fontSize: 16,
    fontWeight: "700",
  },
  playlistMeta: {
    fontSize: 12,
    fontWeight: "500",
  },
  playlistBy: {
    fontSize: 11,
  },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
    marginTop: 12,
  },
  emptyIcon: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  detailScroll: {
    padding: 16,
    paddingBottom: 36,
    gap: 14,
  },
  heroCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    padding: 14,
    gap: 14,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  heroInfo: {
    flex: 1,
    gap: 5,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  heroTitle: {
    fontSize: 19,
    fontWeight: "700",
    flexShrink: 1,
  },
  heroMeta: {
    fontSize: 12,
  },
  heroUtilityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 2,
  },
  miniChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
  },
  miniChipText: {
    fontSize: 11,
    fontWeight: "600",
  },
  renameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  renameInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
    borderBottomWidth: 1.5,
    paddingVertical: 2,
  },
  iconTiny: {
    padding: 4,
  },
  heroActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  heroBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 13,
  },
  heroBtnLight: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  heroBtnAccent: {
    fontSize: 13,
    fontWeight: "700",
  },
  addSongIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  sortBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  sortPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sortPillText: {
    fontSize: 12,
    fontWeight: "600",
  },
  sortHint: {
    flex: 1,
    fontSize: 11,
  },
  trackList: {
    gap: 8,
  },
  trackRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: ROW_HEIGHT - 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  dragHandle: {
    paddingHorizontal: 4,
    paddingVertical: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  rankBadge: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  rankText: {
    fontSize: 12,
    fontWeight: "600",
  },
  trackMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  thumb: {
    width: 46,
    height: 46,
    borderRadius: 11,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  playingOverlay: {
    position: "absolute", top: 0, right: 0, bottom: 0, left: 0,
    backgroundColor: "rgba(0,0,0,0.42)",
    alignItems: "center",
    justifyContent: "center",
  },
  trackMeta: {
    flex: 1,
    gap: 2,
  },
  trackTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  trackSub: {
    fontSize: 12,
  },
  addedBy: {
    fontSize: 11,
  },
  votePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
  },
  voteCount: {
    fontSize: 12,
    fontWeight: "700",
  },
  removeBtn: {
    padding: 4,
  },
  tabRow: {
    flexDirection: "row",
    marginHorizontal: 16,
    marginTop: 12,
    padding: 4,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 10,
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  pastedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 4,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  pastedText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptySearch: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 44,
    gap: 8,
  },
  soloBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    overflow: "hidden",
  },
  soloRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  soloThumb: {
    width: 40,
    height: 40,
    borderRadius: 10,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  soloTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  soloArtist: {
    fontSize: 11,
  },
  soloPlayBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  repeatBtn: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  repeatOne: {
    position: "absolute",
    fontSize: 8,
    fontWeight: "800",
  },
  toastBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toastText: { fontSize: 13, fontWeight: "700" },
  addedRowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  addedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  addedChipText: {
    fontSize: 11.5,
    fontWeight: "700",
  },
});
