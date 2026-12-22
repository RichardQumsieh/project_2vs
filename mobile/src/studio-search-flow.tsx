import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { t } from "./i18n";
import { formatTimecode } from "./neural-audio-model";
import { presenceApi } from "./presence-api";
import { copyrightBadge } from "./reference-music";
import { YoutubeEmbedPlayer } from "./youtube-embed-player";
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
}: {
  visible: boolean;
  onClose: () => void;
  onInspired: (track: SearchTrack) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [tracks, setTracks] = useState<SearchTrack[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekTo, setSeekTo] = useState<number | null>(null);
  const [seekWidth, setSeekWidth] = useState(280);
  const [source, setSource] = useState<"youtube" | "itunes" | null>(null);
  const preview = React.useRef<AudioPlayer | null>(null);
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
      setPlaying(next.length > 0);
    } catch {
      setTracks([]);
      setNote(t("studio.searchFailed"));
    } finally {
      setBusy(false);
    }
  }

  function playPreview(track: SearchTrack) {
    try { preview.current?.pause(); preview.current?.remove(); } catch { /* already closed */ }
    if (!track.previewUrl) return;
    const player = createAudioPlayer(track.previewUrl);
    preview.current = player;
    try { player.play(); } catch { /* native player may already be released */ }
    setPlaying(true);
    setDuration(30);
  }

  useEffect(() => {
    if (!visible || current?.videoId || !playing) return;
    const timer = setInterval(() => {
      const player = preview.current;
      if (!player) return;
      if (typeof player.currentTime === "number") setTime(player.currentTime);
      if (typeof player.duration === "number" && player.duration > 0) setDuration(player.duration);
    }, 250);
    return () => clearInterval(timer);
  }, [visible, current?.videoId, playing]);

  function select(nextIndex: number) {
    const track = tracks[nextIndex];
    if (!track) return;
    setIndex(nextIndex);
    setTime(0);
    setSeekTo(null);
    setPlaying(true);
    if (!track.videoId) playPreview(track);
  }

  if (!visible) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.header}>
          <Pressable onPress={() => { try { preview.current?.pause(); preview.current?.remove(); } catch { /* closed */ } onClose(); }}>
            <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.close")}</Text>
          </Pressable>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.searchTitle")}</Text>
          <View />
        </View>
        <View style={styles.searchRow}>
          <TextInput value={query} onChangeText={setQuery} placeholder={t("ambient.referencePlaceholder")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
          <Pressable onPress={() => void search()} style={[styles.searchBtn, { backgroundColor: colors.purple }]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.searchAction")}</Text>}
          </Pressable>
        </View>
        {note ? <Text style={[styles.note, { color: colors.muted }]}>{note}</Text> : source === "youtube" ? <Text style={[styles.note, { color: colors.muted }]}>{t("studio.youtubeNote")}</Text> : null}
        {current ? (
          <View style={styles.now}>
            {current.videoId ? (
              <YoutubeEmbedPlayer
                videoId={current.videoId}
                playing={playing}
                seekTo={seekTo}
                onTick={(nextTime, nextDuration, isPlaying) => {
                  setTime(nextTime);
                  setDuration(nextDuration);
                  setPlaying(isPlaying);
                }}
                onEnded={() => {
                  if (repeat) { setSeekTo(0); setPlaying(true); return; }
                  if (index < tracks.length - 1) select(index + 1);
                  else setPlaying(false);
                }}
              />
            ) : current.artworkUrl ? <Image source={{ uri: current.artworkUrl }} style={styles.art} /> : null}
            <Text style={{ color: colors.ink, fontSize: 18, fontWeight: "800" }}>{current.title}</Text>
            <Text style={{ color: colors.muted }}>{current.artist}</Text>
            <Text style={{ color: colors.purple, fontWeight: "800", fontSize: 11 }}>{t("ambient.copyrightBadge")}</Text>
            {current.copyright ? <Text style={{ color: colors.muted, fontSize: 11 }}>{copyrightBadge({ artist: current.artist, album: current.album ?? "", year: current.year ?? "", copyright: current.copyright }).notice}</Text> : null}
            {!current.videoId ? <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.previewOnly")}</Text> : null}
            <Text style={{ color: colors.muted }}>{formatTimecode(time * 1000)} / {formatTimecode((duration || 30) * 1000)}</Text>
            <Pressable
              onLayout={(event) => setSeekWidth(Math.max(1, event.nativeEvent.layout.width))}
              onPress={(event) => {
                const ratio = Math.max(0, Math.min(1, event.nativeEvent.locationX / seekWidth));
                const next = ratio * (duration || 30);
                setSeekTo(next);
                setTime(next);
                if (!current.videoId) {
                  try { void preview.current?.seekTo(next); } catch { /* preview may not be seekable */ }
                }
              }}
              style={styles.seek}
            >
              <View style={[styles.seekFill, { width: `${Math.round(((duration ? time / duration : 0) * 100))}%`, backgroundColor: colors.purple }]} />
            </Pressable>
            <View style={styles.controls}>
              <Pressable onPress={() => select(Math.max(0, index - 1))}><Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.prev")}</Text></Pressable>
              <Pressable onPress={() => {
                if (current.videoId) setPlaying((value) => !value);
                else if (playing) { try { preview.current?.pause(); } catch { /* closed */ } setPlaying(false); }
                else playPreview(current);
              }} style={[styles.play, { backgroundColor: colors.purple }]}>
                <Text style={{ color: "#fff", fontWeight: "800" }}>{playing ? t("ambient.referencePause") : t("ambient.referencePlay")}</Text>
              </Pressable>
              <Pressable onPress={() => select(Math.min(tracks.length - 1, index + 1))}><Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.next")}</Text></Pressable>
              <Pressable onPress={() => setRepeat((value) => !value)}><Text style={{ color: repeat ? colors.purple : colors.muted, fontWeight: "800" }}>{t("studio.repeat")}</Text></Pressable>
            </View>
            <Pressable onPress={() => onInspired(current)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.inspiredBy")}</Text></Pressable>
          </View>
        ) : (
          <Text style={[styles.note, { color: colors.muted }]}>{t("studio.searchEmpty")}</Text>
        )}
        <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
          <Text style={{ color: colors.muted, fontWeight: "700" }}>{t("studio.queue")}</Text>
          {queue.map((track, i) => (
            <Pressable key={track.id} onPress={() => select(i)} style={[styles.queueRow, { borderColor: i === index ? colors.purple : colors.line }]}>
              <Text style={{ color: colors.ink, fontWeight: "700" }}>{track.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{track.artist}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 8 },
  searchRow: { flexDirection: "row", gap: 8, paddingHorizontal: 16 },
  input: { flex: 1, borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  searchBtn: { minWidth: 84, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  note: { paddingHorizontal: 16, paddingTop: 8, fontSize: 12 },
  now: { padding: 16, gap: 8 },
  art: { width: "100%", height: 180, borderRadius: 16 },
  seek: { height: 8, borderRadius: 8, backgroundColor: "rgba(127,127,127,0.25)", overflow: "hidden" },
  seekFill: { height: 8 },
  controls: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  play: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8 },
  queueRow: { borderWidth: 1, borderRadius: 12, padding: 10 },
});
