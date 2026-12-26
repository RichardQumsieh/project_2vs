import React from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { t } from "./i18n";
import { formatTimecode } from "./neural-audio-model";
import { StudioGlassSheet } from "./studio-glass-sheet";
import { StudioTransport } from "./studio-transport";
import type { PlayerTrack, RepeatMode } from "./player/types";
import { useColors } from "./theme";
import { PlayerClockLabel } from "./player-clock-label";

const MUSIC_STYLES: Array<{ label: string; query: string }> = [
  { label: "Lo-Fi", query: "lo-fi chill beats" },
  { label: "R&B", query: "modern r&b chill" },
  { label: "Classical", query: "calm classical piano" },
  { label: "Cinematic", query: "cinematic ambient soundtrack" },
  { label: "Acoustic", query: "warm acoustic guitar chill" },
  { label: "Jazz", query: "late night jazz instrumental" },
];

export function StudioNowPlayingPanel({
  visible,
  track,
  playing,
  positionMs,
  durationMs,
  shuffle,
  repeat,
  liked,
  queueCount = 0,
  youtubeCard,
  onClose,
  onToggle,
  onSeek,
  onSeekPreview,
  onPrev,
  onNext,
  onShuffle,
  onRepeat,
  onQueue,
  onOpenLibrary,
  onOpenYoutube,
  onSelectStyle,
  videoHidden,
  onToggleVideo,
  onLike,
  onGenerateSimilar,
  onShare,
  onShareGlow,
}: {
  visible: boolean;
  track: PlayerTrack | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  liked: boolean;
  queueCount?: number;
  youtubeCard?: React.ReactNode;
  onClose: () => void;
  onToggle: () => void;
  onSeek: (ms: number) => void;
  onSeekPreview?: (ms: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onQueue: () => void;
  onOpenLibrary?: () => void;
  onOpenYoutube?: () => void;
  onSelectStyle?: (query: string) => void;
  videoHidden?: boolean;
  onToggleVideo?: () => void;
  onLike: () => void;
  onGenerateSimilar: () => void;
  onShare?: () => void;
  onShareGlow?: () => void;
}) {
  const colors = useColors();
  const repeatLabel = repeat === "one" ? t("studio.repeatOne") : repeat === "all" ? t("studio.repeatAll") : t("studio.repeatOff");
  return (
    <StudioGlassSheet visible={visible} title={t("studio.nowPlaying")} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.pickerRow}>
          {onOpenLibrary ? (
            <Pressable onPress={onOpenLibrary} style={[styles.chip, { borderColor: colors.line }]}>
              <Ionicons name="library-outline" size={14} color={colors.purple} />
              <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.library")}</Text>
            </Pressable>
          ) : null}
          {onOpenYoutube ? (
            <Pressable onPress={onOpenYoutube} style={[styles.chip, { borderColor: colors.line }]}>
              <Ionicons name="logo-youtube" size={14} color="#FF0033" />
              <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.youtube")}</Text>
            </Pressable>
          ) : null}
          {onToggleVideo && track?.source === "youtube" ? (
            <Pressable onPress={onToggleVideo} style={[styles.chip, { borderColor: colors.line }]}>
              <Ionicons name={videoHidden ? "eye-outline" : "eye-off-outline"} size={14} color={colors.purple} />
              <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{videoHidden ? t("studio.showVideo") : t("studio.hideVideo")}</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={onQueue} style={[styles.chip, { borderColor: colors.line }]}>
            <Ionicons name="list-outline" size={14} color={colors.purple} />
            <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t("studio.queue")}{queueCount > 0 ? ` (${queueCount})` : ""}</Text>
          </Pressable>
          {onShare && track ? (
            <Pressable onPress={onShare} style={[styles.chip, { borderColor: colors.purple }]}>
              <Ionicons name="paper-plane-outline" size={14} color={colors.purple} />
              <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>{t("musicShare.shareToChat")}</Text>
            </Pressable>
          ) : null}
          {onShareGlow && track ? (
            <Pressable onPress={onShareGlow} style={[styles.chip, { borderColor: colors.purple }]}>
              <Ionicons name="sparkles-outline" size={14} color={colors.purple} />
              <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "700" }}>{t("glowMusic.shareToGlow")}</Text>
            </Pressable>
          ) : null}
        </View>
        {onSelectStyle ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.stylesScroll} contentContainerStyle={styles.stylesRow}>
            {MUSIC_STYLES.map((item) => (
              <Pressable key={item.label} onPress={() => onSelectStyle(item.query)} style={[styles.styleChip, { borderColor: colors.line }]}>
                <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{item.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {!track ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="musical-notes-outline" size={38} color={colors.muted} />
            <Text style={[styles.emptyText, { color: colors.muted }]}>{t("studio.noTrackPlaying")}</Text>
          </View>
        ) : (
          <>
            {track.source === "youtube" && youtubeCard ? youtubeCard : (
              track.artworkUrl ? <Image source={{ uri: track.artworkUrl }} style={styles.art} /> : <View style={[styles.art, styles.artFallback]}><Ionicons name="musical-notes" size={36} color={colors.ink} /></View>
            )}
            <Text style={[styles.title, { color: colors.ink }]}>{track.title}</Text>
            <Text style={{ color: colors.muted }}>{track.artist}</Text>
            <StudioTransport
              playing={playing}
              positionMs={positionMs}
              durationMs={durationMs}
              loop={repeat === "one"}
              seed={track.title}
              engineLabel={track.source === "youtube" ? "YouTube" : track.source === "itunes" ? t("studio.previewOnly") : t("ambient.engineNeural")}
              loopLabel={repeatLabel}
              exportMp3Label={liked ? t("studio.unlike") : t("studio.like")}
              exportWavLabel={t("studio.queue")}
              onToggle={onToggle}
              onSeek={onSeek}
              onSeekPreview={onSeekPreview}
              onLoop={onRepeat}
              onExportMp3={onLike}
              onExportWav={onQueue}
            />
            <View style={styles.row}>
              <Pressable onPress={onShuffle}><Text style={{ color: shuffle ? colors.purple : colors.ink, fontWeight: "800" }}>{t("studio.shuffle")}</Text></Pressable>
              <Pressable onPress={onPrev}><Ionicons name="play-skip-back" size={22} color={colors.ink} /></Pressable>
              <Pressable onPress={onToggle} style={[styles.play, { backgroundColor: colors.purple }]}><Ionicons name={playing ? "pause" : "play"} size={22} color="#fff" /></Pressable>
              <Pressable onPress={onNext}><Ionicons name="play-skip-forward" size={22} color={colors.ink} /></Pressable>
              <Pressable onPress={onRepeat}><Text style={{ color: colors.ink, fontWeight: "800" }}>{repeatLabel}</Text></Pressable>
            </View>
            <PlayerClockLabel fallbackPositionMs={positionMs} fallbackDurationMs={durationMs} color={colors.muted} />
            <Pressable
              onPress={onGenerateSimilar}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.similarChip,
                {
                  borderColor: colors.scheme === "dark" ? "rgba(196,176,240,0.38)" : "rgba(109,85,165,0.32)",
                  backgroundColor: colors.scheme === "dark" ? "rgba(196,176,240,0.16)" : "rgba(109,85,165,0.12)",
                  opacity: pressed ? 0.82 : 1,
                },
              ]}
            >
              <Ionicons name="sparkles-outline" size={14} color={colors.scheme === "dark" ? "#E4DAFF" : colors.purpleDark} />
              <Text style={{ color: colors.scheme === "dark" ? "#E4DAFF" : colors.purpleDark, fontWeight: "800", textAlign: "center" }}>{t("studio.generateSimilar")}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 10 },
  pickerRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stylesScroll: { flexGrow: 0, flexShrink: 0 },
  stylesRow: { flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 2 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  styleChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  emptyWrap: { alignItems: "center", justifyContent: "center", paddingVertical: 36, gap: 10 },
  emptyText: { textAlign: "center", fontSize: 13, lineHeight: 18 },
  art: { width: "100%", height: 180, borderRadius: 18 },
  artFallback: { alignItems: "center", justifyContent: "center", backgroundColor: "rgba(127,127,127,0.16)" },
  title: { fontSize: 20, fontWeight: "800" },
  similarChip: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9, marginTop: 2 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 8 },
  play: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
});
