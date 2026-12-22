import React, { useMemo, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { t } from "./i18n";
import { presenceApi } from "./presence-api";
import { copyrightBadge } from "./reference-music";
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
};

export function StudioSearchFlow({
  visible,
  onClose,
  onInspired,
  onPlayYoutube,
  onPlayPreview,
}: {
  visible: boolean;
  onClose: () => void;
  onInspired: (track: SearchTrack) => void;
  onPlayYoutube: (track: SearchTrack, queue: SearchTrack[], index: number) => void;
  onPlayPreview: (track: SearchTrack) => void;
}) {
  const colors = useColors();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [tracks, setTracks] = useState<SearchTrack[]>([]);
  const [index, setIndex] = useState(0);
  const [source, setSource] = useState<"youtube" | "itunes" | null>(null);
  const current = tracks[index] ?? null;
  const queue = useMemo(() => tracks, [tracks]);

  async function search() {
    const q = query.trim();
    if (!q) return;
    setBusy(true);
    try {
      const result = await presenceApi.musicSearch(q);
      const next = (result.tracks ?? []).map((track, i) => {
        if ("videoId" in track && track.videoId) {
          return { id: track.videoId, title: track.title, artist: track.artist, artworkUrl: track.artworkUrl, videoId: track.videoId };
        }
        const itunes = track as { trackId?: number; title: string; artist: string; artworkUrl: string; previewUrl?: string; album?: string; year?: string; copyright?: string };
        return { id: String(itunes.trackId ?? i), title: itunes.title, artist: itunes.artist, artworkUrl: itunes.artworkUrl, previewUrl: itunes.previewUrl, album: itunes.album, year: itunes.year, copyright: itunes.copyright };
      });
      setTracks(next);
      setIndex(0);
      setSource(result.source);
      setNote(result.fallbackNote ?? (result.source === "youtube" ? t("studio.youtubeNote") : ""));
      if (next[0]?.videoId) onPlayYoutube(next[0], next, 0);
      else if (next[0]) onPlayPreview(next[0]);
    } catch {
      setTracks([]);
      setNote(t("studio.searchFailed"));
    } finally {
      setBusy(false);
    }
  }

  function select(nextIndex: number) {
    const track = tracks[nextIndex];
    if (!track) return;
    setIndex(nextIndex);
    if (track.videoId) onPlayYoutube(track, tracks, nextIndex);
    else onPlayPreview(track);
  }

  return (
    <StudioGlassSheet visible={visible} title={t("studio.searchTitle")} onClose={onClose}>
      <View style={styles.searchRow}>
        <TextInput value={query} onChangeText={setQuery} placeholder={t("ambient.referencePlaceholder")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
        <Pressable onPress={() => void search()} style={[styles.searchBtn, { backgroundColor: colors.purple }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.searchAction")}</Text>}
        </Pressable>
      </View>
      {note ? <Text style={[styles.note, { color: colors.muted }]}>{note}</Text> : source === "youtube" ? <Text style={[styles.note, { color: colors.muted }]}>{t("studio.youtubeNote")}</Text> : null}
      {current ? (
        <View style={styles.now}>
          {current.artworkUrl ? <Image source={{ uri: current.artworkUrl }} style={styles.art} /> : null}
          <Text style={{ color: colors.ink, fontSize: 18, fontWeight: "800" }}>{current.title}</Text>
          <Text style={{ color: colors.muted }}>{current.artist}</Text>
          <Text style={{ color: colors.purple, fontWeight: "800", fontSize: 11 }}>{t("ambient.copyrightBadge")}</Text>
          {current.copyright ? <Text style={{ color: colors.muted, fontSize: 11 }}>{copyrightBadge({ artist: current.artist, album: current.album ?? "", year: current.year ?? "", copyright: current.copyright }).notice}</Text> : null}
          {!current.videoId ? <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.previewOnly")}</Text> : <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.youtubeCardHint")}</Text>}
          <View style={styles.controls}>
            <Pressable onPress={() => select(Math.max(0, index - 1))}><Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.prev")}</Text></Pressable>
            <Pressable onPress={() => {
              if (current.videoId) onPlayYoutube(current, tracks, index);
              else onPlayPreview(current);
            }} style={[styles.play, { backgroundColor: colors.purple }]}>
              <Text style={{ color: "#fff", fontWeight: "800" }}>{t("ambient.referencePlay")}</Text>
            </Pressable>
            <Pressable onPress={() => select(Math.min(tracks.length - 1, index + 1))}><Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.next")}</Text></Pressable>
          </View>
          <Pressable onPress={() => onInspired(current)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.inspiredBy")}</Text></Pressable>
        </View>
      ) : (
        <Text style={[styles.note, { color: colors.muted }]}>{t("studio.searchEmpty")}</Text>
      )}
      <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: colors.muted, fontWeight: "700" }}>{t("studio.queue")}</Text>
        {queue.map((track, i) => (
          <Pressable key={track.id} onPress={() => select(i)} style={[styles.queueRow, { borderColor: i === index ? colors.purple : colors.line }]}>
            <Text style={{ color: colors.ink, fontWeight: "700" }}>{track.title}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{track.artist}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  searchRow: { flexDirection: "row", gap: 8, paddingHorizontal: 16 },
  input: { flex: 1, borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  searchBtn: { minWidth: 84, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  note: { paddingHorizontal: 16, paddingTop: 8, fontSize: 12 },
  now: { padding: 16, gap: 8 },
  art: { width: "100%", height: 120, borderRadius: 16 },
  seek: { height: 8, borderRadius: 8, backgroundColor: "rgba(127,127,127,0.25)", overflow: "hidden" },
  seekFill: { height: 8 },
  controls: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  play: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8 },
  queueRow: { borderWidth: 1, borderRadius: 12, padding: 10 },
});
