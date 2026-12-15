import { Ionicons } from "@expo/vector-icons";
import { useEvent } from "expo";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useEffect, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import { GlowBackdrop } from "./glow-backdrops";
import { GlowCaption, GlowStickerLayer, GlowStyledText } from "./glow-text";
import type { GlowDesign, GlowKind } from "./glows-model";
import { t } from "./i18n";

type Size = { width: number; height: number };

/** Plays a Glow video: streamed from its signed URL (range requests), no native controls. */
export function GlowVideo({ uri, playing, muted = false, onTime, onEnd, onReady }: { uri: string; playing: boolean; muted?: boolean; onTime?: (current: number, duration: number) => void; onEnd?: () => void; onReady?: () => void }) {
  const player = useVideoPlayer(uri, (next) => {
    next.loop = false;
    next.timeUpdateEventInterval = 0.2;
  });
  const time = useEvent(player, "timeUpdate", { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const status = useEvent(player, "statusChange", { status: player.status });
  const ended = useRef(false);
  useEffect(() => { player.muted = muted; }, [muted, player]);
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [player, playing]);
  useEffect(() => {
    if (status?.status === "readyToPlay") onReady?.();
  }, [onReady, status?.status]);
  useEffect(() => {
    const duration = player.duration || 0;
    const current = time?.currentTime ?? 0;
    onTime?.(current, duration);
    if (duration > 0 && current >= duration - 0.25 && !ended.current) {
      ended.current = true;
      onEnd?.();
    }
  }, [onEnd, onTime, player, time?.currentTime]);
  useEffect(() => {
    const sub = player.addListener("playToEnd", () => {
      if (!ended.current) { ended.current = true; onEnd?.(); }
    });
    return () => sub.remove();
  }, [onEnd, player]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} />;
}

/**
 * One Glow, drawn the same way in the composer preview and the viewer: the living background
 * (palette bubbles behind media, or a template), the media, text, moving caption and stickers.
 */
export function GlowCanvas({ design, kind, mediaUri, size, playing = true, calm = false, mentionName, children, onVideoTime, onVideoEnd, onMediaReady, hideText = false }: {
  design: GlowDesign;
  kind: GlowKind;
  mediaUri: string | null;
  size: Size;
  playing?: boolean;
  calm?: boolean;
  mentionName?: string | null;
  children?: React.ReactNode;
  onVideoTime?: (current: number, duration: number) => void;
  onVideoEnd?: () => void;
  onMediaReady?: () => void;
  /** The composer edits the main text in place, so it hides the static copy. */
  hideText?: boolean;
}) {
  const hasMedia = kind !== "text";
  return <View style={[styles.canvas, size]}>
    <GlowBackdrop design={design} hasMedia={hasMedia} size={size} calm={calm || !playing} />
    {hasMedia && mediaUri ? <View style={styles.mediaFrame}>
      {kind === "video"
        ? <GlowVideo key={mediaUri} uri={mediaUri} playing={playing} onTime={onVideoTime} onEnd={onVideoEnd} onReady={onMediaReady} />
        : <Image source={{ uri: mediaUri }} style={StyleSheet.absoluteFill} contentFit="contain" transition={260} onLoad={onMediaReady} />}
    </View> : null}
    {!hasMedia && !hideText && design.text.trim() ? <View pointerEvents="none" style={styles.textCenter}>
      <GlowStyledText text={design.text} font={design.font} color={design.textColor} align={design.align} size={design.text.length > 140 ? 24 : design.text.length > 60 ? 30 : 38} />
    </View> : null}
    <GlowStickerLayer stickers={design.stickers} size={size} />
    <GlowCaption text={design.caption} animation={design.captionAnimation} color={design.captionColor} position={design.captionPosition} font={hasMedia ? design.font : "classic"} playing={playing} />
    {mentionName || design.link ? <View pointerEvents="none" style={styles.chips}>
      {mentionName ? <View style={styles.chip}><Ionicons name="at" size={13} color="#FFFFFF" /><Text style={styles.chipText}>{mentionName}</Text></View> : null}
      {design.link ? <View style={styles.chip}><Ionicons name="link" size={13} color="#FFFFFF" /><Text numberOfLines={1} style={styles.chipText}>{linkHost(design.link)}</Text></View> : null}
    </View> : null}
    {children}
  </View>;
}

export function linkHost(link: string) {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return t("glows.link");
  }
}

const styles = StyleSheet.create({
  canvas: { overflow: "hidden", backgroundColor: "#05060F", direction: "ltr" },
  mediaFrame: { position: "absolute", left: 0, right: 0, top: "8%", bottom: "8%" },
  textCenter: { ...StyleSheet.absoluteFill, justifyContent: "center", paddingHorizontal: 28 },
  chips: { position: "absolute", left: 16, right: 16, bottom: "8.5%", flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.18)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.4)", maxWidth: 220 },
  chipText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
});
