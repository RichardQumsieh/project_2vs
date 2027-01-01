import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { t } from "./i18n";
import type { PlayerTrack } from "./player/types";

export function StudioMiniPlayer({
  track,
  playing,
  bottom,
  onToggle,
  onOpen,
  onNext,
}: {
  track: PlayerTrack | null;
  playing: boolean;
  bottom: number;
  onToggle: () => void;
  onOpen: () => void;
  onNext: () => void;
}) {
  if (!track) return null;
  return (
    <Pressable onPress={onOpen} style={[styles.wrap, { bottom }]} accessibilityLabel={t("studio.nowPlaying")}>
      <BlurView intensity={36} tint="dark" style={StyleSheet.absoluteFill} />
      <View style={styles.glass} />
      {track.artworkUrl ? <Image source={{ uri: track.artworkUrl }} style={styles.art} /> : <View style={styles.artFallback}><Ionicons name="musical-notes" size={16} color="#F7F1E6" /></View>}
      <View style={{ flex: 1 }}>
        <Text style={styles.title} numberOfLines={1}>{track.title}</Text>
        <Text style={styles.artist} numberOfLines={1}>{track.artist}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={playing ? t("a11yLaunch.pause") : t("a11yLaunch.play")} onPress={onToggle} hitSlop={8} style={styles.iconBtn}>
        <Ionicons name={playing ? "pause" : "play"} size={18} color="#F7F1E6" />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.next")} onPress={onNext} hitSlop={8} style={styles.iconBtn}>
        <Ionicons name="play-skip-forward" size={18} color="#F7F1E6" />
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 64, right: 64, minHeight: 56, borderRadius: 18, overflow: "hidden", flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", zIndex: 26 },
  glass: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(10,8,12,0.46)" },
  art: { width: 36, height: 36, borderRadius: 8 },
  artFallback: { width: 36, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  title: { color: "#F7F1E6", fontWeight: "800", fontSize: 13 },
  artist: { color: "rgba(247,241,230,0.74)", fontSize: 11, marginTop: 1 },
  iconBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
