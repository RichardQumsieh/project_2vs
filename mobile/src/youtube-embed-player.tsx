/**
 * Official YouTube IFrame embed player hosted in react-native-webview.
 * Playback stays on screen; the embed is never used as background-only audio.
 */
import React, { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };
type WebViewMessageEvent = { nativeEvent: { data: string } };

export type YoutubeEmbedHandle = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
};

function playerHtml(videoId: string) {
  const id = videoId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body,#player{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}</style></head>
<body><div id="player"></div>
<script>
var player;
function post(payload){ if(window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(payload)); }
function onYouTubeIframeAPIReady(){
  player = new YT.Player("player", {
    width: "100%", height: "100%", videoId: ${JSON.stringify(id)},
    playerVars: { playsinline: 1, rel: 0, modestbranding: 1, controls: 1, fs: 0 },
    events: {
      onReady: function(){ post({ type: "ready", duration: player.getDuration() }); },
      onStateChange: function(event){ post({ type: "state", state: event.data, time: player.getCurrentTime(), duration: player.getDuration() }); }
    }
  });
  setInterval(function(){
    if (!player || !player.getCurrentTime) return;
    post({ type: "tick", time: player.getCurrentTime(), duration: player.getDuration(), state: player.getPlayerState() });
  }, 400);
}
function handle(raw){
  try {
    var msg = JSON.parse(raw);
    if (!player) return;
    if (msg.type === "play") player.playVideo();
    if (msg.type === "pause") player.pauseVideo();
    if (msg.type === "seek") player.seekTo(msg.seconds || 0, true);
  } catch (e) {}
}
document.addEventListener("message", function(e){ handle(e.data); });
window.addEventListener("message", function(e){ handle(e.data); });
</script>
<script src="https://www.youtube.com/iframe_api"></script>
</body></html>`;
}

export function YoutubeEmbedPlayer({
  videoId,
  playing,
  seekTo,
  onTick,
  onEnded,
}: {
  videoId: string;
  playing: boolean;
  seekTo?: number | null;
  onTick?: (time: number, duration: number, playing: boolean) => void;
  onEnded?: () => void;
}) {
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const html = useMemo(() => playerHtml(videoId), [videoId]);

  function command(payload: Record<string, unknown>) {
    if (!ready.current) return;
    ref.current?.injectJavaScript(`handle(${JSON.stringify(JSON.stringify(payload))}); true;`);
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
      const payload = JSON.parse(event.nativeEvent.data) as { type?: string; time?: number; duration?: number; state?: number };
      if (payload.type === "ready") {
        ready.current = true;
        command({ type: playing ? "play" : "pause" });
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
        source={{ html, baseUrl: "https://www.youtube.com" }}
        style={styles.web}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        onMessage={onMessage}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000", borderRadius: 16, overflow: "hidden" },
  web: { flex: 1, backgroundColor: "#000" },
});
