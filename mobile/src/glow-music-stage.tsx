import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { addGlowMusicToLibrary, formatClipTime, glowMusicStreamUrl } from "./glow-music";
import { musicStickerLayout, type GlowMusic } from "./glows-model";
import { t } from "./i18n";
import { requestOpenMusicInStudio } from "./music-share-nav";
import { YoutubeEmbedPlayer, type YoutubeEmbedHandle } from "./youtube-embed-player";

const EASE = Easing.out(Easing.cubic);

function useClipPlayback(glowId: string, music: GlowMusic, active: boolean, paused: boolean, muted: boolean) {
  const audio = useRef<AudioPlayer | null>(null);
  const yt = useRef<YoutubeEmbedHandle | null>(null);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState(false);
  const [ytReady, setYtReady] = useState(false);
  const start = music.clipStartMs / 1000;
  const end = (music.clipStartMs + music.clipDurationMs) / 1000;

  useEffect(() => {
    setYtReady(false);
    setPosition(0);
    setError(false);
    if (!active || music.source !== "generated") return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    void glowMusicStreamUrl(glowId).then((uri) => {
      if (cancelled) return;
      const player = createAudioPlayer(uri, { updateInterval: 250 });
      audio.current = player;
      void player.seekTo(start).catch(() => undefined);
      timer = setInterval(() => {
        const now = player.currentTime || 0;
        setPosition(Math.max(0, now - start));
        if (now >= end - 0.15) void player.seekTo(start).catch(() => undefined);
      }, 250);
    }).catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      const player = audio.current;
      audio.current = null;
      if (player) { try { player.pause(); player.remove(); } catch { /* already gone */ } }
    };
  }, [active, end, glowId, music.source, start]);

  useEffect(() => {
    const shouldPlay = active && !paused;
    const player = audio.current;
    if (player) {
      player.muted = muted;
      if (shouldPlay) player.play(); else player.pause();
    }
    if (music.source === "youtube" && ytReady) {
      if (shouldPlay) yt.current?.play(); else yt.current?.pause();
    }
  }, [active, muted, music.source, paused, ytReady]);

  const onYtTick = (time: number) => {
    if (time < start - 1 || time >= end - 0.1) yt.current?.seek(start);
    setPosition(Math.max(0, Math.min(music.clipDurationMs / 1000, time - start)));
    if (!ytReady) {
      yt.current?.seek(start);
      setYtReady(true);
    }
  };

  return { yt, position, error, onYtTick };
}

function ClipBar({ position, clipMs }: { position: number; clipMs: number }) {
  const width = useSharedValue(0);
  useEffect(() => {
    width.value = withTiming(Math.min(1, position / Math.max(1, clipMs / 1000)), { duration: 260, easing: Easing.linear });
  }, [clipMs, position, width]);
  const style = useAnimatedStyle(() => ({ width: width.value * 100 + "%" }));
  return <View style={styles.clipTrack}><Animated.View style={[styles.clipFill, style]} /></View>;
}

function SourceBadge({ music }: { music: GlowMusic }) {
  const youtube = music.source === "youtube";
  return <View style={styles.badge}>
    <Ionicons name={youtube ? "logo-youtube" : "sparkles"} size={12} color={youtube ? "#FF4D6D" : "#E9D5FF"} />
    <Text style={styles.badgeText}>{youtube ? "YouTube" : t("musicShare.studioBadge")}</Text>
  </View>;
}

/** Music on a Glow: cinematic full-bleed stage, or a glass sticker on a photo. */
export function GlowMusicStage({ glowId, music, active, paused, muted, size }: {
  glowId: string; music: GlowMusic; active: boolean; paused: boolean; muted: boolean; size: { width: number; height: number };
}) {
  const { yt, position, error, onYtTick } = useClipPlayback(glowId, music, active, paused, muted);
  const enter = useSharedValue(0);
  useEffect(() => { enter.value = withTiming(active ? 1 : 0.96, { duration: 520, easing: EASE }); }, [active, enter]);
  const coverStyle = useAnimatedStyle(() => ({ opacity: 0.35 + enter.value * 0.65, transform: [{ scale: 0.94 + enter.value * 0.06 }] }));
  const art = music.artworkUrl;
  const youtube = music.source === "youtube";
  const playerWidth = Math.min(size.width - 56, 360);

  if (music.placement === "sticker") {
    const stickerWidth = Math.min(Math.max(220, size.width - 32), 360);
    const stickerPos = musicStickerLayout(music, size, stickerWidth, 68);
    return <View pointerEvents="none" style={[styles.stickerWrap, { left: stickerPos.left, top: stickerPos.top, width: stickerWidth }]}>
      <View style={styles.sticker}>
        <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
        {art ? <Image source={{ uri: art }} style={styles.stickerArt} contentFit="cover" /> : <View style={[styles.stickerArt, styles.artFallback]}><Ionicons name="musical-notes" size={18} color="#FFFFFF" /></View>}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={styles.stickerTitle}>{music.title}</Text>
          <Text numberOfLines={1} style={styles.stickerArtist}>{music.artist}</Text>
          <ClipBar position={position} clipMs={music.clipDurationMs} />
        </View>
        <SourceBadge music={music} />
      </View>
      {youtube && active ? <View style={styles.stickerYt}><YoutubeEmbedPlayer ref={yt} videoId={music.videoId!} playing={active && !paused} onTick={onYtTick} /></View> : null}
    </View>;
  }

  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.stage]}>
    {art ? <Image source={{ uri: art }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={48} /> : null}
    <BlurView intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(5,6,15,0.42)" }]} />
    <View style={styles.center}>
      <Animated.View style={[styles.cover, { width: Math.min(size.width * 0.66, 300), height: Math.min(size.width * 0.66, 300) }, coverStyle]}>
        {art ? <Image source={{ uri: art }} style={StyleSheet.absoluteFill} contentFit="cover" transition={300} /> : <View style={[StyleSheet.absoluteFill, styles.artFallback]}><Ionicons name="musical-notes" size={64} color="rgba(255,255,255,0.8)" /></View>}
      </Animated.View>
      <SourceBadge music={music} />
      <Text numberOfLines={2} style={styles.title}>{music.title}</Text>
      <Text numberOfLines={1} style={styles.artist}>{music.artist}</Text>
      <View style={{ width: playerWidth }}>
        <ClipBar position={position} clipMs={music.clipDurationMs} />
        <View style={styles.times}>
          <Text style={styles.time}>{formatClipTime(position * 1000)}</Text>
          <Text style={styles.time}>{formatClipTime(music.clipDurationMs)}</Text>
        </View>
      </View>
      {youtube && active ? <View style={[styles.ytFrame, { width: playerWidth, height: Math.round(playerWidth * 9 / 16) }]}>
        <YoutubeEmbedPlayer ref={yt} videoId={music.videoId!} playing={active && !paused} onTick={onYtTick} />
      </View> : null}
      {error ? <Text style={styles.error}>{t("glowMusic.unavailable")}</Text> : null}
    </View>
  </View>;
}

/** Viewer actions for a music Glow. Listen together is not on this branch, so only Studio + library. */
export function GlowMusicActions({ glowId, music, onBusy }: { glowId: string; music: GlowMusic; onBusy?: (busy: boolean) => void }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "liked" | "failed">("idle");
  const openStudio = async () => {
    if (music.source === "youtube") {
      requestOpenMusicInStudio({ id: "yt:" + music.videoId, source: "youtube", title: music.title, artist: music.artist, videoId: music.videoId, artworkUrl: music.artworkUrl, durationMs: music.durationMs });
      return;
    }
    try {
      const uri = await glowMusicStreamUrl(glowId);
      requestOpenMusicInStudio({ id: "glow:" + glowId, source: "neural", title: music.title, artist: music.artist, uri, artworkUrl: music.artworkUrl, durationMs: music.durationMs });
    } catch { setState("failed"); }
  };
  const add = async () => {
    if (state === "saving" || state === "saved" || state === "liked") return;
    setState("saving");
    onBusy?.(true);
    try { setState(await addGlowMusicToLibrary(glowId, music)); } catch { setState("failed"); } finally { onBusy?.(false); }
  };
  const added = state === "saved" || state === "liked";
  return <View style={styles.actions}>
    <Pressable accessibilityRole="button" onPress={() => void openStudio()} style={({ pressed }) => [styles.action, styles.actionPrimary, pressed && { opacity: 0.85 }]}>
      <Ionicons name="musical-notes" size={16} color="#0B0820" />
      <Text style={styles.actionPrimaryText}>{t("glowMusic.openStudio")}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={() => void add()} style={({ pressed }) => [styles.action, styles.actionGhost, pressed && { opacity: 0.85 }]}>
      {state === "saving" ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name={added ? "checkmark" : "add"} size={16} color="#FFFFFF" />}
      <Text style={styles.actionGhostText}>{state === "saved" ? t("glowMusic.saved") : state === "liked" ? t("glowMusic.liked") : state === "failed" ? t("glowMusic.saveFailed") : t("glowMusic.addLibrary")}</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  stage: { backgroundColor: "#05060F" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 28, gap: 10, paddingBottom: 90 },
  cover: { borderRadius: 28, overflow: "hidden", backgroundColor: "#1A1533", shadowColor: "#000", shadowOpacity: 0.45, shadowRadius: 30, shadowOffset: { width: 0, height: 18 }, elevation: 16, marginBottom: 8 },
  artFallback: { alignItems: "center", justifyContent: "center", backgroundColor: "#241C4A" },
  badge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.12)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  badgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700", letterSpacing: 0.4 },
  title: { color: "#FFFFFF", fontSize: 24, fontWeight: "800", textAlign: "center", letterSpacing: -0.3 },
  artist: { color: "rgba(255,255,255,0.72)", fontSize: 15, fontWeight: "600", textAlign: "center" },
  clipTrack: { height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.22)", overflow: "hidden", marginTop: 8 },
  clipFill: { height: 3, borderRadius: 2, backgroundColor: "#FFFFFF" },
  times: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
  time: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontVariant: ["tabular-nums"] },
  ytFrame: { borderRadius: 16, overflow: "hidden", marginTop: 6, backgroundColor: "#000" },
  error: { color: "rgba(255,255,255,0.8)", fontSize: 13 },
  stickerWrap: { position: "absolute", alignItems: "center", gap: 8 },
  sticker: { flexDirection: "row", alignItems: "center", gap: 12, width: "100%", maxWidth: 380, padding: 10, borderRadius: 20, overflow: "hidden", backgroundColor: "rgba(10,8,26,0.45)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  stickerArt: { width: 48, height: 48, borderRadius: 12 },
  stickerTitle: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  stickerArtist: { color: "rgba(255,255,255,0.7)", fontSize: 12 },
  stickerYt: { width: 200, height: 113, borderRadius: 12, overflow: "hidden" },
  actions: { flexDirection: "row", gap: 8, justifyContent: "center" },
  action: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, minHeight: 40, borderRadius: 999 },
  actionPrimary: { backgroundColor: "#FFFFFF" },
  actionPrimaryText: { color: "#0B0820", fontWeight: "800", fontSize: 13 },
  actionGhost: { backgroundColor: "rgba(10,8,26,0.45)", borderWidth: 1, borderColor: "rgba(255,255,255,0.4)" },
  actionGhostText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
