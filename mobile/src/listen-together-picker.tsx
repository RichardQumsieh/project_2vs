import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { api } from "./api";
import { appLocale, t } from "./i18n";
import {
  extractYoutubeVideoId,
  formatPublishedAge,
  studioSongMatchesQuery,
  type TogetherControlMode,
  type TogetherMedia,
} from "./listen-together-sync";
import { mimeForAudioUri } from "./music-share";
import type { SavedSong } from "./music-model";
import { presenceApi } from "./presence-api";
import { listSavedSongs } from "./studio-library";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "./theme";

type PickerTab = "youtube" | "studio";

type YtResult = {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  artworkUrl: string;
  durationMs?: number;
  publishedAt?: string;
};

export function ListenTogetherPicker({
  visible,
  conversationId,
  onClose,
  onStart,
}: {
  visible: boolean;
  conversationId: string;
  onClose: () => void;
  onStart: (media: TogetherMedia, controlMode: TogetherControlMode) => Promise<void>;
}) {
  const colors = useColors();
  const isDark = colors.scheme === "dark";
  const [tab, setTab] = useState<PickerTab>("youtube");
  const [controlMode, setControlMode] = useState<TogetherControlMode>("host-only");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<YtResult[]>([]);
  const [studioSongs, setStudioSongs] = useState<SavedSong[]>([]);
  const [studioQuery, setStudioQuery] = useState("");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // Lifts the sheet above the keyboard with a smooth timing curve (no springs).
  const keyboardLift = useRef(new Animated.Value(0)).current;
  const insets = useSafeAreaInsets();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Android Modals live in their own window that ignores adjustResize, so the keyboard
  // would cover this bottom sheet. Track the keyboard height and lift the sheet by it.
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const animateLift = (toValue: number, duration?: number) => {
      Animated.timing(keyboardLift, {
        toValue,
        duration: duration && duration > 0 ? Math.min(duration, 320) : 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    };
    const show = Keyboard.addListener(showEvent, (e) => {
      const height = Math.max(0, e.endCoordinates?.height ?? 0);
      setKeyboardHeight(height);
      animateLift(height, e.duration);
    });
    const hide = Keyboard.addListener(hideEvent, (e) => {
      setKeyboardHeight(0);
      animateLift(0, e?.duration);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [keyboardLift]);

  useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      keyboardLift.setValue(0);
      Keyboard.dismiss();
      return;
    }
    setStudioQuery("");
    setError(null);
    void listSavedSongs()
      .then((songs) => setStudioSongs(songs.filter((s) => Boolean(s.neuralUri))))
      .catch(() => setStudioSongs([]));
  }, [visible]);

  const pastedVideoId = extractYoutubeVideoId(query);
  const visibleStudioSongs = studioSongs.filter((song) => studioSongMatchesQuery(song, studioQuery));
  const uiLang = appLocale() === "ar" ? "ar" : "en";
  const keyboardUp = keyboardHeight > 0;

  async function runSearch() {
    const q = query.trim();
    if (!q || pastedVideoId) return;
    setSearching(true);
    setError(null);
    try {
      // "watch" scope searches every YouTube category in relevance order, like youtube.com,
      // so newly uploaded videos that are not filed under Music still appear.
      const res = await presenceApi.musicSearch(q, null, "watch");
      const ytItems: YtResult[] = [];
      for (const item of res.tracks) {
        if (typeof item.videoId === "string" && item.videoId.length === 11) {
          ytItems.push({
            id: item.videoId,
            videoId: item.videoId,
            title: item.title || "YouTube Video",
            artist: item.artist || item.channelTitle || "YouTube",
            artworkUrl:
              item.artworkUrl || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
            durationMs: item.durationMs,
            publishedAt: typeof item.publishedAt === "string" ? item.publishedAt : undefined,
          });
        }
      }
      setResults(ytItems);
    } catch {
      setError(t("studio.searchFailed"));
    } finally {
      setSearching(false);
    }
  }

  async function startYoutube(item: {
    videoId: string;
    title: string;
    artist: string;
    artworkUrl?: string;
    durationMs?: number;
  }) {
    setBusyId(item.videoId);
    setError(null);
    try {
      await onStart(
        {
          kind: "youtube",
          videoId: item.videoId,
          title: item.title,
          artist: item.artist,
          artworkUrl:
            item.artworkUrl || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
          durationMs: item.durationMs,
        },
        controlMode,
      );
      onClose();
    } catch {
      setError(t("together.startFailed"));
    } finally {
      setBusyId(null);
    }
  }

  async function startStudioSong(song: SavedSong) {
    const uri = song.neuralUri;
    if (!uri) return;
    setBusyId(song.id);
    setError(null);
    try {
      const audioBase64 = await new File(uri).base64();
      const { track } = await api.uploadMusicTrack({
        title: song.title.trim().slice(0, 160) || "Sophia Studio Track",
        artist: "Sophia Studio",
        mimeType: mimeForAudioUri(uri),
        audioBase64,
      });
      await api.shareMusicTrack(track.id, [conversationId]);
      await onStart(
        {
          kind: "generated",
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          durationMs: track.durationMs ?? undefined,
        },
        controlMode,
      );
      onClose();
    } catch {
      setError(t("together.startFailed"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={[styles.scrim, { backgroundColor: colors.scrim }]} onPress={onClose} />
      <Animated.View
        style={[styles.sheetWrap, { paddingBottom: keyboardLift }]}
        pointerEvents="box-none"
      >
        <BlurView
          intensity={isDark ? 48 : 60}
          tint={isDark ? "dark" : "light"}
          style={[
            styles.sheet,
            {
              borderColor: colors.line,
              backgroundColor: isDark ? "rgba(18,18,28,0.92)" : "rgba(255,255,255,0.94)",
            },
          keyboardUp
            ? [styles.sheetKeyboard, { marginTop: Math.max(insets.top, 12), paddingBottom: 12 }]
            : null,
          ]}
        >
          <View style={[styles.handle, { backgroundColor: colors.line }]} />
          {/* While typing, drop the title and control-mode rows so results stay visible above the keyboard. */}
          {keyboardUp ? null : (
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.ink }]}>{t("together.pickerTitle")}</Text>
              <Text style={[styles.subtitle, { color: colors.muted }]}>
                {t("together.pickerSubtitle")}
              </Text>
            </View>
            <Pressable accessibilityLabel={t("a11yLaunch.close")} onPress={onClose} style={styles.closeBtn} accessibilityRole="button">
              <Ionicons name="close" size={20} color={colors.muted} />
            </Pressable>
          </View>
          )}

          {/* Control mode toggle */}
          {keyboardUp ? null : (
          <View style={styles.modeRow}>
            <Text style={[styles.modeLabel, { color: colors.muted }]}>
              {t("together.controlMode")}
            </Text>
            <View style={[styles.segment, { backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.06)" }]}>
              {(["host-only", "everyone"] as const).map((mode) => {
                const active = controlMode === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={() => setControlMode(mode)}
                    style={[
                      styles.segmentBtn,
                      active ? { backgroundColor: colors.purple } : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: active ? "#FFFFFF" : colors.ink },
                      ]}
                    >
                      {mode === "host-only" ? t("together.hostOnly") : t("together.everyone")}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          )}

          {/* Source tabs */}
          <View style={[styles.tabs, { borderBottomColor: colors.line }]}>
            {(["youtube", "studio"] as const).map((k) => {
              const active = tab === k;
              return (
                <Pressable
                  key={k}
                  onPress={() => setTab(k)}
                  style={[
                    styles.tabBtn,
                    active ? { borderBottomColor: colors.purple, borderBottomWidth: 2 } : null,
                  ]}
                >
                  <Ionicons
                    name={k === "youtube" ? "logo-youtube" : "sparkles"}
                    size={15}
                    color={active ? colors.purple : colors.muted}
                  />
                  <Text style={[styles.tabText, { color: active ? colors.ink : colors.muted }]}>
                    {k === "youtube" ? t("together.tabYoutube") : t("together.tabStudio")}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          {tab === "youtube" ? (
            <View style={styles.body}>
              <View style={[styles.searchBox, { borderColor: colors.line, backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.04)" }]}>
                <Ionicons name="search" size={16} color={colors.muted} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  onSubmitEditing={() => void runSearch()}
                  placeholder={t("together.searchPlaceholder")}
                  placeholderTextColor={colors.muted}
                  returnKeyType="search"
                  style={[styles.searchInput, { color: colors.ink }]}
                />
                {searching ? (
                  <ActivityIndicator size="small" color={colors.purple} />
                ) : (
                  <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.search")} onPress={() => void runSearch()} style={[styles.goBtn, { backgroundColor: colors.purple }]}>
                    <Ionicons name="arrow-forward" size={15} color="#FFFFFF" />
                  </Pressable>
                )}
              </View>

              {pastedVideoId ? (
                <Pressable
                  onPress={() =>
                    void startYoutube({
                      videoId: pastedVideoId,
                      title: "YouTube Video",
                      artist: "YouTube",
                    })
                  }
                  disabled={Boolean(busyId)}
                  style={[styles.pasteRow, { borderColor: colors.purple, backgroundColor: "rgba(139,92,246,0.12)" }]}
                >
                  <Ionicons name="logo-youtube" size={20} color="#FF0033" />
                  <Text style={[styles.pasteText, { color: colors.ink }]}>
                    {t("together.pasteLinkAction")} ({pastedVideoId})
                  </Text>
                  {busyId === pastedVideoId ? <ActivityIndicator size="small" color={colors.purple} /> : null}
                </Pressable>
              ) : null}

              <FlatList
                data={results}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                style={styles.list}
                ListEmptyComponent={
                  <Text style={[styles.empty, { color: colors.muted }]}>
                    {t("together.searchEmpty")}
                  </Text>
                }
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => void startYoutube(item)}
                    disabled={Boolean(busyId)}
                    style={[styles.row, { borderBottomColor: colors.line }]}
                  >
                    <Image source={{ uri: item.artworkUrl }} style={styles.thumb} contentFit="cover" />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={[styles.rowTitle, { color: colors.ink }]}>
                        {item.title}
                      </Text>
                      <Text numberOfLines={1} style={[styles.rowSub, { color: colors.muted }]}>
                        {[item.artist, formatPublishedAge(item.publishedAt, Date.now(), uiLang)]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </View>
                    {busyId === item.videoId ? (
                      <ActivityIndicator size="small" color={colors.purple} />
                    ) : (
                      <Ionicons name="play-circle" size={24} color={colors.purple} />
                    )}
                  </Pressable>
                )}
              />
            </View>
          ) : (
            <View style={styles.body}>
            <View style={[styles.searchBox, { borderColor: colors.line, backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.04)" }]}>
              <Ionicons name="search" size={16} color={colors.muted} />
              <TextInput
                value={studioQuery}
                onChangeText={setStudioQuery}
                placeholder={t("together.studioSearchPlaceholder")}
                placeholderTextColor={colors.muted}
                returnKeyType="search"
                autoCorrect={false}
                style={[styles.searchInput, { color: colors.ink }]}
              />
              {studioQuery ? (
                <Pressable onPress={() => setStudioQuery("")} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("together.close")}>
                  <Ionicons name="close-circle" size={18} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>
            <FlatList
              data={visibleStudioSongs}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              keyExtractor={(item) => item.id}
              style={styles.list}
              ListEmptyComponent={
                <Text style={[styles.empty, { color: colors.muted }]}>
                  {studioSongs.length > 0 && studioQuery.trim()
                    ? t("together.studioSearchNoMatch")
                    : t("together.noStudioTracks")}
                </Text>
              }
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => void startStudioSong(item)}
                  disabled={Boolean(busyId)}
                  style={[styles.row, { borderBottomColor: colors.line }]}
                >
                  <View style={[styles.thumb, styles.studioThumb, { backgroundColor: colors.purple }]}>
                    <Ionicons name="musical-notes" size={18} color="#FFFFFF" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={[styles.rowTitle, { color: colors.ink }]}>
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} style={[styles.rowSub, { color: colors.muted }]}>
                      {"Sophia Studio"}
                    </Text>
                  </View>
                  {busyId === item.id ? (
                    <ActivityIndicator size="small" color={colors.purple} />
                  ) : (
                    <Ionicons name="play-circle" size={24} color={colors.purple} />
                  )}
                </Pressable>
              )}
            />
            </View>
          )}
        </BlurView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 26,
    maxHeight: "82%",
  },
  handle: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 12 },
  headerRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 12 },
  title: { fontSize: 17, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 2 },
  closeBtn: { padding: 4 },
  modeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 12,
  },
  modeLabel: { fontSize: 12, fontWeight: "600" },
  segment: { flexDirection: "row", borderRadius: 999, padding: 3, gap: 2 },
  segmentBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  segmentText: { fontSize: 11, fontWeight: "700" },
  tabs: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 10 },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
  },
  tabText: { fontSize: 13, fontWeight: "700" },
  errorText: { color: "#EF4444", fontSize: 12, marginBottom: 8 },
  body: { flexShrink: 1 },
  sheetKeyboard: { maxHeight: "100%", flexShrink: 1 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 4 },
  goBtn: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  pasteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  pasteText: { flex: 1, fontSize: 13, fontWeight: "600" },
  list: { maxHeight: 310, flexShrink: 1 },
  empty: { textAlign: "center", paddingVertical: 28, fontSize: 13 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  thumb: { width: 46, height: 46, borderRadius: 10 },
  studioThumb: { alignItems: "center", justifyContent: "center" },
  rowTitle: { fontSize: 14, fontWeight: "600" },
  rowSub: { fontSize: 12, marginTop: 1 },
});
