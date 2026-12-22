/**
 * Official YouTube IFrame embed loaded from our HTTPS player page.
 * Inline HTML without a real origin caused embed errors 152/153.
 */
import React, { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { API_URL } from "./api";

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };
type WebViewMessageEvent = { nativeEvent: { data: string } };

export type YoutubeEmbedHandle = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
};

export const YOUTUBE_SKIP_ERRORS = new Set([101, 150, 152, 153]);

export function youtubePlayerUri(videoId: string) {
  return `${API_URL}/yt-player?v=${encodeURIComponent(videoId.replace(/[^a-zA-Z0-9_-]/g, ""))}`;
}

export function YoutubeEmbedPlayer({
  videoId,
  playing,
  seekTo,
  onTick,
  onEnded,
  onError,
}: {
  videoId: string;
  playing: boolean;
  seekTo?: number | null;
  onTick?: (time: number, duration: number, playing: boolean) => void;
  onEnded?: () => void;
  onError?: (code: number) => void;
}) {
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const uri = youtubePlayerUri(videoId);

  function command(payload: Record<string, unknown>) {
    if (!ready.current) return;
    ref.current?.injectJavaScript(`window.sophiaYt && window.sophiaYt.handle(${JSON.stringify(JSON.stringify(payload))}); true;`);
  }

  useEffect(() => {
    ready.current = false;
  }, [videoId]);

  useEffect(() => {
    command({ type: playing ? "play" : "pause" });
  }, [playing, videoId]);

  useEffect(() => {
    if (typeof seekTo !== "number") return;
    command({ type: "seek", seconds: seekTo });
  }, [seekTo, videoId]);

  function onMessage(event: WebViewMessageEvent) {
    try {
      const payload = JSON.parse(event.nativeEvent.data) as { type?: string; time?: number; duration?: number; state?: number; code?: number };
      if (payload.type === "ready") {
        ready.current = true;
        command({ type: playing ? "play" : "pause" });
      }
      if (payload.type === "error") {
        onError?.(payload.code ?? 152);
        return;
      }
      if (payload.type === "tick" || payload.type === "state" || payload.type === "ready") {
        onTick?.(payload.time ?? 0, payload.duration ?? 0, payload.state === 1);
        if (payload.state === 0) onEnded?.();
      }
    } catch { /* ignore malformed player messages */ }
  }

  return (
    <View style={styles.wrap}>
      <NativeWebView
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
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000", borderRadius: 16, overflow: "hidden" },
  web: { flex: 1, backgroundColor: "#000" },
});
