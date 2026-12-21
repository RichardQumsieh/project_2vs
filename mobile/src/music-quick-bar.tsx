import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { t } from "./i18n";
import { listSavedSongs } from "./studio-library";
import {
  createMusicFromPrompt,
  dispatchMusicAction,
  musicRuntime,
  onMusicRuntime,
  playArrangementNow,
  requestHumCapture,
  setRoomAmbience,
  toggleSavedMusic,
} from "./music-controller";
import { currentMusicPrefs } from "./music-prefs-store";
import { ambientForRoom, type SavedSong } from "./music-model";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function MusicQuickBar({ onOpenStudio }: { onOpenStudio: () => void }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(musicRuntime().playing);
  const [songs, setSongs] = useState<SavedSong[]>([]);
  const drawer = useSharedValue(0);

  useEffect(() => onMusicRuntime((state) => setPlaying(state.playing)), []);
  useEffect(() => {
    drawer.value = withTiming(open ? 1 : 0, { duration: 220, easing: EASE });
    if (open) void listSavedSongs().then(setSongs).catch(() => setSongs([]));
  }, [open, drawer]);

  const drawerStyle = useAnimatedStyle(() => ({
    opacity: drawer.value,
    transform: [{ translateY: (1 - drawer.value) * -8 }],
  }));

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? t("music.quickPause") : t("music.quickPlay")}
        onPress={() => { void toggleSavedMusic(); }}
        onLongPress={() => setOpen((value) => !value)}
        delayLongPress={280}
        style={[styles.btn, { borderColor: colors.line, backgroundColor: colors.paper }]}
      >
        <Ionicons name={playing ? "musical-notes" : "musical-note-outline"} size={18} color={colors.purple} />
        {playing ? <View style={[styles.dot, { backgroundColor: colors.purple }]} /> : null}
      </Pressable>
      <Pressable accessibilityLabel={t("music.quickMenu")} onPress={() => setOpen((value) => !value)} style={styles.chevron}>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={12} color={colors.muted} />
      </Pressable>
      {open ? (
        <Animated.View style={[styles.drawer, { backgroundColor: colors.paper, borderColor: colors.line }, drawerStyle]}>
          <Pressable onPress={() => { void toggleSavedMusic(); }}><Text style={[styles.item, { color: colors.ink }]}>{playing ? t("music.quickPause") : t("music.quickPlay")}</Text></Pressable>
          {songs.slice(0, 4).map((song) => (
            <Pressable key={song.id} onPress={() => { void playArrangementNow(song.arrangement); setOpen(false); }}>
              <Text style={[styles.item, { color: colors.ink }]}>{song.title}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { void setRoomAmbience(currentMusicPrefs().roomAmbienceEnabled ? "off" : ambientForRoom(currentMusicPrefs().room)); }}>
            <Text style={[styles.item, { color: colors.ink }]}>{currentMusicPrefs().roomAmbienceEnabled ? t("music.ambienceOff") : t("music.ambienceOn")}</Text>
          </Pressable>
          <Pressable onPress={() => { requestHumCapture(); onOpenStudio(); setOpen(false); }}>
            <Text style={[styles.item, { color: colors.ink }]}>{t("music.humQuick")}</Text>
          </Pressable>
          <Pressable onPress={() => { void createMusicFromPrompt("softer music for sleep"); }}>
            <Text style={[styles.item, { color: colors.ink }]}>{t("music.sleepQuick")}</Text>
          </Pressable>
          <Pressable onPress={() => { onOpenStudio(); setOpen(false); }}>
            <Text style={[styles.item, { color: colors.purple }]}>{t("music.openStudio")}</Text>
          </Pressable>
          <Pressable onPress={() => { void dispatchMusicAction({ action: "stop" }); setOpen(false); }}>
            <Text style={[styles.item, { color: colors.muted }]}>{t("music.stopAll")}</Text>
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { zIndex: 30, overflow: "visible" },
  btn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dot: { position: "absolute", right: 5, top: 5, width: 6, height: 6, borderRadius: 3 },
  chevron: { position: "absolute", right: -2, bottom: -8, width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  drawer: { position: "absolute", top: 42, right: 0, width: 196, borderWidth: 1, borderRadius: 14, paddingVertical: 6, zIndex: 20 },
  item: { paddingHorizontal: 12, paddingVertical: 8, fontSize: 12, fontWeight: "700" },
});
