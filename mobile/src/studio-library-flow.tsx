import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import { t } from "./i18n";
import { listDeviceAudio, type DeviceAudioTrack } from "./device-library";
import { deleteSong, listSavedSongs, renameSong, saveSong } from "./studio-library";
import type { SavedSong } from "./music-model";
import { StudioConfirm } from "./studio-confirm";
import { StudioGlassSheet } from "./studio-glass-sheet";
import { formatTimecode } from "./neural-audio-model";
import { songIsDraft, trackFromDevice, trackFromSong } from "./player/track-map";
import type { HistoryEntry, PlayerTrack } from "./player/types";
import { useColors } from "./theme";

type LibraryTab = "saved" | "generated" | "liked" | "history" | "device";

export function StudioLibraryFlow({
  visible,
  mode,
  liked,
  history,
  currentTrackId,
  playing,
  onClose,
  onBack,
  onTogglePlay,
  onPlaySong,
  onPlayDevice,
  onPlayTrack,
  onResumeHistory,
  onRemoveHistory,
  onClearHistory,
  onPlayNext,
  onAddToQueue,
  onRenderDraft,
  onShare,
  onShareGlow,
}: {
  visible: boolean;
  mode: "generations" | "library";
  liked: PlayerTrack[];
  history: HistoryEntry[];
  currentTrackId?: string | null;
  playing?: boolean;
  onClose: () => void;
  onBack?: () => void;
  onTogglePlay?: () => void;
  onPlaySong: (song: SavedSong) => void;
  onPlayDevice: (track: DeviceAudioTrack) => void;
  onPlayTrack: (track: PlayerTrack) => void;
  onResumeHistory: (entry: HistoryEntry) => void;
  onRemoveHistory?: (entry: HistoryEntry) => void;
  onClearHistory?: () => void;
  onPlayNext: (track: PlayerTrack) => void;
  onAddToQueue: (track: PlayerTrack) => void;
  onRenderDraft: (song: SavedSong) => void;
  onShare?: (track: PlayerTrack) => void;
  onShareGlow?: (track: PlayerTrack) => void;
}) {
  const colors = useColors();
  const [songs, setSongs] = useState<SavedSong[]>([]);
  const [device, setDevice] = useState<DeviceAudioTrack[]>([]);
  const [query, setQuery] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<SavedSong | null>(null);
  const [pendingHistoryRemove, setPendingHistoryRemove] = useState<HistoryEntry | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [permissionNote, setPermissionNote] = useState("");
  const [tab, setTab] = useState<LibraryTab>(mode === "generations" ? "generated" : "saved");

  async function reload() {
    const rows = await listSavedSongs().catch(() => []);
    setSongs(rows);
    if (mode === "library") {
      const audio = await listDeviceAudio();
      setDevice(audio.tracks);
      if (!audio.allowed) setPermissionNote(t("studio.libraryPermission"));
      else if (audio.tracks.length === 0) setPermissionNote(t("studio.libraryEmptyDevice"));
      else setPermissionNote("");
    }
  }

  useEffect(() => {
    if (visible) {
      setTab(mode === "generations" ? "generated" : "saved");
      void reload();
    }
  }, [visible, mode]);

  const filteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = tab === "generated" || mode === "generations"
      ? songs.filter((song) => Boolean(song.neuralUri) || songIsDraft(song))
      : songs;
    return q ? rows.filter((song) => song.title.toLowerCase().includes(q)) : rows;
  }, [songs, query, mode, tab]);
  const filteredLiked = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? liked.filter((track) => track.title.toLowerCase().includes(q)) : liked;
  }, [liked, query]);
  const filteredHistory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? history.filter((entry) => entry.track.title.toLowerCase().includes(q)) : history;
  }, [history, query]);
  const filteredDevice = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? device.filter((track) => track.title.toLowerCase().includes(q)) : device;
  }, [device, query]);

  const tabs: Array<{ id: LibraryTab; label: string }> = mode === "generations"
    ? [{ id: "generated", label: t("studio.generatedTab") }]
    : [
      { id: "saved", label: t("studio.savedTab") },
      { id: "generated", label: t("studio.generatedTab") },
      { id: "liked", label: t("studio.liked") },
      { id: "history", label: t("studio.history") },
      { id: "device", label: t("studio.deviceTab") },
    ];

  function isTrackPlaying(id: string) {
    return Boolean(playing && currentTrackId === id);
  }

  return (
    <StudioGlassSheet visible={visible} title={mode === "generations" ? t("studio.generationsTitle") : t("studio.libraryTitle")} onClose={onClose} onBack={onBack}>
      <TextInput value={query} onChangeText={setQuery} placeholder={t("studio.searchLibrary")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
      {mode === "library" ? (
        <ScrollView horizontal style={styles.tabsScroll} contentContainerStyle={styles.tabs} showsHorizontalScrollIndicator={false}>
          {tabs.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => setTab(item.id)}
              style={[
                styles.tab,
                {
                  borderColor: tab === item.id ? colors.purple : colors.line,
                  backgroundColor: tab === item.id ? "rgba(139,92,246,0.14)" : "transparent",
                },
              ]}
            >
              <Text style={[styles.tabLabel, { color: colors.ink, fontWeight: tab === item.id ? "800" : "600" }]}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {(tab === "saved" || tab === "generated" || mode === "generations") ? (
          <>
            {filteredSongs.length === 0 ? <Text style={{ color: colors.muted }}>{mode === "generations" ? t("studio.generationsEmpty") : t("ambient.emptyLibrary")}</Text> : null}
            {filteredSongs.map((song) => {
              const draft = songIsDraft(song);
              const mapped = draft ? null : trackFromSong(song);
              const activePlaying = isTrackPlaying(song.id);
              return (
                <View key={song.id} style={[styles.row, { borderColor: activePlaying ? colors.purple : colors.line }]}>
                  <View style={styles.rowTop}>
                    {renameId === song.id ? (
                      <TextInput value={renameValue} onChangeText={setRenameValue} style={{ flex: 1, color: colors.ink }} />
                    ) : (
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.ink, fontWeight: "700" }}>{song.favorite ? "★ " : ""}{song.title}</Text>
                        {draft ? <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.draftNotRendered")}</Text> : null}
                      </View>
                    )}
                    {draft ? (
                      <Pressable onPress={() => onRenderDraft(song)} hitSlop={6}>
                        <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.renderElevenLabs")}</Text>
                      </Pressable>
                    ) : (
                      <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onPlaySong(song))} hitSlop={6}>
                        <Text style={{ color: colors.purple, fontWeight: "800" }}>{activePlaying ? t("studio.pause") : t("studio.playNow")}</Text>
                      </Pressable>
                    )}
                  </View>
                  <View style={styles.actions}>
                    {mapped ? (
                      <>
                        <Pressable onPress={() => onPlayNext(mapped)} hitSlop={6}>
                          <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.playNext")}</Text>
                        </Pressable>
                        <Pressable onPress={() => onAddToQueue(mapped)} hitSlop={6}>
                          <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.addToQueue")}</Text>
                        </Pressable>
                      </>
                    ) : null}
                    <Pressable onPress={() => {
                      if (renameId === song.id) {
                        void renameSong(song.id, renameValue).then(() => { setRenameId(null); return reload(); });
                      } else {
                        setRenameId(song.id);
                        setRenameValue(song.title);
                      }
                    }} hitSlop={6}><Text style={{ color: colors.muted, fontSize: 12 }}>{t("ambient.renameSong")}</Text></Pressable>
                    <Pressable onPress={() => void saveSong({ ...song, favorite: !song.favorite }).then(reload)} hitSlop={6}><Text style={{ color: colors.muted, fontSize: 12 }}>{song.favorite ? t("studio.unfavorite") : t("studio.favorite")}</Text></Pressable>
                    {song.neuralUri && mapped && onShare ? (
                      <Pressable onPress={() => onShare(mapped)} hitSlop={6}><Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>{t("musicShare.shareToChat")}</Text></Pressable>
                    ) : null}
                    {song.neuralUri && mapped && onShareGlow ? (
                      <Pressable onPress={() => onShareGlow(mapped)} hitSlop={6}><Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>{t("glowMusic.shareToGlow")}</Text></Pressable>
                    ) : null}
                    {song.neuralUri ? (
                      <Pressable onPress={() => void Sharing.shareAsync(song.neuralUri!, { mimeType: "audio/mpeg", dialogTitle: song.title })} hitSlop={6}><Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.share")}</Text></Pressable>
                    ) : null}
                    <Pressable onPress={() => setPendingDelete(song)} hitSlop={6}><Text style={{ color: colors.muted, fontSize: 12 }}>{t("ambient.deleteSong")}</Text></Pressable>
                  </View>
                </View>
              );
            })}
          </>
        ) : null}
        {tab === "liked" ? (
          <>
            {filteredLiked.length === 0 ? <Text style={{ color: colors.muted }}>{t("studio.likedEmpty")}</Text> : null}
            {filteredLiked.map((track) => {
              const activePlaying = isTrackPlaying(track.id);
              return (
                <View key={track.id} style={[styles.row, { borderColor: activePlaying ? colors.purple : colors.line }]}>
                  <View style={styles.rowTop}>
                    <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onPlayTrack(track))} style={{ flex: 1 }}>
                      <Text style={{ color: colors.ink, fontWeight: "700" }}>{track.title}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{track.artist}</Text>
                    </Pressable>
                    <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onPlayTrack(track))} hitSlop={6}>
                      <Text style={{ color: colors.purple, fontWeight: "800" }}>{activePlaying ? t("studio.pause") : t("studio.playNow")}</Text>
                    </Pressable>
                  </View>
                  <View style={styles.actions}>
                    <Pressable onPress={() => onPlayNext(track)} hitSlop={6}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.playNext")}</Text>
                    </Pressable>
                    <Pressable onPress={() => onAddToQueue(track)} hitSlop={6}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.addToQueue")}</Text>
                    </Pressable>
                    {onShare && (track.source === "youtube" || (track.source === "neural" && Boolean(track.uri))) ? (
                      <Pressable onPress={() => onShare(track)} hitSlop={6}>
                        <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>{t("musicShare.shareToChat")}</Text>
                      </Pressable>
                    ) : null}
                    {onShareGlow && (track.source === "youtube" || (track.source === "neural" && Boolean(track.uri))) ? (
                      <Pressable onPress={() => onShareGlow(track)} hitSlop={6}>
                        <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>{t("glowMusic.shareToGlow")}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </>
        ) : null}
        {tab === "history" ? (
          <>
            {filteredHistory.length === 0 ? <Text style={{ color: colors.muted }}>{t("studio.historyEmpty")}</Text> : null}
            {history.length > 0 && onClearHistory ? (
              <View style={styles.historyHeader}>
                <Text style={{ color: colors.muted, fontSize: 12, flex: 1 }}>{onRemoveHistory ? t("studio.historyRemoveHint") : ""}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={t("studio.clearHistory")} onPress={() => setConfirmClearHistory(true)} hitSlop={8} style={styles.clearHistoryBtn}>
                  <Ionicons name="trash-outline" size={14} color={colors.purple} />
                  <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "800" }}>{t("studio.clearHistory")}</Text>
                </Pressable>
              </View>
            ) : null}
            {filteredHistory.map((entry) => {
              const activePlaying = isTrackPlaying(entry.track.id);
              return (
                <Pressable
                  key={entry.track.id}
                  onLongPress={onRemoveHistory ? () => setPendingHistoryRemove(entry) : undefined}
                  delayLongPress={380}
                  style={[styles.row, { borderColor: activePlaying ? colors.purple : colors.line }]}
                >
                  <View style={styles.rowTop}>
                    <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onResumeHistory(entry))} onLongPress={onRemoveHistory ? () => setPendingHistoryRemove(entry) : undefined} delayLongPress={380} style={{ flex: 1 }}>
                      <Text style={{ color: colors.ink, fontWeight: "700" }}>{entry.track.title}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.resumeAt", { time: formatTimecode(entry.positionMs) })}</Text>
                    </Pressable>
                    <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onResumeHistory(entry))} hitSlop={6}>
                      <Text style={{ color: colors.purple, fontWeight: "800" }}>{activePlaying ? t("studio.pause") : t("studio.playNow")}</Text>
                    </Pressable>
                    {onRemoveHistory ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={t("studio.removeFromHistory")} onPress={() => setPendingHistoryRemove(entry)} hitSlop={8} style={styles.historyRemove}>
                        <Ionicons name="close" size={16} color={colors.muted} />
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.actions}>
                    <Pressable onPress={() => onPlayNext(entry.track)} hitSlop={6}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.playNext")}</Text>
                    </Pressable>
                    <Pressable onPress={() => onAddToQueue(entry.track)} hitSlop={6}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.addToQueue")}</Text>
                    </Pressable>
                  </View>
                </Pressable>
              );
            })}
          </>
        ) : null}
        {tab === "device" ? (
          <>
            {permissionNote ? <Text style={{ color: colors.muted }}>{permissionNote}</Text> : null}
            {filteredDevice.map((track) => {
              const mapped = trackFromDevice(track);
              const activePlaying = isTrackPlaying(mapped.id);
              return (
                <View key={track.id} style={[styles.row, { borderColor: activePlaying ? colors.purple : colors.line }]}>
                  <View style={styles.rowTop}>
                    <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onPlayDevice(track))} style={{ flex: 1 }}>
                      <Text style={{ color: colors.ink, fontWeight: "700" }}>{track.title}</Text>
                    </Pressable>
                    <Pressable onPress={() => (activePlaying && onTogglePlay ? onTogglePlay() : onPlayDevice(track))} hitSlop={6}>
                      <Text style={{ color: colors.purple, fontWeight: "800" }}>{activePlaying ? t("studio.pause") : t("studio.playNow")}</Text>
                    </Pressable>
                  </View>
                  <View style={styles.actions}>
                    <Pressable onPress={() => onPlayNext(mapped)} hitSlop={6}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.playNext")}</Text>
                    </Pressable>
                    <Pressable onPress={() => onAddToQueue(mapped)} hitSlop={6}>
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.addToQueue")}</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </>
        ) : null}
      </ScrollView>
      <StudioConfirm
        visible={Boolean(pendingDelete)}
        title={t("ambient.deleteSong")}
        body={t("ambient.deleteSongConfirm")}
        confirmLabel={t("ambient.deleteSong")}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const song = pendingDelete;
          setPendingDelete(null);
          if (song) void deleteSong(song.id).then(reload);
        }}
      />
      <StudioConfirm
        visible={Boolean(pendingHistoryRemove)}
        title={t("studio.removeFromHistory")}
        body={pendingHistoryRemove ? t("studio.removeFromHistoryConfirm", { title: pendingHistoryRemove.track.title }) : ""}
        confirmLabel={t("studio.removeFromHistory")}
        onCancel={() => setPendingHistoryRemove(null)}
        onConfirm={() => {
          const entry = pendingHistoryRemove;
          setPendingHistoryRemove(null);
          if (entry) onRemoveHistory?.(entry);
        }}
      />
      <StudioConfirm
        visible={confirmClearHistory}
        title={t("studio.clearHistory")}
        body={t("studio.clearHistoryConfirm")}
        confirmLabel={t("studio.clearHistory")}
        onCancel={() => setConfirmClearHistory(false)}
        onConfirm={() => {
          setConfirmClearHistory(false);
          onClearHistory?.();
        }}
      />
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  input: { marginHorizontal: 16, borderWidth: 1, borderRadius: 12, minHeight: 42, paddingHorizontal: 12 },
  tabsScroll: { flexGrow: 0, flexShrink: 0 },
  tabs: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6, gap: 8, alignItems: "center" },
  tab: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, alignSelf: "flex-start" },
  tabLabel: { fontSize: 13 },
  body: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 20, gap: 8 },
  row: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 6 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 12, alignItems: "center" },
  historyHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 2 },
  clearHistoryBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 4, paddingHorizontal: 6 },
  historyRemove: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
