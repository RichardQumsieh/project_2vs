import { useEvent } from "expo";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { GlowBackdrop } from "./glow-backdrops";
import { captionBaseSize, resolveCaptionTransform, resolveTextTransform, strokePath, strokeWidthPx, textBaseSize } from "./glow-layout";
import { GlowAnimatedText, GlowLayer, GlowStickerLayer } from "./glow-text";
import type { GlowDesign, GlowKind, GlowStroke } from "./glows-model";

type Size = { width: number; height: number };

/**
 * Plays a Glow video streamed from its signed URL (range requests), no native controls.
 * Android renders into a TextureView: the viewer is a Modal that slides, scales and rounds its
 * pages, and a SurfaceView (the default) is composited outside that window, so it showed
 * nothing. Errors and stalls are reported so the viewer never waits forever.
 */
export function GlowVideo({ uri, playing, muted = false, onTime, onEnd, onReady, onError }: { uri: string; playing: boolean; muted?: boolean; onTime?: (current: number, duration: number) => void; onEnd?: () => void; onReady?: () => void; onError?: () => void }) {
  const player = useVideoPlayer(uri, (next) => {
    next.loop = false;
    next.muted = muted;
    next.timeUpdateEventInterval = 0.1;
  });
  const time = useEvent(player, "timeUpdate", { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const status = useEvent(player, "statusChange", { status: player.status });
  const ended = useRef(false);
  const readySent = useRef(false);
  useEffect(() => { player.muted = muted; }, [muted, player]);
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [player, playing]);
  useEffect(() => {
    if (status?.status === "readyToPlay" && !readySent.current) { readySent.current = true; onReady?.(); }
    if (status?.status === "error") onError?.();
  }, [onError, onReady, status?.status]);
  useEffect(() => {
    // Some players report readiness late on slow networks: playback moving means it is ready.
    if (!readySent.current && (time?.currentTime ?? 0) > 0) { readySent.current = true; onReady?.(); }
  }, [onReady, time?.currentTime]);
  useEffect(() => {
    const duration = player.duration || 0;
    const current = time?.currentTime ?? 0;
    onTime?.(current, duration);
    if (duration > 0 && current >= duration - 0.15 && !ended.current) {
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
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} surfaceType="textureView" />;
}

/** Drawing over the Glow: vector strokes on the 0..1000 grid, drawn at this canvas size. */
export function GlowStrokes({ strokes, size }: { strokes: GlowStroke[]; size: Size }) {
  const paths = useMemo(() => strokes.map((stroke) => ({ d: strokePath(stroke.points, size), color: stroke.color, width: strokeWidthPx(stroke, size.width) })), [size, strokes]);
  if (!paths.length) return null;
  return <Svg pointerEvents="none" width={size.width} height={size.height} style={StyleSheet.absoluteFill}>
    {paths.map((path, index) => <Path key={index} d={path.d} fill="none" stroke={path.color} strokeWidth={path.width} strokeLinecap="round" strokeLinejoin="round" />)}
  </Svg>;
}

/** Multi-text layers (Canva-style) with backwards-compatible fallback to legacy text + caption. */
export function GlowTextLayers({ design, kind, size, playing }: { design: GlowDesign; kind: GlowKind; size: Size; playing: boolean }) {
  const maxWidth = size.width * 0.86;
  const layers = (design.textLayers ?? []).filter((layer) => layer.text.trim().length > 0);
  if (layers.length > 0) {
    return <>
      {layers.map((layer) => <GlowLayer key={layer.id} canvas={size} transform={{ x: layer.x, y: layer.y, scale: layer.scale, rotate: layer.rotate }}>
        <GlowAnimatedText
          text={layer.text}
          animation={layer.animation}
          font={layer.font}
          color={layer.color}
          size={kind === "text" ? textBaseSize(layer.text, size.width) : captionBaseSize(size.width)}
          align={layer.align}
          playing={playing}
          boxStyle={layer.style}
          maxWidth={maxWidth}
        />
      </GlowLayer>)}
    </>;
  }
  const hasText = kind === "text" && design.text.trim();
  return <>
    {hasText ? <GlowLayer canvas={size} transform={resolveTextTransform(design)}>
      <GlowAnimatedText text={design.text} animation={design.textAnimation ?? "none"} font={design.font} color={design.textColor} size={textBaseSize(design.text, size.width)} align={design.align} playing={playing} maxWidth={maxWidth} />
    </GlowLayer> : null}
    {design.caption.trim() ? <GlowLayer canvas={size} transform={resolveCaptionTransform(design)}>
      <GlowAnimatedText text={design.caption} animation={design.captionAnimation} font={kind === "text" ? "classic" : design.font} color={design.captionColor} size={captionBaseSize(size.width)} playing={playing} pill maxWidth={maxWidth} />
    </GlowLayer> : null}
  </>;
}

/**
 * One Glow, drawn the same way in the composer preview and the viewer: the living background
 * (palette bubbles behind media, or a template), the media, the drawing, text, moving caption
 * and stickers. The composer draws its own editable text and stickers (hideLayers).
 */
export function GlowCanvas({ design, kind, mediaUri, size, playing = true, calm = false, muted = false, children, onVideoTime, onVideoEnd, onMediaReady, onMediaError, hideLayers = false }: {
  design: GlowDesign;
  kind: GlowKind;
  mediaUri: string | null;
  size: Size;
  playing?: boolean;
  calm?: boolean;
  muted?: boolean;
  children?: React.ReactNode;
  onVideoTime?: (current: number, duration: number) => void;
  onVideoEnd?: () => void;
  onMediaReady?: () => void;
  onMediaError?: () => void;
  /** The composer edits text, caption and stickers in place, so it hides the static copies. */
  hideLayers?: boolean;
}) {
  const hasMedia = kind !== "text";
  return <View style={[styles.canvas, size]}>
    <GlowBackdrop design={design} hasMedia={hasMedia} size={size} calm={calm || !playing} />
    {hasMedia && mediaUri ? <View style={styles.mediaFrame}>
      {kind === "video"
        ? <GlowVideo key={mediaUri} uri={mediaUri} playing={playing} muted={muted} onTime={onVideoTime} onEnd={onVideoEnd} onReady={onMediaReady} onError={onMediaError} />
        : <Image source={{ uri: mediaUri }} style={StyleSheet.absoluteFill} contentFit="contain" transition={260} onLoad={onMediaReady} onError={onMediaError} />}
    </View> : null}
    <GlowStrokes strokes={design.strokes ?? []} size={size} />
    {!hideLayers ? <>
      <GlowTextLayers design={design} kind={kind} size={size} playing={playing} />
      <GlowStickerLayer stickers={design.stickers} size={size} />
    </> : null}
    {children}
  </View>;
}

const styles = StyleSheet.create({
  canvas: { overflow: "hidden", backgroundColor: "#05060F", direction: "ltr" },
  mediaFrame: { position: "absolute", left: 0, right: 0, top: "8%", bottom: "8%" },
});
