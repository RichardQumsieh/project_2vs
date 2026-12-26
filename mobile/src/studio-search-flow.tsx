import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { t } from "./i18n";
import { presenceApi } from "./presence-api";
import { formatTimecode } from "./neural-audio-model";
import { StudioGlassSheet } from "./studio-glass-sheet";
import { useColors } from "./theme";

export type SearchTrack = {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  videoId?: string;
  previewUrl?: string;
  album?: string;
  year?: string;
  copyright?: string;
  durationMs?: number;
};

export function StudioSearchFlow({
  visible,
  initialQuery,
  currentTrackId,
  playing,
  onClose,
  onBack,
  onTogglePlay,
  onInspired,
  onPlay,
  onPlayNext,
  onAddToQueue,
  onShare,
  onShareGlow,
}: {
  visible: boolean;
  initialQuery?: string;
  currentTrackId?: string | null;
  playing?: boolean;
  onClose: () => void;
  onBack?: () => void;
  onTogglePlay?: () => void;
  onInspired: (track: SearchTrack) => void;
  onPlay: (track: SearchTrack, queue: SearchTrack[], index: number) => void;
  onPlayNext: (track: SearchTrack) => void;
  onAddToQueue: (track: SearchTrack) => void;
  onShare?: (track: SearchTrack) => void;
  onShareGlow?: (track: SearchTrack) => void;
}) {
  const colors = useColors();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [note, setNote] = useState("");
  const [tracks, setTracks] = useState<SearchTrack[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [source, setSource] = useState<"youtube" | "itunes" | null>(null);

  const mapTracks = useCallback((rows: Array<Record<string, unknown> & { title: string; artist: string; artworkUrl: string }>, offset: number): SearchTrack[] => {
    return rows.map((track, i) => {
      if ("videoId" in track && track.videoId) {
        return {
          id: String(track.videoId),
          title: track.title,
          artist: track.artist,
          artworkUrl: track.artworkUrl,
          videoId: String(track.videoId),
          durationMs: typeof track.durationMs === "number" ? track.durationMs : undefined,
        };
      }
      const itunes = track as { trackId?: number; title: string; artist: string; artworkUrl: string; previewUrl?: string; album?: string; year?: string; copyright?: string };
      return { id: String(itunes.trackId ?? offset + i), title: itunes.title, artist: itunes.artist, artworkUrl: itunes.artworkUrl, previewUrl: itunes.previewUrl, album: itunes.album, year: itunes.year, copyright: itunes.copyright, durationMs: 30000 };
    });
  }, []);

  async function search(pageToken?: string | null, overrideQuery?: string) {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (pageToken) setLoadingMore(true);
    else setBusy(true);
    try {
      const result = await presenceApi.musicSearch(q, pageToken);
      const next = mapTracks(result.tracks ?? [], pageToken ? tracks.length : 0);
      setTracks((current) => pageToken ? [...current, ...next] : next);
      setNextPageToken(result.nextPageToken ?? null);
      setSource(result.source);
      setNote(result.fallbackNote ?? (result.source === "youtube" ? t("studio.youtubeNote") : t("studio.previewOnly")));
    } catch {
      if (!pageToken) setTracks([]);
      setNote(t("studio.searchFailed"));
    } finally {
      setBusy(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    if (!visible || !initialQuery?.trim()) return;
    setQuery(initialQuery);
    void search(null, initialQuery);
  }, [visible, initialQuery]);

  return (
    <StudioGlassSheet visible={visible} title={t("studio.searchTitle")} onClose={onClose} onBack={onBack}>
      <View style={styles.searchRow}>
        <TextInput value={query} onChangeText={setQuery} placeholder={t("studio.youtubeSearchPlaceholder")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} onSubmitEditing={() => void search()} />
        <Pressable onPress={() => void search()} style={[styles.searchBtn, { backgroundColor: colors.purple }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.searchAction")}</Text>}
        </Pressable>
      </View>
      {note ? <Text style={[styles.note, { color: colors.muted }]}>{note}</Text> : null}
      {tracks.length === 0 && !busy ? <Text style={[styles.note, { color: colors.muted }]}>{t("studio.searchEmpty")}</Text> : null}
      <FlatList
        data={tracks}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => {
          if (nextPageToken && !loadingMore && source === "youtube") void search(nextPageToken);
        }}
        onEndReachedThreshold={0.4}
        ListFooterComponent={loadingMore ? <Text style={{ color: colors.muted }}>{t("studio.loadingMore")}</Text> : undefined}
        renderItem={({ item, index }) => {
          const trackId = item.videoId ? `yt-${item.videoId}` : `itunes-${item.id}`;
          const activePlaying = Boolean(playing && (currentTrackId === trackId || currentTrackId === item.id));
          return (
            <View style={[styles.row, { borderColor: activePlaying ? colors.purple : colors.line }]}>
              {item.artworkUrl ? <Image source={{ uri: item.artworkUrl }} style={styles.thumb} /> : <View style={[styles.thumb, { backgroundColor: colors.line }]} />}
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: colors.ink, fontWeight: "800" }} numberOfLines={2}>{item.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{item.artist}{item.durationMs ? ` · ${formatTimecode(item.durationMs)}` : ""}</Text>
                <Text style={{ color: colors.purple, fontWeight: "800", fontSize: 11 }}>{t("ambient.copyrightBadge")}</Text>
                <View style={styles.actions}>
                  <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onPlay(item, tracks, index))} hitSlop={6}>
                    <Text style={{ color: colors.purple, fontWeight: "800" }}>{activePlaying ? t("studio.pause") : t("studio.playNow")}</Text>
                  </Pressable>
                  <Pressable onPress={() => onPlayNext(item)} hitSlop={6}><Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.playNext")}</Text></Pressable>
                  <Pressable onPress={() => onAddToQueue(item)} hitSlop={6}><Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.addToQueue")}</Text></Pressable>
                  <Pressable onPress={() => onInspired(item)} hitSlop={6}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.generateSimilar")}</Text></Pressable>
                  {onShare ? <Pressable onPress={() => onShare(item)} hitSlop={6}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("musicShare.shareToChat")}</Text></Pressable> : null}
                  {onShareGlow ? <Pressable onPress={() => onShareGlow(item)} hitSlop={6}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("glowMusic.shareToGlow")}</Text></Pressable> : null}
                </View>
              </View>
            </View>
          );
        }}
      />
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  searchRow: { flexDirection: "row", gap: 8, paddingHorizontal: 16 },
  input: { flex: 1, borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  searchBtn: { minWidth: 84, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  note: { paddingHorizontal: 16, paddingTop: 8, fontSize: 12 },
  row: { borderWidth: 1, borderRadius: 14, padding: 10, flexDirection: "row", gap: 10 },
  thumb: { width: 84, height: 56, borderRadius: 10 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 6 },
});
