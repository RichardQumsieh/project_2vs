import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Sharing from "expo-sharing";
import { t } from "./i18n";
import { listDeviceAudio, type DeviceAudioTrack } from "./device-library";
import { deleteSong, listSavedSongs, renameSong, saveSong } from "./studio-library";
import type { SavedSong } from "./music-model";
import { StudioConfirm } from "./studio-confirm";
import { StudioGlassSheet } from "./studio-glass-sheet";
import { formatTimecode } from "./neural-audio-model";
import { songIsDraft } from "./player/track-map";
import type { HistoryEntry, PlayerTrack } from "./player/types";
import { useColors } from "./theme";

type LibraryTab = "saved" | "generated" | "liked" | "history" | "device";

export function StudioLibraryFlow({
  visible,
  mode,
  liked,
  history,
  onClose,
  onPlaySong,
  onPlayDevice,
  onPlayTrack,
  onResumeHistory,
  onRenderDraft,
}: {
  visible: boolean;
  mode: "generations" | "library";
  liked: PlayerTrack[];
  history: HistoryEntry[];
  onClose: () => void;
  onPlaySong: (song: SavedSong) => void;
  onPlayDevice: (track: DeviceAudioTrack) => void;
  onPlayTrack: (track: PlayerTrack) => void;
  onResumeHistory: (entry: HistoryEntry) => void;
  onRenderDraft: (song: SavedSong) => void;
}) {
  const colors = useColors();
  const [songs, setSongs] = useState<SavedSong[]>([]);
  const [device, setDevice] = useState<DeviceAudioTrack[]>([]);
  const [query, setQuery] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<SavedSong | null>(null);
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

  return (
    <StudioGlassSheet visible={visible} title={mode === "generations" ? t("studio.generationsTitle") : t("studio.libraryTitle")} onClose={onClose}>
      <TextInput value={query} onChangeText={setQuery} placeholder={t("studio.searchLibrary")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
      {mode === "library" ? (
        <ScrollView horizontal contentContainerStyle={styles.tabs} showsHorizontalScrollIndicator={false}>
          {tabs.map((item) => (
            <Pressable key={item.id} onPress={() => setTab(item.id)} style={[styles.tab, { borderColor: tab === item.id ? colors.purple : colors.line }]}>
              <Text style={{ color: colors.ink, fontWeight: tab === item.id ? "800" : "600" }}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {(tab === "saved" || tab === "generated" || mode === "generations") ? (
          <>
            {filteredSongs.length === 0 ? <Text style={{ color: colors.muted }}>{mode === "generations" ? t("studio.generationsEmpty") : t("ambient.emptyLibrary")}</Text> : null}
            {filteredSongs.map((song) => (
              <View key={song.id} style={[styles.row, { borderColor: colors.line }]}>
                {renameId === song.id ? (
                  <TextInput value={renameValue} onChangeText={setRenameValue} style={{ flex: 1, color: colors.ink }} />
                ) : (
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{song.favorite ? "★ " : ""}{song.title}</Text>
                    {songIsDraft(song) ? <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.draftNotRendered")}</Text> : null}
                  </View>
                )}
                {songIsDraft(song) ? (
                  <Pressable onPress={() => onRenderDraft(song)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.renderElevenLabs")}</Text></Pressable>
                ) : (
                  <Pressable onPress={() => onPlaySong(song)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.playNow")}</Text></Pressable>
                )}
                <Pressable onPress={() => {
                  if (renameId === song.id) {
                    void renameSong(song.id, renameValue).then(() => { setRenameId(null); return reload(); });
                  } else {
                    setRenameId(song.id);
                    setRenameValue(song.title);
                  }
                }}><Text style={{ color: colors.ink }}>{t("ambient.renameSong")}</Text></Pressable>
                <Pressable onPress={() => void saveSong({ ...song, favorite: !song.favorite }).then(reload)}><Text style={{ color: colors.ink }}>{song.favorite ? t("studio.unfavorite") : t("studio.favorite")}</Text></Pressable>
                {song.neuralUri ? (
                  <Pressable onPress={() => void Sharing.shareAsync(song.neuralUri!, { mimeType: "audio/mpeg", dialogTitle: song.title })}><Text style={{ color: colors.ink }}>{t("studio.share")}</Text></Pressable>
                ) : null}
                <Pressable onPress={() => setPendingDelete(song)}><Text style={{ color: colors.muted }}>{t("ambient.deleteSong")}</Text></Pressable>
              </View>
            ))}
          </>
        ) : null}
        {tab === "liked" ? (
          <>
            {liked.length === 0 ? <Text style={{ color: colors.muted }}>{t("studio.likedEmpty")}</Text> : null}
            {liked.map((track) => (
              <Pressable key={track.id} onPress={() => onPlayTrack(track)} style={[styles.row, { borderColor: colors.line }]}>
                <Text style={{ color: colors.ink, flex: 1 }}>{track.title}</Text>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.playNow")}</Text>
              </Pressable>
            ))}
          </>
        ) : null}
        {tab === "history" ? (
          <>
            {history.length === 0 ? <Text style={{ color: colors.muted }}>{t("studio.historyEmpty")}</Text> : null}
            {history.map((entry) => (
              <Pressable key={`${entry.track.id}-${entry.playedAt}`} onPress={() => onResumeHistory(entry)} style={[styles.row, { borderColor: colors.line }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{entry.track.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{t("studio.resumeAt", { time: formatTimecode(entry.positionMs) })}</Text>
                </View>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.playNow")}</Text>
              </Pressable>
            ))}
          </>
        ) : null}
        {tab === "device" ? (
          <>
            {permissionNote ? <Text style={{ color: colors.muted }}>{permissionNote}</Text> : null}
            {filteredDevice.map((track) => (
              <Pressable key={track.id} onPress={() => onPlayDevice(track)} style={[styles.row, { borderColor: colors.line }]}>
                <Text style={{ color: colors.ink, flex: 1 }}>{track.title}</Text>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.playNow")}</Text>
              </Pressable>
            ))}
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
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  input: { marginHorizontal: 16, borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  body: { padding: 16, gap: 8 },
  row: { borderWidth: 1, borderRadius: 12, padding: 10, flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" },
  tabs: { paddingHorizontal: 16, paddingTop: 10, gap: 8 },
  tab: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
});
