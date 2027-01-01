/**
 * My files: every presentation, document, image, video and song Sophia generated for this person,
 * kept in the cloud. Filter chips, debounced search, a thumbnail grid with infinite scroll and
 * pull to refresh, and open / share / download / bookmark / delete on each file.
 */
import { checkGallerySavePermission } from "./gallery-permissions";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { Image } from "expo-image";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { API_URL, ApiError, authHeaders } from "./api";
import { connectivity } from "./connectivity";
import { loadMyFilesCache, saveMyFilesCache } from "./offline-cache";
import { withExternalActivity } from "./app-lock";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { appLocale, isRTL, t } from "./i18n";
import { withAlpha } from "./color";
import { SophiaDocViewer } from "./sophia-doc-viewer";
import { sophiaDocsApi, type SophiaDocSummary } from "./sophia-docs-api";
import {
  cacheLibraryFile,
  formatLibraryBytes,
  libraryApi,
  mergeLibraryPages,
  LIBRARY_FILTERS,
  type LibraryDetail,
  type LibraryFile,
  type LibraryItem,
  type LibraryType,
} from "./sophia-library-api";
import {
  SEARCH_DEBOUNCE_MS,
  applyBookmark,
  formatLibraryDate,
  isFiltered,
  libraryListInput,
  openTargetFor,
  removeLibraryItem,
  revertBookmark,
  typeBadge,
} from "./sophia-library-model";
import { showSavedFeedback } from "./saved-feedback";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

const FILTER_KEYS: Record<LibraryType, Parameters<typeof t>[0]> = {
  all: "myFiles.all",
  decks: "myFiles.decks",
  docs: "myFiles.docs",
  pdfs: "myFiles.pdfs",
  images: "myFiles.images",
  videos: "myFiles.videos",
  music: "myFiles.music",
};

const TYPE_ICONS: Record<LibraryItem["type"], keyof typeof Ionicons.glyphMap> = {
  decks: "easel-outline",
  docs: "document-text-outline",
  images: "image-outline",
  videos: "film-outline",
  music: "musical-notes-outline",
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

function absoluteUrl(path: string) {
  return /^https?:\/\//i.test(path) ? path : API_URL + path;
}

function Skeleton({ index }: { index: number }) {
  const colors = useColors();
  const pulse = useSharedValue(0.45);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Animated.View style={[styles.cell, style, { opacity: 1 - index * 0.05 }]}>
      <View style={[styles.card, { overflow: "hidden" }]}>
        <Glass radius={20} />
        <View style={[styles.thumb, { backgroundColor: withAlpha(colors.purple, 0.08) }]} />
        <View style={styles.cardBody}>
          <View style={[styles.skelLine, { backgroundColor: withAlpha(colors.ink, 0.08), width: "80%" }]} />
          <View style={[styles.skelLine, { backgroundColor: withAlpha(colors.ink, 0.06), width: "50%" }]} />
        </View>
      </View>
    </Animated.View>
  );
}

function LibraryVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (next) => { next.loop = false; next.play(); });
  return <VideoView player={player} style={styles.viewerMedia} nativeControls contentFit="contain" />;
}

function MusicPlayer({ uri, title }: { uri: string; title: string }) {
  const colors = useColors();
  const playerRef = useRef<AudioPlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    void setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
    try {
      const player = createAudioPlayer({ uri }, { updateInterval: 250 });
      playerRef.current = player;
      player.play();
      if (alive) setPlaying(true);
      timer = setInterval(() => {
        if (!alive) return;
        setPosition(player.currentTime || 0);
        setDuration(player.duration || 0);
        setPlaying(player.playing);
      }, 300);
    } catch {
      // The controls stay idle; the person can still share or download the song.
    }
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      try { playerRef.current?.pause(); playerRef.current?.remove(); } catch { /* already released */ }
      playerRef.current = null;
    };
  }, [uri]);
  const toggle = () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.playing) player.pause();
    else {
      if (duration > 0 && position >= duration - 0.3) player.seekTo(0);
      player.play();
    }
    setPlaying(!player.playing);
  };
  const clock = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };
  const ratio = duration > 0 ? Math.min(1, position / duration) : 0;
  return (
    <View style={styles.musicBox}>
      <View style={[styles.musicArt, { backgroundColor: withAlpha(colors.purple, 0.14) }]}>
        <Ionicons name="musical-notes" size={54} color={colors.purple} />
      </View>
      <Text numberOfLines={2} style={[styles.musicTitle, { color: colors.ink }]}>{title}</Text>
      <View style={[styles.progressTrack, { backgroundColor: withAlpha(colors.ink, 0.1) }]}>
        <View style={[styles.progressFill, { backgroundColor: colors.purple, width: (ratio * 100) + "%" }]} />
      </View>
      <View style={styles.musicTimes}>
        <Text style={[styles.meta, { color: colors.muted }]}>{clock(position)}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{clock(duration)}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? t("myFiles.pause") : t("myFiles.play")}
        onPress={toggle}
        style={[styles.playButton, { backgroundColor: colors.purple }]}
      >
        <Ionicons name={playing ? "pause" : "play"} size={26} color={colors.mineInk} />
      </Pressable>
    </View>
  );
}

type Viewer =
  | { kind: "image"; uri: string; title: string }
  | { kind: "video"; uri: string; title: string }
  | { kind: "music"; uri: string; title: string };

export function MyFilesScreen({ cookie, focusId, onFocusHandled }: {
  cookie: string;
  /** A doc id, media id or artifact id to open as soon as the screen shows. */
  focusId?: string | null;
  onFocusHandled?: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const rtl = isRTL();
  const locale = appLocale() === "ar" ? "ar" : "en";
  const rowDir = rtl ? styles.rowReverse : null;

  const [type, setType] = useState<LibraryType>("all");
  const [bookmarked, setBookmarked] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<LibraryType, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [actionsFor, setActionsFor] = useState<LibraryItem | null>(null);
  const [formatFor, setFormatFor] = useState<{ item: LibraryItem; mode: "share" | "download" } | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [docSummary, setDocSummary] = useState<SophiaDocSummary | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const seq = useRef(0);
  const itemsRef = useRef<LibraryItem[]>([]);
  itemsRef.current = items;

  // Debounced search.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const state = useMemo(() => ({ type, bookmarked, q: query }), [type, bookmarked, query]);

  const load = useCallback(async (mode: "reset" | "more" | "refresh", nextCursor?: string | null) => {
    const id = ++seq.current;
    if (mode === "more") setLoadingMore(true);
    else if (mode === "refresh") setRefreshing(true);
    else setLoading(true);
    try {
      const result = await libraryApi.list(cookie, libraryListInput(state, mode === "more" ? nextCursor : null));
      if (id !== seq.current) return;
      const nextItems = mode === "more" ? mergeLibraryPages(itemsRef.current, result.items) : result.items;
      setItems(nextItems);
      setCursor(result.nextCursor);
      setCounts(result.counts ?? null);
      setError("");
      if (mode !== "more" && state.type === "all" && !state.bookmarked && !state.q) {
        void saveMyFilesCache(nextItems);
      }
    } catch (err) {
      if (id !== seq.current) return;
      const isNet = !connectivity.isOnline() || (err instanceof ApiError && err.status === 0);
      if (isNet && mode !== "more") {
        const cached = await loadMyFilesCache();
        if (id !== seq.current) return;
        if (cached && cached.length > 0) {
          const filtered = cached.filter((item) => {
            if (state.type !== "all" && item.type !== state.type) return false;
            if (state.bookmarked && !item.bookmarked) return false;
            if (state.q && !item.title.toLowerCase().includes(state.q.toLowerCase())) return false;
            return true;
          });
          setItems(filtered);
          setCursor(null);
          setError("");
          return;
        }
      }
      setError(t("myFiles.loadFailed"));
    } finally {
      if (id === seq.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [cookie, state]);

  useEffect(() => { void load("reset"); }, [load]);
  useEffect(() => connectivity.onReconnect(() => { void load("refresh"); }), [load]);

  const openItem = useCallback(async (item: LibraryItem) => {
    setActionsFor(null);
    setOpening(item.id);
    try {
      const target = openTargetFor(item);
      if (target === "doc") {
        if (!item.docId) throw new Error("no doc");
        const { doc } = await sophiaDocsApi.get(cookie, item.docId);
        setDocSummary(doc);
        return;
      }
      const uri = await cacheLibraryFile(cookie, item.fileUrl, item.id + "-" + item.filename, item.mimeType);
      setViewer({ kind: target, uri, title: item.title });
    } catch {
      showSavedFeedback(t("myFiles.openFailed"));
    } finally {
      setOpening(null);
    }
  }, [cookie]);

  // Open a file requested from a chat result card.
  useEffect(() => {
    if (!focusId) return;
    let alive = true;
    libraryApi.get(cookie, focusId)
      .then(({ item }) => { if (alive) void openItem(item); })
      .catch(() => { if (alive) showSavedFeedback(t("myFiles.openFailed")); })
      .finally(() => { if (alive) onFocusHandled?.(); });
    return () => { alive = false; };
  }, [focusId, cookie, openItem, onFocusHandled]);

  // Android back closes whatever is on top before leaving the screen.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (formatFor) { setFormatFor(null); return true; }
      if (actionsFor) { setActionsFor(null); return true; }
      if (viewer) { setViewer(null); return true; }
      return false;
    });
    return () => sub.remove();
  }, [formatFor, actionsFor, viewer]);

  async function toggleBookmark(item: LibraryItem) {
    const before = itemsRef.current;
    const index = before.findIndex((row) => row.id === item.id);
    const wanted = !item.bookmarked;
    setItems(applyBookmark(before, item.id, wanted, bookmarked));
    setActionsFor((current) => (current && current.id === item.id ? { ...current, bookmarked: wanted } : current));
    try {
      const result = await libraryApi.bookmark(cookie, item.id, wanted);
      setItems((current) => applyBookmark(current, item.id, result.bookmarked, bookmarked));
    } catch {
      setItems((current) => revertBookmark(current, before[index], index));
      setActionsFor((current) => (current && current.id === item.id ? { ...current, bookmarked: item.bookmarked } : current));
      showSavedFeedback(t("myFiles.bookmarkFailed"));
    }
  }

  function confirmDelete(item: LibraryItem) {
    setActionsFor(null);
    Alert.alert(t("myFiles.deleteTitle"), t("myFiles.deleteBody", { title: item.title }), [
      { text: t("myFiles.cancel"), style: "cancel" },
      {
        text: t("myFiles.delete"),
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await libraryApi.remove(cookie, item.id);
              setItems((current) => removeLibraryItem(current, item.id));
              showSavedFeedback(t("myFiles.deleted"));
            } catch {
              showSavedFeedback(t("myFiles.deleteFailed"));
            }
          })();
        },
      },
    ]);
  }

  async function withFile(item: LibraryItem, mode: "share" | "download", file?: LibraryFile) {
    setActionsFor(null);
    setFormatFor(null);
    setBusyAction(item.id);
    try {
      let chosen = file;
      if (!chosen) {
        const detail: LibraryDetail = (await libraryApi.get(cookie, item.id)).item;
        if (detail.files.length > 1) {
          setFormatFor({ item, mode });
          formatFiles.current = detail.files;
          return;
        }
        chosen = detail.files[0];
      }
      const url = chosen?.url ?? item.fileUrl;
      const filename = chosen?.filename ?? item.filename;
      const mime = chosen?.mimeType ?? item.mimeType;
      const target = openTargetFor(item);
      if (mode === "download" && (target === "image" || target === "video")) {
        const local = await cacheLibraryFile(cookie, url, item.id + "-" + filename, mime);
        const permission = await checkGallerySavePermission(() => withExternalActivity(() => requestPermissionsAsync(true)));
        if (!permission.granted) throw new Error("permission");
        await Asset.create(local);
        showSavedFeedback(t("myFiles.savedToGallery"));
        return;
      }
      await libraryApi.downloadAndShare(cookie, url, filename, mime, item.title);
    } catch {
      showSavedFeedback(mode === "download" ? t("myFiles.saveFailed") : t("myFiles.shareFailed"));
    } finally {
      setBusyAction(null);
    }
  }
  const formatFiles = useRef<LibraryFile[]>([]);

  const filtered = isFiltered(state);
  const emptyTitle = bookmarked && !query && type === "all"
    ? t("myFiles.emptyBookmarkedTitle")
    : filtered ? t("myFiles.emptyFilteredTitle") : t("myFiles.emptyTitle");
  const emptyBody = bookmarked && !query && type === "all"
    ? t("myFiles.emptyBookmarkedBody")
    : filtered ? t("myFiles.emptyFilteredBody") : t("myFiles.emptyBody");

  const header = (
    <View style={styles.headerBlock}>
      <Text style={[styles.subtitle, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>{t("myFiles.subtitle")}</Text>
      <View style={[styles.searchBox, rowDir]}>
        <Glass radius={16} />
        <Ionicons name="search-outline" size={17} color={colors.muted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t("myFiles.search")}
          placeholderTextColor={colors.faint}
          accessibilityLabel={t("myFiles.search")}
          returnKeyType="search"
          autoCorrect={false}
          style={[styles.searchInput, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}
        />
        {search ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("myFiles.clearSearch")} hitSlop={8} onPress={() => setSearch("")}>
            <Ionicons name="close-circle" size={17} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chips, rtl && styles.rowReverse]} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: bookmarked }}
          accessibilityLabel={t("myFiles.bookmarked")}
          onPress={() => setBookmarked((v) => !v)}
          style={[styles.chip, rowDir, { borderColor: bookmarked ? colors.purple : colors.line, backgroundColor: bookmarked ? withAlpha(colors.purple, 0.14) : "transparent" }]}
        >
          <Ionicons name={bookmarked ? "star" : "star-outline"} size={13} color={bookmarked ? colors.purple : colors.muted} />
          <Text style={[styles.chipText, { color: bookmarked ? colors.purple : colors.ink }]}>{t("myFiles.bookmarked")}</Text>
        </Pressable>
        <View style={[styles.chipDivider, { backgroundColor: colors.line }]} />
        {LIBRARY_FILTERS.map((filter) => {
          const on = type === filter;
          const count = counts?.[filter];
          return (
            <Pressable
              key={filter}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={t(FILTER_KEYS[filter])}
              onPress={() => setType(filter)}
              style={[styles.chip, rowDir, { borderColor: on ? colors.purple : colors.line, backgroundColor: on ? colors.purple : "transparent" }]}
            >
              <Text style={[styles.chipText, { color: on ? colors.mineInk : colors.ink }]}>{t(FILTER_KEYS[filter])}</Text>
              {typeof count === "number" && count > 0 ? (
                <Text style={[styles.chipCount, { color: on ? colors.mineInk : colors.muted }]}>{count}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  const renderItem = ({ item, index }: { item: LibraryItem; index: number }) => {
    const target = openTargetFor(item);
    const showThumb = Boolean(item.thumbnailUrl) && (target === "image" || target === "doc");
    const badge = typeBadge(item, type === "pdfs");
    const size = formatLibraryBytes(item.bytes);
    const date = formatLibraryDate(item.createdAt, locale);
    return (
      <Animated.View entering={FadeIn.duration(220).easing(EASE).delay(Math.min(index, 8) * 25)} style={styles.cell}>
        <View style={[styles.card, { overflow: "hidden" }]}>
          <Glass radius={20} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.title + ", " + t("myFiles.openItem")}
            onPress={() => void openItem(item)}
            onLongPress={() => setActionsFor(item)}
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <View style={[styles.thumb, { backgroundColor: withAlpha(colors.purple, 0.07) }]}>
              {showThumb ? (
                <Image
                  source={{ uri: absoluteUrl(item.thumbnailUrl!), headers: authHeaders(cookie) }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={200}
                />
              ) : (
                <Ionicons name={TYPE_ICONS[item.type]} size={34} color={colors.purple} />
              )}
              {target === "video" ? (
                <View style={styles.playOverlay}><Ionicons name="play" size={18} color="#FFFFFF" /></View>
              ) : null}
              {badge ? (
                <View style={[styles.badge, rtl ? styles.badgeRtl : styles.badgeLtr, { backgroundColor: withAlpha(colors.ink, 0.62) }]}>
                  <Text style={styles.badgeText}>{badge}</Text>
                </View>
              ) : null}
              {opening === item.id || busyAction === item.id ? (
                <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: withAlpha(colors.bg, 0.55) }]}>
                  <ActivityIndicator color={colors.purple} />
                </View>
              ) : null}
            </View>
          </Pressable>
          <View style={styles.cardBody}>
            <Text numberOfLines={2} style={[styles.title, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>{item.title}</Text>
            <Text numberOfLines={1} style={[styles.meta, { color: colors.muted, textAlign: rtl ? "right" : "left" }]}>
              {[date, size].filter(Boolean).join(" · ")}
            </Text>
            <View style={[styles.cardActions, rowDir]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: item.bookmarked }}
                accessibilityLabel={item.bookmarked ? t("myFiles.removeBookmark") : t("myFiles.bookmark")}
                hitSlop={6}
                onPress={() => void toggleBookmark(item)}
                style={styles.iconBtn}
              >
                <Ionicons name={item.bookmarked ? "star" : "star-outline"} size={18} color={item.bookmarked ? colors.purple : colors.muted} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("myFiles.more")}
                hitSlop={6}
                onPress={() => setActionsFor(item)}
                style={styles.iconBtn}
              >
                <Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} />
              </Pressable>
            </View>
          </View>
        </View>
      </Animated.View>
    );
  };

  const showSkeleton = loading && items.length === 0;
  const showError = Boolean(error) && items.length === 0 && !loading;

  return (
    <View style={styles.root}>
      {showSkeleton ? (
        <View style={{ paddingBottom: insets.bottom + 24 }}>
          {header}
          <View style={styles.skeletonGrid} accessibilityLabel={t("myFiles.loading")}>
            {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} index={i} />)}
          </View>
        </View>
      ) : (
        <FlatList
          data={showError ? [] : items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          numColumns={2}
          columnWrapperStyle={rtl ? styles.rowReverse : undefined}
          ListHeaderComponent={header}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (cursor && !loadingMore && !loading && !refreshing) void load("more", cursor);
          }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load("refresh")} tintColor={colors.purple} colors={[colors.purple]} />}
          ListFooterComponent={loadingMore ? (
            <View style={styles.footer} accessibilityLabel={t("myFiles.loadingMore")}><ActivityIndicator color={colors.purple} /></View>
          ) : error && items.length > 0 ? (
            <Text style={[styles.errorText, { color: colors.red }]}>{error}</Text>
          ) : undefined}
          ListEmptyComponent={showError ? (
            <View style={[styles.empty, { overflow: "hidden" }]}>
              <Glass />
              <Ionicons name="cloud-offline-outline" size={30} color={colors.muted} />
              <Text style={[styles.emptyText, { color: colors.muted }]}>{error}</Text>
              <Pressable accessibilityRole="button" onPress={() => void load("reset")} style={[styles.retry, { borderColor: colors.line }]}>
                <Text style={[styles.retryText, { color: colors.purple }]}>{t("myFiles.retry")}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.empty, { overflow: "hidden" }]}>
              <Glass />
              <Ionicons name={filtered ? "search-outline" : "folder-open-outline"} size={30} color={colors.purple} />
              <Text style={[styles.emptyTitle, { color: colors.ink }]}>{emptyTitle}</Text>
              <Text style={[styles.emptyText, { color: colors.muted }]}>{emptyBody}</Text>
            </View>
          )}
        />
      )}

      {/* Actions sheet */}
      <Modal visible={Boolean(actionsFor)} transparent animationType="fade" onRequestClose={() => setActionsFor(null)}>
        <Pressable style={[styles.sheetBackdrop, { backgroundColor: colors.scrim }]} onPress={() => setActionsFor(null)} accessibilityLabel={t("myFiles.close")}>
          <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]} onPress={() => undefined}>
            <Glass radius={26} />
            {actionsFor ? (
              <>
                <Text numberOfLines={2} style={[styles.sheetTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>{actionsFor.title}</Text>
                {([
                  { key: "open", icon: "open-outline", label: t("myFiles.openItem"), run: () => void openItem(actionsFor) },
                  { key: "star", icon: actionsFor.bookmarked ? "star" : "star-outline", label: actionsFor.bookmarked ? t("myFiles.removeBookmark") : t("myFiles.bookmark"), run: () => { setActionsFor(null); void toggleBookmark(actionsFor); } },
                  { key: "share", icon: "share-outline", label: t("myFiles.share"), run: () => void withFile(actionsFor, "share") },
                  { key: "download", icon: "download-outline", label: t("myFiles.download"), run: () => void withFile(actionsFor, "download") },
                  { key: "delete", icon: "trash-outline", label: t("myFiles.delete"), run: () => confirmDelete(actionsFor), danger: true },
                ] as Array<{ key: string; icon: keyof typeof Ionicons.glyphMap; label: string; run: () => void; danger?: boolean }>).map((action) => (
                  <Pressable
                    key={action.key}
                    accessibilityRole="button"
                    accessibilityLabel={action.label}
                    onPress={action.run}
                    style={({ pressed }) => [styles.sheetRow, rowDir, pressed && styles.pressed]}
                  >
                    <Ionicons name={action.icon} size={19} color={action.danger ? colors.red : colors.purple} />
                    <Text style={[styles.sheetRowText, { color: action.danger ? colors.red : colors.ink }]}>{action.label}</Text>
                  </Pressable>
                ))}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Format picker for decks and docs */}
      <Modal visible={Boolean(formatFor)} transparent animationType="fade" onRequestClose={() => setFormatFor(null)}>
        <Pressable style={[styles.sheetBackdrop, { backgroundColor: colors.scrim }]} onPress={() => setFormatFor(null)} accessibilityLabel={t("myFiles.close")}>
          <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]} onPress={() => undefined}>
            <Glass radius={26} />
            <Text style={[styles.sheetTitle, { color: colors.ink, textAlign: rtl ? "right" : "left" }]}>{t("myFiles.chooseFormat")}</Text>
            {formatFor ? formatFiles.current.map((file) => (
              <Pressable
                key={file.format + file.url}
                accessibilityRole="button"
                accessibilityLabel={file.format.toUpperCase()}
                onPress={() => void withFile(formatFor.item, formatFor.mode, file)}
                style={({ pressed }) => [styles.sheetRow, rowDir, pressed && styles.pressed]}
              >
                <Ionicons name="document-outline" size={19} color={colors.purple} />
                <Text style={[styles.sheetRowText, { color: colors.ink }]}>{file.format.toUpperCase()}</Text>
                <Text style={[styles.meta, { color: colors.muted }]}>{formatLibraryBytes(file.bytes)}</Text>
              </Pressable>
            )) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Image / video / music viewer */}
      <Modal visible={Boolean(viewer)} animationType="fade" onRequestClose={() => setViewer(null)} statusBarTranslucent>
        <View style={[styles.viewer, { backgroundColor: viewer?.kind === "music" ? colors.bg : "#000000", paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
          <View style={[styles.viewerBar, rowDir]}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("myFiles.close")} onPress={() => setViewer(null)} style={styles.iconBtn} hitSlop={8}>
              <Ionicons name="close" size={24} color={viewer?.kind === "music" ? colors.ink : "#FFFFFF"} />
            </Pressable>
            <Text numberOfLines={1} style={[styles.viewerTitle, { color: viewer?.kind === "music" ? colors.ink : "#FFFFFF" }]}>{viewer?.title}</Text>
            <View style={styles.iconBtn} />
          </View>
          <View style={[styles.viewerBody, styles.center]}>
            {viewer?.kind === "image" ? <Image source={{ uri: viewer.uri }} style={styles.viewerMedia} contentFit="contain" transition={200} accessibilityLabel={viewer.title} /> : null}
            {viewer?.kind === "video" ? <LibraryVideo uri={viewer.uri} /> : null}
            {viewer?.kind === "music" ? <MusicPlayer uri={viewer.uri} title={viewer.title} /> : null}
          </View>
        </View>
      </Modal>

      <SophiaDocViewer visible={Boolean(docSummary)} summary={docSummary} cookie={cookie} onClose={() => setDocSummary(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerBlock: { paddingHorizontal: 16, paddingTop: 8, gap: 10 },
  subtitle: { fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 16, overflow: "hidden" },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 8 },
  chips: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2, paddingHorizontal: 2 },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34, paddingHorizontal: 13, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  chipText: { fontSize: 13, fontWeight: "700" },
  chipCount: { fontSize: 11, fontWeight: "600", opacity: 0.85 },
  chipDivider: { width: StyleSheet.hairlineWidth, height: 22, marginHorizontal: 2 },
  rowReverse: { flexDirection: "row-reverse" },
  listContent: { paddingBottom: 32 },
  cell: { flex: 1, maxWidth: "50%", padding: 6 },
  card: { borderRadius: 20, flex: 1 },
  thumb: { width: "100%", aspectRatio: 4 / 3, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  playOverlay: { position: "absolute", width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", bottom: 8, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8 },
  badgeLtr: { left: 8 },
  badgeRtl: { right: 8 },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800", letterSpacing: 0.4 },
  cardBody: { padding: 10, gap: 4 },
  title: { fontSize: 13.5, lineHeight: 18, fontWeight: "700" },
  meta: { fontSize: 11 },
  cardActions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 2 },
  iconBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17 },
  pressed: { opacity: 0.72 },
  center: { alignItems: "center", justifyContent: "center" },
  skeletonGrid: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 10, paddingTop: 8 },
  skelLine: { height: 10, borderRadius: 5 },
  footer: { paddingVertical: 18 },
  errorText: { fontSize: 12, textAlign: "center", paddingVertical: 12 },
  empty: { margin: 16, marginTop: 24, borderRadius: 22, alignItems: "center", padding: 28, gap: 10 },
  emptyTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  emptyText: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  retry: { marginTop: 6, minHeight: 40, paddingHorizontal: 18, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 13, fontWeight: "700" },
  sheetBackdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, overflow: "hidden", paddingHorizontal: 18, paddingTop: 16, gap: 2 },
  sheetTitle: { fontSize: 15, fontWeight: "700", marginBottom: 8 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50 },
  sheetRowText: { flex: 1, fontSize: 15, fontWeight: "600" },
  viewer: { flex: 1 },
  viewerBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  viewerTitle: { flex: 1, textAlign: "center", fontSize: 15, fontWeight: "700" },
  viewerBody: { flex: 1 },
  viewerMedia: { width: "100%", height: "100%" },
  musicBox: { width: "86%", alignItems: "center", gap: 14 },
  musicArt: { width: 160, height: 160, borderRadius: 36, alignItems: "center", justifyContent: "center" },
  musicTitle: { fontSize: 18, fontWeight: "700", textAlign: "center" },
  progressTrack: { width: "100%", height: 4, borderRadius: 2, overflow: "hidden" },
  progressFill: { height: 4, borderRadius: 2 },
  musicTimes: { width: "100%", flexDirection: "row", justifyContent: "space-between" },
  playButton: { width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center" },
});
