import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import * as Haptics from "expo-haptics";
import { t } from "./i18n";
import { listSavedSongs } from "./studio-library";
import { onPlayerRuntime, playTrackNow, runtimeState, togglePlay } from "./player/player-runtime";
import { currentTrack } from "./player/queue-store";
import { useColors } from "./theme";

export function MusicQuickBar({
  onOpenStudio,
  onOpenNowPlaying,
}: {
  onOpenStudio: () => void;
  onOpenNowPlaying?: () => void;
}) {
  const colors = useColors();
  const [player, setPlayer] = useState(() => runtimeState());

  const playing = player.queue.playing;
  const activeTrack = currentTrack(player.queue);

  useEffect(() => onPlayerRuntime(setPlayer), []);

  async function handleQuickToggle() {
    if (activeTrack) {
      await togglePlay();
      return;
    }
    const songs = await listSavedSongs().catch(() => []);
    const song = songs.find((row) => Boolean(row.neuralUri));
    if (song?.neuralUri) {
      await playTrackNow({ id: song.id, source: "neural", title: song.title, artist: "ElevenLabs", uri: song.neuralUri, songId: song.id });
    } else {
      (onOpenNowPlaying ?? onOpenStudio)();
    }
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("studio.nowPlaying")}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          (onOpenNowPlaying ?? onOpenStudio)();
        }}
        onLongPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
          void handleQuickToggle();
        }}
        delayLongPress={280}
        hitSlop={8}
        style={[styles.btn, { borderColor: colors.line, backgroundColor: colors.paper }]}
      >
        <Ionicons name={playing ? "musical-notes" : "musical-note-outline"} size={18} color={colors.purple} />
        {playing ? <View style={[styles.dot, { backgroundColor: colors.purple }]} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { zIndex: 30, overflow: "visible" },
  btn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dot: { position: "absolute", right: 5, top: 5, width: 6, height: 6, borderRadius: 3 },
});
