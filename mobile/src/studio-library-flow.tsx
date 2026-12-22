import React, { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Sharing from "expo-sharing";
import { t } from "./i18n";
import { listDeviceAudio, type DeviceAudioTrack } from "./device-library";
import { deleteSong, listSavedSongs, renameSong, saveSong } from "./studio-library";
import type { SavedSong } from "./music-model";
import { StudioConfirm } from "./studio-confirm";
import { useColors } from "./theme";

export function StudioLibraryFlow({
  visible,
  mode,
  onClose,
  onPlaySong,
  onPlayDevice,
}: {
  visible: boolean;
  mode: "generations" | "library";
  onClose: () => void;
  onPlaySong: (song: SavedSong) => void;
  onPlayDevice: (track: DeviceAudioTrack) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [songs, setSongs] = useState<SavedSong[]>([]);
  const [device, setDevice] = useState<DeviceAudioTrack[]>([]);
  const [query, setQuery] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<SavedSong | null>(null);
  const [permissionNote, setPermissionNote] = useState("");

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
    if (visible) void reload();
  }, [visible, mode]);

  const filteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = mode === "generations" ? songs.filter((song) => Boolean(song.neuralUri)) : songs;
    return q ? rows.filter((song) => song.title.toLowerCase().includes(q)) : rows;
  }, [songs, query, mode]);
  const filteredDevice = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? device.filter((track) => track.title.toLowerCase().includes(q)) : device;
  }, [device, query]);

  if (!visible) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.header}>
          <Pressable onPress={onClose}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.close")}</Text></Pressable>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{mode === "generations" ? t("studio.generationsTitle") : t("studio.libraryTitle")}</Text>
          <View />
        </View>
        <TextInput value={query} onChangeText={setQuery} placeholder={t("studio.searchLibrary")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
        <ScrollView contentContainerStyle={styles.body}>
          {filteredSongs.length === 0 ? <Text style={{ color: colors.muted }}>{mode === "generations" ? t("studio.generationsEmpty") : t("ambient.emptyLibrary")}</Text> : null}
          {filteredSongs.map((song) => (
            <View key={song.id} style={[styles.row, { borderColor: colors.line }]}>
              {renameId === song.id ? (
                <TextInput value={renameValue} onChangeText={setRenameValue} style={{ flex: 1, color: colors.ink }} />
              ) : (
                <Text style={{ color: colors.ink, flex: 1, fontWeight: "700" }}>{song.favorite ? "★ " : ""}{song.title}</Text>
              )}
              <Pressable onPress={() => onPlaySong(song)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.loadSong")}</Text></Pressable>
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
          {mode === "library" ? (
            <>
              <Text style={{ color: colors.muted, fontWeight: "700", marginTop: 8 }}>{t("studio.deviceAudio")}</Text>
              {permissionNote ? <Text style={{ color: colors.muted }}>{permissionNote}</Text> : null}
              {filteredDevice.map((track) => (
                <Pressable key={track.id} onPress={() => onPlayDevice(track)} style={[styles.row, { borderColor: colors.line }]}>
                  <Text style={{ color: colors.ink, flex: 1 }}>{track.title}</Text>
                  <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.loadSong")}</Text>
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
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 8 },
  input: { marginHorizontal: 16, borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  body: { padding: 16, gap: 8 },
  row: { borderWidth: 1, borderRadius: 12, padding: 10, flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" },
});
