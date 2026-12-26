import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { formatClipTime } from "./glow-music";
import {
  clampMusicStickerPosition,
  DEFAULT_MUSIC_STICKER_POS,
  musicStickerLayout,
  type GlowMusic,
} from "./glows-model";
import { t } from "./i18n";

const EASE = Easing.out(Easing.cubic);
const STICKER_HEIGHT = 68;

/**
 * Composer preview of the song attached to the Glow being made: the cinematic music stage for a
 * music Glow ("full"), or a draggable glass music sticker for a photo Glow ("sticker"). Tap to
 * change the song or clip; drag to reposition; the small button removes it.
 */
export function GlowMusicPreview({ music, size, onEdit, onRemove, onMove }: {
  music: GlowMusic;
  size: { width: number; height: number };
  onEdit: () => void;
  onRemove: () => void;
  onMove?: (pos: { x: number; y: number }) => void;
}) {
  const art = music.artworkUrl;
  const youtube = music.source === "youtube";
  const clip = formatClipTime(music.clipStartMs) + " – " + formatClipTime(music.clipStartMs + music.clipDurationMs);
  const badge = <View style={styles.badge}>
    <Ionicons name={youtube ? "logo-youtube" : "sparkles"} size={12} color={youtube ? "#FF4D6D" : "#E9D5FF"} />
    <Text style={styles.badgeText}>{youtube ? "YouTube" : t("musicShare.studioBadge")}</Text>
  </View>;
  const remove = <Pressable accessibilityRole="button" accessibilityLabel={t("glowMusic.removeMusic")} onPress={onRemove} hitSlop={8} style={styles.remove}>
    <Ionicons name="close" size={15} color="#FFFFFF" />
  </Pressable>;

  const stickerWidth = Math.min(Math.max(220, size.width - 32), 360);
  const initial = musicStickerLayout(music, size, stickerWidth, STICKER_HEIGHT);
  const leftSV = useSharedValue(initial.left);
  const topSV = useSharedValue(initial.top);
  const startLeftSV = useSharedValue(initial.left);
  const startTopSV = useSharedValue(initial.top);
  const dragScaleSV = useSharedValue(1);

  useEffect(() => {
    const next = musicStickerLayout(music, size, stickerWidth, STICKER_HEIGHT);
    leftSV.value = next.left;
    topSV.value = next.top;
  }, [music.x, music.y, size.width, size.height, stickerWidth, leftSV, topSV]);

  const commitPos = (leftPx: number, topPx: number) => {
    if (!onMove || size.width <= 0 || size.height <= 0) return;
    const cx = (leftPx + stickerWidth / 2) / size.width;
    const cy = (topPx + STICKER_HEIGHT / 2) / size.height;
    onMove(clampMusicStickerPosition(cx, cy));
  };

  const pan = Gesture.Pan()
    .minDistance(6)
    .onStart(() => {
      startLeftSV.value = leftSV.value;
      startTopSV.value = topSV.value;
      dragScaleSV.value = withTiming(1.03, { duration: 140, easing: EASE });
    })
    .onUpdate((e) => {
      const padX = 12;
      const maxLeft = Math.max(padX, size.width - stickerWidth - padX);
      const minTop = 76;
      const maxTop = Math.max(minTop, size.height - STICKER_HEIGHT - 108);
      leftSV.value = Math.min(maxLeft, Math.max(padX, startLeftSV.value + e.translationX));
      topSV.value = Math.min(maxTop, Math.max(minTop, startTopSV.value + e.translationY));
    })
    .onEnd(() => {
      dragScaleSV.value = withTiming(1, { duration: 160, easing: EASE });
      runOnJS(commitPos)(leftSV.value, topSV.value);
    })
    .onFinalize(() => {
      dragScaleSV.value = withTiming(1, { duration: 160, easing: EASE });
    });

  const stickerAnimStyle = useAnimatedStyle(() => ({
    left: leftSV.value,
    top: topSV.value,
    width: stickerWidth,
    transform: [{ scale: dragScaleSV.value }],
  }));

  if (music.placement === "sticker") {
    return <GestureDetector gesture={pan}>
      <Animated.View
        entering={FadeIn.duration(260).easing(EASE)}
        exiting={FadeOut.duration(160)}
        accessibilityHint={t("glowMusic.dragToMove")}
        style={[styles.stickerWrap, stickerAnimStyle]}
      >
        <Pressable accessibilityRole="button" accessibilityLabel={t("glowMusic.editMusic")} onPress={onEdit} style={styles.sticker}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          {art ? <Image source={{ uri: art }} style={styles.stickerArt} contentFit="cover" transition={240} /> : <View style={[styles.stickerArt, styles.artFallback]}><Ionicons name="musical-notes" size={18} color="#FFFFFF" /></View>}
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={styles.stickerTitle}>{music.title}</Text>
            <Text numberOfLines={1} style={styles.stickerArtist}>{music.artist} · {clip}</Text>
          </View>
          {badge}
          {remove}
        </Pressable>
      </Animated.View>
    </GestureDetector>;
  }

  const cover = Math.min(size.width * 0.6, 280);
  return <Animated.View entering={FadeIn.duration(320).easing(EASE)} exiting={FadeOut.duration(160)} pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.stage]}>
    {art ? <Image source={{ uri: art }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={48} /> : null}
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(5,6,15,0.5)" }]} pointerEvents="none" />
    <Pressable accessibilityRole="button" accessibilityLabel={t("glowMusic.editMusic")} onPress={onEdit} style={styles.center}>
      <View style={[styles.cover, { width: cover, height: cover }]}>
        {art ? <Image source={{ uri: art }} style={StyleSheet.absoluteFill} contentFit="cover" transition={300} /> : <View style={[StyleSheet.absoluteFill, styles.artFallback]}><Ionicons name="musical-notes" size={60} color="rgba(255,255,255,0.8)" /></View>}
        <View style={styles.removeCorner}>{remove}</View>
      </View>
      {badge}
      <Text numberOfLines={2} style={styles.title}>{music.title}</Text>
      <Text numberOfLines={1} style={styles.artist}>{music.artist}</Text>
      <View style={styles.clipPill}>
        <Ionicons name="cut-outline" size={12} color="#FFFFFF" />
        <Text style={styles.clipText}>{clip} · {t("glowMusic.seconds", { n: Math.round(music.clipDurationMs / 1000) })}</Text>
      </View>
    </Pressable>
  </Animated.View>;
}

const styles = StyleSheet.create({
  stage: { alignItems: "center", justifyContent: "center" },
  center: { alignItems: "center", gap: 10, paddingHorizontal: 28, marginBottom: 60 },
  cover: { borderRadius: 26, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)" },
  artFallback: { alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  badge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, height: 24, borderRadius: 12, backgroundColor: "rgba(10,8,26,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)" },
  badgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700", letterSpacing: 0.4 },
  title: { color: "#FFFFFF", fontSize: 23, fontWeight: "800", textAlign: "center", letterSpacing: -0.3 },
  artist: { color: "rgba(255,255,255,0.72)", fontSize: 15, fontWeight: "600", textAlign: "center" },
  clipPill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 11, height: 28, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.12)" },
  clipText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700", fontVariant: ["tabular-nums"] },
  removeCorner: { position: "absolute", top: 8, right: 8 },
  remove: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,26,0.7)", borderWidth: 1, borderColor: "rgba(255,255,255,0.3)" },
  stickerWrap: { position: "absolute" },
  sticker: { flexDirection: "row", alignItems: "center", gap: 12, width: "100%", padding: 10, borderRadius: 20, overflow: "hidden", backgroundColor: "rgba(10,8,26,0.45)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  stickerArt: { width: 48, height: 48, borderRadius: 12 },
  stickerTitle: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  stickerArtist: { color: "rgba(255,255,255,0.7)", fontSize: 12 },
});

export { DEFAULT_MUSIC_STICKER_POS };
