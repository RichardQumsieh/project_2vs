/**
 * Official YouTube IFrame embed loaded from our HTTPS player page.
 * Inline HTML without a real origin caused embed errors 152/153.
 * Exposes an imperative handle so every play/pause/seek control drives the same iframe.
 */
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { API_URL } from "./api";
import { classifyYoutubeError, YOUTUBE_EMBED_BLOCKED_ERRORS, YOUTUBE_SKIP_ERRORS, youtubeStateToPlaying } from "./player/youtube-state";

export { classifyYoutubeError, YOUTUBE_EMBED_BLOCKED_ERRORS, YOUTUBE_SKIP_ERRORS, youtubeStateToPlaying };

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void; reload?: () => void };
type WebViewMessageEvent = { nativeEvent: { data: string } };

export type YoutubeEmbedHandle = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  reload: () => void;
};

const MAX_TRANSIENT_RETRIES = 2;
const COMMAND_GRACE_MS = 900;

export function youtubePlayerUri(videoId: string) {
  return `${API_URL}/yt-player?v=${encodeURIComponent(videoId.replace(/[^a-zA-Z0-9_-]/g, ""))}`;
}

export const YoutubeEmbedPlayer = forwardRef<YoutubeEmbedHandle, {
  videoId: string;
  playing: boolean;
  seekTo?: number | null;
  onTick?: (time: number, duration: number, playing: boolean | null) => void;
  onEnded?: () => void;
  onError?: (code: number) => void;
}>(function YoutubeEmbedPlayer({
  videoId,
  playing,
  seekTo,
  onTick,
  onEnded,
  onError,
}, forwardedRef) {
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const desiredPlaying = useRef(playing);
  const lastReportedPlaying = useRef<boolean | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const commandGraceUntil = useRef(0);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const uri = youtubePlayerUri(videoId);

  function clearRetryTimer() {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }

  function sendCommand(payload: Record<string, unknown>) {
    if (!ready.current || !ref.current) return;
    ref.current.injectJavaScript(`window.sophiaYt && window.sophiaYt.handle(${JSON.stringify(JSON.stringify(payload))}); true;`);
  }

  function triggerPlay() {
    desiredPlaying.current = true;
    commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
    sendCommand({ type: "play" });
  }

  function triggerPause() {
    desiredPlaying.current = false;
    commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
    sendCommand({ type: "pause" });
  }

  function triggerSeek(seconds: number) {
    if (!ready.current) {
      pendingSeek.current = seconds;
      return;
    }
    pendingSeek.current = null;
    sendCommand({ type: "seek", seconds });
  }

  function triggerReload() {
    clearRetryTimer();
    ready.current = false;
    lastReportedPlaying.current = null;
    setReloadKey((k) => k + 1);
  }

  useImperativeHandle(forwardedRef, () => ({
    play: triggerPlay,
    pause: triggerPause,
    seek: triggerSeek,
    reload: triggerReload,
  }), []);

  useEffect(() => {
    clearRetryTimer();
    ready.current = false;
    retries.current = 0;
    lastReportedPlaying.current = null;
    return () => clearRetryTimer();
  }, [videoId]);

  useEffect(() => {
    desiredPlaying.current = playing;
    if (!ready.current) return;
    if (lastReportedPlaying.current === playing) return;
    commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
    sendCommand({ type: playing ? "play" : "pause" });
  }, [playing, videoId]);

  useEffect(() => {
    if (typeof seekTo !== "number") return;
    triggerSeek(seekTo);
  }, [seekTo, videoId]);

  function scheduleTransientRetry(code: number) {
    if (retries.current < MAX_TRANSIENT_RETRIES) {
      retries.current += 1;
      clearRetryTimer();
      retryTimer.current = setTimeout(() => {
        ready.current = false;
        setReloadKey((k) => k + 1);
      }, 650 * retries.current);
      return;
    }
    onError?.(code);
  }

  function onMessage(event: WebViewMessageEvent) {
    try {
      const payload = JSON.parse(event.nativeEvent.data) as { type?: string; time?: number; duration?: number; state?: number; code?: number };
      if (payload.type === "ready") {
        ready.current = true;
        if (typeof pendingSeek.current === "number") {
          const seconds = pendingSeek.current;
          pendingSeek.current = null;
          sendCommand({ type: "seek", seconds });
        }
        commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
        sendCommand({ type: desiredPlaying.current ? "play" : "pause" });
        onTick?.(0, payload.duration ?? 0, null);
        return;
      }
      if (payload.type === "error") {
        const code = typeof payload.code === "number" ? payload.code : 5;
        if (classifyYoutubeError(code) === "transient") {
          scheduleTransientRetry(code);
          return;
        }
        onError?.(code);
        return;
      }
      if (payload.type === "tick" || payload.type === "state") {
        const mapped = youtubeStateToPlaying(payload.state);
        if (mapped === true) {
          retries.current = 0;
          clearRetryTimer();
        }
        let reportedPlaying = mapped;
        if (mapped !== null) {
          if (Date.now() < commandGraceUntil.current && mapped !== desiredPlaying.current) {
            reportedPlaying = null;
          } else {
            lastReportedPlaying.current = mapped;
          }
        }
        onTick?.(payload.time ?? 0, payload.duration ?? 0, reportedPlaying);
        if (payload.state === 0) onEnded?.();
      }
    } catch { /* ignore malformed player messages */ }
  }

  return (
    <View style={styles.wrap}>
      <NativeWebView
        key={`${videoId}-${reloadKey}`}
        ref={ref}
        originWhitelist={["*"]}
        source={{ uri, headers: { Referer: `${API_URL}/` } }}
        style={styles.web}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        userAgent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36"
        onMessage={onMessage}
        onError={() => scheduleTransientRetry(5)}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000", borderRadius: 16, overflow: "hidden" },
  web: { flex: 1, backgroundColor: "#000" },
});
