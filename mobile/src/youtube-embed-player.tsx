/**
 * Official YouTube IFrame embed loaded from our HTTPS player page.
 * - Exposes an imperative handle (play, pause, seek, reload, setRate, setCaptions, setCaptionTrack)
 * - Memoizes source so 400ms ticks never trigger WebView reloads
 * - Resumes at the last known timestamp on any transient reload (never restarts from 0:00)
 * - Fires onEnded only once on genuine state=0 near the true end of the video
 * - Intercepts YouTube logo/title/sign-in taps and opens them externally via Linking
 */
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { API_URL } from "./api";
import {
  classifyYoutubeError,
  classifyYoutubeNavigation,
  DEFAULT_YOUTUBE_RATES,
  externalYoutubeUrl,
  resumeSecondsOnReload,
  shouldAcceptYoutubeEnded,
  shouldIgnoreStaleTickAfterSeek,
  YOUTUBE_EMBED_BLOCKED_ERRORS,
  YOUTUBE_SKIP_ERRORS,
  youtubeStateToPlaying,
} from "./player/youtube-state";

export {
  classifyYoutubeError,
  classifyYoutubeNavigation,
  DEFAULT_YOUTUBE_RATES,
  resumeSecondsOnReload,
  shouldAcceptYoutubeEnded,
  shouldIgnoreStaleTickAfterSeek,
  YOUTUBE_EMBED_BLOCKED_ERRORS,
  YOUTUBE_SKIP_ERRORS,
  youtubeStateToPlaying,
};

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void; reload?: () => void };
type WebViewMessageEvent = { nativeEvent: { data: string } };

export type CaptionTrack = {
  languageCode: string;
  displayName: string;
};

export type YoutubeMeta = {
  rates: number[];
  rate: number;
  captionsEnabled: boolean;
  captionTracks: CaptionTrack[];
  activeCaptionCode: string | null;
};

export type YoutubeEmbedHandle = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number, allowSeekAhead?: boolean) => void;
  reload: () => void;
  setRate: (rate: number) => void;
  setCaptions: (enabled: boolean, languageCode?: string) => void;
  queryMeta: () => void;
};

const MAX_TRANSIENT_RETRIES = 2;
const COMMAND_GRACE_MS = 900;
const SEEK_GRACE_MS = 1500;

export function youtubePlayerUri(videoId: string) {
  return `${API_URL}/yt-player?v=${encodeURIComponent(videoId.replace(/[^a-zA-Z0-9_-]/g, ""))}`;
}

/**
 * Injected helper that extends /yt-player's global `player` with playback rate,
 * captions (CC) toggle, and tracklist introspection without requiring a server redeploy.
 */
const EXTEND_YT_BRIDGE_JS = `(function(){
  if (window.__sophiaYtExt) return true;
  window.__sophiaYtExt = {
    post: function(payload){
      try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(payload)); } catch(e){}
    },
    readMeta: function(captionsEnabled, activeCode){
      try {
        var p = window.player;
        if (!p) return;
        var rates = (typeof p.getAvailablePlaybackRates === "function" ? p.getAvailablePlaybackRates() : null) || [0.5, 0.75, 1, 1.25, 1.5, 2];
        var rate = typeof p.getPlaybackRate === "function" ? (p.getPlaybackRate() || 1) : 1;
        var rawTracks = [];
        try {
          if (typeof p.getOption === "function") {
            rawTracks = p.getOption("captions", "tracklist") || [];
          }
        } catch(e){}
        var tracks = [];
        for (var i = 0; i < rawTracks.length; i++) {
          var row = rawTracks[i] || {};
          var code = row.languageCode || row.language_code || "";
          var name = row.displayName || row.languageName || code;
          if (code) tracks.push({ languageCode: String(code), displayName: String(name) });
        }
        window.__sophiaYtExt.post({
          type: "meta",
          rates: rates,
          rate: rate,
          captionsEnabled: Boolean(captionsEnabled),
          captionTracks: tracks,
          activeCaptionCode: activeCode || (tracks[0] ? tracks[0].languageCode : null)
        });
      } catch(e){}
    },
    seek: function(seconds, allowSeekAhead, resumeIfPlaying){
      try {
        var p = window.player;
        if (!p || typeof p.seekTo !== "function") return;
        p.seekTo(Math.max(0, Number(seconds) || 0), allowSeekAhead !== false);
        // Only restart playback if the seek actually left the player paused or cued.
        // Calling playVideo() on an already playing/buffering player causes extra churn after seeks.
        if (resumeIfPlaying && allowSeekAhead !== false && typeof p.playVideo === "function") {
          var st = typeof p.getPlayerState === "function" ? p.getPlayerState() : 1;
          if (st === 2 || st === 5 || st === -1) p.playVideo();
        }
      } catch(e){}
    },
    setRate: function(rate){
      try {
        var p = window.player;
        if (p && typeof p.setPlaybackRate === "function") p.setPlaybackRate(Number(rate) || 1);
        window.__sophiaYtExt.readMeta(window.__sophiaCcOn, window.__sophiaCcCode);
      } catch(e){}
    },
    setCaptions: function(enabled, langCode){
      try {
        var p = window.player;
        if (!p) return;
        window.__sophiaCcOn = Boolean(enabled);
        if (enabled) {
          if (typeof p.loadModule === "function") p.loadModule("captions");
          var applyTrack = function(){
            try {
              var list = (typeof p.getOption === "function" ? p.getOption("captions", "tracklist") : null) || [];
              var chosen = null;
              if (langCode && list.length) {
                for (var i = 0; i < list.length; i++) {
                  if ((list[i].languageCode || list[i].language_code) === langCode) { chosen = list[i]; break; }
                }
              }
              if (!chosen && list.length) chosen = list[0];
              if (chosen && typeof p.setOption === "function") {
                p.setOption("captions", "track", chosen);
                window.__sophiaCcCode = chosen.languageCode || chosen.language_code || null;
              } else if (typeof p.setOption === "function") {
                p.setOption("captions", "reload", true);
              }
            } catch(e){}
            window.__sophiaYtExt.readMeta(true, window.__sophiaCcCode);
          };
          applyTrack();
          setTimeout(applyTrack, 450);
        } else {
          window.__sophiaCcCode = null;
          if (typeof p.setOption === "function") p.setOption("captions", "track", {});
          if (typeof p.unloadModule === "function") p.unloadModule("captions");
          window.__sophiaYtExt.readMeta(false, null);
        }
      } catch(e){}
    }
  };
  return true;
})(); true;`;

export const YoutubeEmbedPlayer = forwardRef<YoutubeEmbedHandle, {
  videoId: string;
  playing: boolean;
  seekTo?: number | null;
  fullscreen?: boolean;
  onTick?: (time: number, duration: number, playing: boolean | null, state?: number) => void;
  onEnded?: () => void;
  onError?: (code: number) => void;
  onMeta?: (meta: YoutubeMeta) => void;
  onExternalOpen?: () => void;
}>(function YoutubeEmbedPlayer({
  videoId,
  playing,
  seekTo,
  fullscreen = false,
  onTick,
  onEnded,
  onError,
  onMeta,
  onExternalOpen,
}, forwardedRef) {
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const desiredPlaying = useRef(playing);
  const lastReportedPlaying = useRef<boolean | null>(null);
  const lastTimeSec = useRef(0);
  const lastDurationSec = useRef(0);
  const endedFired = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const seekTargetSec = useRef<number | null>(null);
  const seekGraceUntil = useRef(0);
  const commandGraceUntil = useRef(0);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const metaQueried = useRef(false);

  const uri = youtubePlayerUri(videoId);
  const source = useMemo(() => ({ uri, headers: { Referer: `${API_URL}/` } }), [uri]);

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

  function injectExt(call: string) {
    if (!ready.current || !ref.current) return;
    ref.current.injectJavaScript(`${EXTEND_YT_BRIDGE_JS}
${call}; true;`);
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

  function triggerSeek(seconds: number, allowSeekAhead = true) {
    const safeSec = Math.max(0, seconds);
    if (safeSec <= 1) endedFired.current = false;
    lastTimeSec.current = safeSec;
    seekTargetSec.current = safeSec;
    seekGraceUntil.current = Date.now() + SEEK_GRACE_MS;
    if (!ready.current) {
      pendingSeek.current = safeSec;
      return;
    }
    pendingSeek.current = null;
    injectExt(`window.__sophiaYtExt && window.__sophiaYtExt.seek(${safeSec}, ${Boolean(allowSeekAhead)}, ${Boolean(desiredPlaying.current)})`);
  }

  function triggerReload() {
    clearRetryTimer();
    const resumeAt = resumeSecondsOnReload(lastTimeSec.current, lastDurationSec.current);
    if (resumeAt !== null) pendingSeek.current = resumeAt;
    ready.current = false;
    lastReportedPlaying.current = null;
    setReloadKey((k) => k + 1);
  }

  function triggerRate(rate: number) {
    injectExt(`window.__sophiaYtExt && window.__sophiaYtExt.setRate(${Number(rate) || 1})`);
  }

  function triggerCaptions(enabled: boolean, languageCode?: string) {
    injectExt(`window.__sophiaYtExt && window.__sophiaYtExt.setCaptions(${Boolean(enabled)}, ${JSON.stringify(languageCode ?? null)})`);
  }

  function triggerQueryMeta() {
    injectExt(`window.__sophiaYtExt && window.__sophiaYtExt.readMeta(window.__sophiaCcOn, window.__sophiaCcCode)`);
  }

  useImperativeHandle(forwardedRef, () => ({
    play: triggerPlay,
    pause: triggerPause,
    seek: triggerSeek,
    reload: triggerReload,
    setRate: triggerRate,
    setCaptions: triggerCaptions,
    queryMeta: triggerQueryMeta,
  }), []);

  useEffect(() => {
    clearRetryTimer();
    ready.current = false;
    retries.current = 0;
    lastReportedPlaying.current = null;
    lastTimeSec.current = 0;
    lastDurationSec.current = 0;
    metaQueried.current = false;
    endedFired.current = false;
    seekTargetSec.current = null;
    seekGraceUntil.current = 0;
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
      const resumeAt = resumeSecondsOnReload(lastTimeSec.current, lastDurationSec.current);
      if (resumeAt !== null) pendingSeek.current = resumeAt;
      clearRetryTimer();
      retryTimer.current = setTimeout(() => {
        ready.current = false;
        setReloadKey((k) => k + 1);
      }, 650 * retries.current);
      return;
    }
    onError?.(code);
  }

  function openExternally(url: string) {
    const target = externalYoutubeUrl(url, videoId);
    onExternalOpen?.();
    void Linking.openURL(target).catch(() => {
      void Linking.openURL(externalYoutubeUrl("", videoId)).catch(() => undefined);
    });
  }

  function onMessage(event: WebViewMessageEvent) {
    try {
      const payload = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        time?: number;
        duration?: number;
        state?: number;
        code?: number;
        rates?: number[];
        rate?: number;
        captionsEnabled?: boolean;
        captionTracks?: CaptionTrack[];
        activeCaptionCode?: string | null;
      };
      if (payload.type === "meta") {
        onMeta?.({
          rates: Array.isArray(payload.rates) && payload.rates.length ? payload.rates : DEFAULT_YOUTUBE_RATES,
          rate: typeof payload.rate === "number" && payload.rate > 0 ? payload.rate : 1,
          captionsEnabled: Boolean(payload.captionsEnabled),
          captionTracks: Array.isArray(payload.captionTracks) ? payload.captionTracks : [],
          activeCaptionCode: payload.activeCaptionCode ?? null,
        });
        return;
      }
      if (payload.type === "ready") {
        ready.current = true;
        if (typeof payload.duration === "number" && payload.duration > 0) {
          lastDurationSec.current = payload.duration;
        }
        if (typeof pendingSeek.current === "number") {
          const seconds = pendingSeek.current;
          pendingSeek.current = null;
          seekTargetSec.current = seconds;
          seekGraceUntil.current = Date.now() + SEEK_GRACE_MS;
          injectExt(`window.__sophiaYtExt && window.__sophiaYtExt.seek(${seconds}, true, ${Boolean(desiredPlaying.current)})`);
        }
        commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
        sendCommand({ type: desiredPlaying.current ? "play" : "pause" });
        triggerQueryMeta();
        onTick?.(lastTimeSec.current, payload.duration ?? lastDurationSec.current, null);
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
        const rawTime = typeof payload.time === "number" && Number.isFinite(payload.time) ? payload.time : lastTimeSec.current;
        const duration = typeof payload.duration === "number" && payload.duration > 0 ? payload.duration : lastDurationSec.current;
        const now = Date.now();
        const ignoreStale = shouldIgnoreStaleTickAfterSeek(rawTime, seekTargetSec.current, now, seekGraceUntil.current);
        if (!ignoreStale && seekTargetSec.current !== null && Math.abs(rawTime - seekTargetSec.current) <= 3) {
          seekTargetSec.current = null;
          seekGraceUntil.current = 0;
        }
        const time = ignoreStale && seekTargetSec.current !== null ? seekTargetSec.current : rawTime;
        if (!ignoreStale && time > 0) lastTimeSec.current = time;
        if (duration > 0) lastDurationSec.current = duration;

        const mapped = youtubeStateToPlaying(payload.state);
        if (mapped === true) {
          endedFired.current = false;
          clearRetryTimer();
          // Read captions/rates once per video, not on every return to "playing"
          // (e.g. after each seek's buffering), to avoid extra bridge traffic.
          if (payload.type === "state" && !metaQueried.current) {
            metaQueried.current = true;
            triggerQueryMeta();
          }
        }
        let reportedPlaying = mapped;
        if (mapped !== null) {
          if (Date.now() < commandGraceUntil.current && mapped !== desiredPlaying.current) {
            reportedPlaying = null;
          } else {
            lastReportedPlaying.current = mapped;
          }
        }
        onTick?.(time, duration, reportedPlaying, typeof payload.state === "number" ? payload.state : undefined);
        if (payload.type === "state" && payload.state === 0 && !endedFired.current && shouldAcceptYoutubeEnded(time, duration)) {
          endedFired.current = true;
          onEnded?.();
        }
      }
    } catch { /* ignore malformed player messages */ }
  }

  return (
    <View style={[styles.wrap, fullscreen ? styles.wrapFullscreen : null]}>
      <NativeWebView
        key={`${videoId}-${reloadKey}`}
        ref={ref}
        originWhitelist={["*"]}
        source={source}
        style={styles.web}
        androidLayerType="hardware"
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows
        userAgent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36"
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(request: { url?: string }) => {
          const nextUrl = request?.url ?? "";
          if (classifyYoutubeNavigation(nextUrl, API_URL) === "external") {
            openExternally(nextUrl);
            return false;
          }
          return true;
        }}
        onOpenWindow={(event: { nativeEvent?: { targetUrl?: string } }) => {
          const targetUrl = event?.nativeEvent?.targetUrl ?? "";
          openExternally(targetUrl);
        }}
        onError={() => {
          // Only retry if the /yt-player page itself failed to initialize.
          // Subresource errors during active playback must never reload the video from 0.
          if (!ready.current) scheduleTransientRetry(5);
        }}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000", borderRadius: 16, overflow: "hidden" },
  wrapFullscreen: { flex: 1, width: "100%", height: "100%", aspectRatio: undefined, borderRadius: 0 },
  web: { flex: 1, backgroundColor: "#000" },
});
