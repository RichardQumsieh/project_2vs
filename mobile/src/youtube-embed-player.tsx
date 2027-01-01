/**
 * Official YouTube IFrame embed loaded from our HTTPS player page.
 * - Exposes an imperative handle (play, pause, seek, reload, setRate, setCaptions, queryMeta)
 * - Memoizes source so ticks never trigger WebView reloads
 * - Single authoritative seek path with debounce and seek-in-flight state (prevents seek storms)
 * - Escalating stall recovery ladder (wait -> nudge seek -> in-place loadVideoById -> reload with ?start=)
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
  createYoutubeSeekState,
  DEFAULT_YOUTUBE_RATES,
  externalYoutubeUrl,
  isFatalYoutubeError,
  planStallRecovery,
  planYoutubeSeek,
  resumeSecondsOnReload,
  settleYoutubeSeek,
  shouldAcceptYoutubeEnded,
  shouldIgnoreStaleTickAfterSeek,
  YOUTUBE_EMBED_BLOCKED_ERRORS,
  YOUTUBE_FATAL_ERRORS,
  YOUTUBE_SEEK_DEBOUNCE_MS,
  YOUTUBE_SEEK_GRACE_MS,
  YOUTUBE_SKIP_ERRORS,
  youtubeStateToPlaying,
  type YoutubeSeekState,
} from "./player/youtube-state";

export {
  classifyYoutubeError,
  classifyYoutubeNavigation,
  DEFAULT_YOUTUBE_RATES,
  isFatalYoutubeError,
  resumeSecondsOnReload,
  shouldAcceptYoutubeEnded,
  shouldIgnoreStaleTickAfterSeek,
  YOUTUBE_EMBED_BLOCKED_ERRORS,
  YOUTUBE_FATAL_ERRORS,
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

export type YoutubeSeekOptions = {
  /** True for user-initiated scrubs/jumps; false for background sync corrections. */
  explicit?: boolean;
};

export type YoutubeEmbedHandle = {
  play: () => void;
  pause: () => void;
  seek: (seconds: number, allowSeekAhead?: boolean, options?: YoutubeSeekOptions) => void;
  reload: () => void;
  setRate: (rate: number, options?: { silent?: boolean }) => void;
  setCaptions: (enabled: boolean, languageCode?: string) => void;
  queryMeta: () => void;
};

const MAX_TRANSIENT_RETRIES = 2;
const COMMAND_GRACE_MS = 900;
const STALL_CHECK_INTERVAL_MS = 1500;

export function youtubePlayerUri(videoId: string, startSeconds?: number) {
  const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, "");
  const start = typeof startSeconds === "number" && Number.isFinite(startSeconds) && startSeconds > 1
    ? Math.floor(startSeconds)
    : 0;
  return start > 0
    ? `${API_URL}/yt-player?v=${encodeURIComponent(safeId)}&start=${start}`
    : `${API_URL}/yt-player?v=${encodeURIComponent(safeId)}`;
}

/**
 * Injected helper that extends /yt-player's global `player` with authoritative seek,
 * in-place stall recovery (loadVideoById/cueVideoById), playback rate, and captions
 * introspection — works even before a backend redeploy.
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
    seek: function(seconds, allowSeekAhead, resumeIfPlaying, videoId){
      try {
        var p = window.player;
        if (!p) return;
        var sec = Math.max(0, Number(seconds) || 0);
        var st = typeof p.getPlayerState === "function" ? p.getPlayerState() : 1;
        // On an unstarted (-1) or cued (5) player, loadVideoById at startSeconds is far
        // more reliable for long-offset seeks than seekTo + playVideo back-to-back.
        if ((st === -1 || st === 5) && resumeIfPlaying && allowSeekAhead !== false && videoId && typeof p.loadVideoById === "function") {
          p.loadVideoById({ videoId: String(videoId), startSeconds: sec });
          return;
        }
        if (typeof p.seekTo === "function") {
          p.seekTo(sec, allowSeekAhead !== false);
        }
        // Only restart playback if paused (2) or ended (0). Never call playVideo() while
        // buffering (3) or already playing (1), which causes churn on long-offset seeks.
        if (resumeIfPlaying && allowSeekAhead !== false && (st === 2 || st === 0) && typeof p.playVideo === "function") {
          p.playVideo();
        }
      } catch(e){}
    },
    recover: function(mode, seconds, videoId, resumeIfPlaying){
      try {
        var p = window.player;
        if (!p) return;
        var sec = Math.max(0, Number(seconds) || 0);
        if (mode === "load" && videoId && typeof p.loadVideoById === "function") {
          p.loadVideoById({ videoId: String(videoId), startSeconds: sec });
          return;
        }
        if (mode === "cue" && videoId && typeof p.cueVideoById === "function") {
          p.cueVideoById({ videoId: String(videoId), startSeconds: sec });
          if (resumeIfPlaying && typeof p.playVideo === "function") {
            setTimeout(function(){ try { p.playVideo(); } catch(e){} }, 120);
          }
          return;
        }
        if (typeof p.seekTo === "function") p.seekTo(sec, true);
        var st = typeof p.getPlayerState === "function" ? p.getPlayerState() : -1;
        if (resumeIfPlaying && (st === 2 || st === 5 || st === -1 || st === 0) && typeof p.playVideo === "function") {
          p.playVideo();
        }
      } catch(e){}
    },
    setRate: function(rate, emitMeta){
      try {
        var p = window.player;
        if (p && typeof p.setPlaybackRate === "function") p.setPlaybackRate(Number(rate) || 1);
        if (emitMeta) window.__sophiaYtExt.readMeta(window.__sophiaCcOn, window.__sophiaCcCode);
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
  const lastPlayerState = useRef<number | null>(null);
  const lastTimeSec = useRef(0);
  const lastDurationSec = useRef(0);
  const endedFired = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const seekState = useRef<YoutubeSeekState>(createYoutubeSeekState());
  const seekDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandGraceUntil = useRef(0);
  const retries = useRef(0);
  const inPlaceErrorRetries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reloadState, setReloadState] = useState<{ key: number; startSec: number }>({ key: 0, startSec: 0 });
  const loadedStartSec = useRef(0);
  const metaQueried = useRef(false);
  const lastAppliedRate = useRef(1);

  // Stall recovery state
  const lastProgressAtMs = useRef(Date.now());
  const lastProgressTimeSec = useRef(0);
  const recoveryStage = useRef(0);
  const lastRecoveryAtMs = useRef(0);

  const uri = youtubePlayerUri(videoId, reloadState.startSec);
  const source = useMemo(() => ({ uri, headers: { Referer: `${API_URL}/` } }), [uri]);

  function clearRetryTimer() {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }

  function clearSeekDebounce() {
    if (seekDebounceTimer.current) {
      clearTimeout(seekDebounceTimer.current);
      seekDebounceTimer.current = null;
    }
  }

  function resetStallProgress(nowMs: number, timeSec: number) {
    lastProgressAtMs.current = nowMs;
    lastProgressTimeSec.current = timeSec;
    recoveryStage.current = 0;
    lastRecoveryAtMs.current = 0;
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

  function dispatchSeekNow(safeSec: number, allowSeekAhead: boolean) {
    pendingSeek.current = null;
    const now = Date.now();
    lastProgressAtMs.current = now;
    recoveryStage.current = 0;
    lastRecoveryAtMs.current = 0;
    injectExt(
      `window.__sophiaYtExt && window.__sophiaYtExt.seek(${safeSec}, ${Boolean(allowSeekAhead)}, ${Boolean(desiredPlaying.current)}, ${JSON.stringify(videoId)})`,
    );
  }

  function triggerPlay() {
    desiredPlaying.current = true;
    commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
    resetStallProgress(Date.now(), lastTimeSec.current);
    sendCommand({ type: "play" });
  }

  function triggerPause() {
    desiredPlaying.current = false;
    commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
    recoveryStage.current = 0;
    sendCommand({ type: "pause" });
  }

  function triggerSeek(seconds: number, allowSeekAhead = true, options?: YoutubeSeekOptions) {
    const safeSec = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const explicit = options?.explicit !== false;
    if (safeSec <= 1) endedFired.current = false;

    const now = Date.now();
    if (!ready.current) {
      lastTimeSec.current = safeSec;
      pendingSeek.current = safeSec;
      seekState.current = {
        inFlightTargetSec: safeSec,
        inFlightSinceMs: now,
        lastSeekSentAtMs: now,
        graceUntilMs: now + YOUTUBE_SEEK_GRACE_MS,
      };
      return;
    }

    const plan = planYoutubeSeek(seekState.current, {
      targetSec: safeSec,
      playerState: lastPlayerState.current,
      nowMs: now,
      explicitUserSeek: explicit,
    });
    seekState.current = plan.nextState;

    if (plan.action === "ignore") {
      return;
    }

    lastTimeSec.current = plan.targetSec;
    if (plan.action === "debounce") {
      clearSeekDebounce();
      const target = plan.targetSec;
      seekDebounceTimer.current = setTimeout(() => {
        seekDebounceTimer.current = null;
        const firedAt = Date.now();
        seekState.current = {
          inFlightTargetSec: target,
          inFlightSinceMs: firedAt,
          lastSeekSentAtMs: firedAt,
          graceUntilMs: firedAt + YOUTUBE_SEEK_GRACE_MS,
        };
        dispatchSeekNow(target, allowSeekAhead);
      }, YOUTUBE_SEEK_DEBOUNCE_MS);
      return;
    }

    clearSeekDebounce();
    dispatchSeekNow(plan.targetSec, allowSeekAhead);
  }

  function reloadWithStart(startSec: number | null) {
    clearRetryTimer();
    clearSeekDebounce();
    const safeStart = startSec !== null && Number.isFinite(startSec) && startSec > 1 ? Math.floor(startSec) : 0;
    loadedStartSec.current = safeStart;
    pendingSeek.current = safeStart > 0 ? safeStart : null;
    ready.current = false;
    lastReportedPlaying.current = null;
    lastPlayerState.current = null;
    lastAppliedRate.current = 1;
    resetStallProgress(Date.now(), safeStart);
    setReloadState((prev) => ({ key: prev.key + 1, startSec: safeStart }));
  }

  function triggerReload() {
    const resumeAt = resumeSecondsOnReload(
      seekState.current.inFlightTargetSec ?? lastTimeSec.current,
      lastDurationSec.current,
    );
    retries.current = 0;
    inPlaceErrorRetries.current = 0;
    reloadWithStart(resumeAt);
  }

  function triggerRate(rate: number, options?: { silent?: boolean }) {
    const next = Number.isFinite(rate) && rate > 0 ? Number(rate) : 1;
    if (Math.abs(next - lastAppliedRate.current) <= 0.005) return;
    lastAppliedRate.current = next;
    injectExt(`window.__sophiaYtExt && window.__sophiaYtExt.setRate(${next}, ${Boolean(!options?.silent)})`);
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
  }), [videoId]);

  useEffect(() => {
    clearRetryTimer();
    clearSeekDebounce();
    ready.current = false;
    retries.current = 0;
    inPlaceErrorRetries.current = 0;
    lastReportedPlaying.current = null;
    lastPlayerState.current = null;
    lastTimeSec.current = 0;
    lastDurationSec.current = 0;
    lastAppliedRate.current = 1;
    loadedStartSec.current = 0;
    metaQueried.current = false;
    endedFired.current = false;
    pendingSeek.current = null;
    seekState.current = createYoutubeSeekState();
    resetStallProgress(Date.now(), 0);
    setReloadState((prev) => (prev.startSec === 0 ? prev : { key: prev.key, startSec: 0 }));
    return () => {
      clearRetryTimer();
      clearSeekDebounce();
    };
  }, [videoId]);

  useEffect(() => {
    desiredPlaying.current = playing;
    if (!ready.current) return;
    if (lastReportedPlaying.current === playing) return;
    commandGraceUntil.current = Date.now() + COMMAND_GRACE_MS;
    if (playing) resetStallProgress(Date.now(), lastTimeSec.current);
    else recoveryStage.current = 0;
    sendCommand({ type: playing ? "play" : "pause" });
  }, [playing, videoId]);

  useEffect(() => {
    if (typeof seekTo !== "number") return;
    triggerSeek(seekTo, true, { explicit: true });
  }, [seekTo, videoId]);

  // Stall recovery watchdog: escalates wait -> nudge -> in-place loadVideoById -> reload -> error.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!ready.current || !desiredPlaying.current) return;
      const now = Date.now();
      const plan = planStallRecovery({
        desiredPlaying: desiredPlaying.current,
        playerState: lastPlayerState.current,
        currentTimeSec: lastTimeSec.current,
        seekTargetSec: seekState.current.inFlightTargetSec,
        lastProgressAtMs: lastProgressAtMs.current,
        lastProgressTimeSec: lastProgressTimeSec.current,
        recoveryStage: recoveryStage.current,
        lastRecoveryAtMs: lastRecoveryAtMs.current,
        nowMs: now,
      });
      if (plan.resetProgress) {
        resetStallProgress(now, lastTimeSec.current);
        return;
      }
      if (plan.action === "none") return;

      recoveryStage.current = plan.nextStage;
      lastRecoveryAtMs.current = now;
      if (plan.action === "nudge") {
        injectExt(
          `window.__sophiaYtExt && window.__sophiaYtExt.recover("nudge", ${plan.targetSec}, ${JSON.stringify(videoId)}, true)`,
        );
      } else if (plan.action === "load_in_place") {
        seekState.current = {
          inFlightTargetSec: plan.targetSec,
          inFlightSinceMs: now,
          lastSeekSentAtMs: now,
          graceUntilMs: now + YOUTUBE_SEEK_GRACE_MS,
        };
        injectExt(
          `window.__sophiaYtExt && window.__sophiaYtExt.recover("load", ${plan.targetSec}, ${JSON.stringify(videoId)}, true)`,
        );
      } else if (plan.action === "reload_webview") {
        reloadWithStart(plan.targetSec);
      } else if (plan.action === "give_up") {
        onError?.(5);
      }
    }, STALL_CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [videoId, onError]);

  function scheduleTransientRetry(code: number) {
    const resumeAt = resumeSecondsOnReload(
      seekState.current.inFlightTargetSec ?? lastTimeSec.current,
      lastDurationSec.current,
    );
    // First try an in-place loadVideoById recovery if the player is already mounted,
    // avoiding a full WebView teardown for transient HTML5 errors.
    if (ready.current && inPlaceErrorRetries.current === 0) {
      inPlaceErrorRetries.current = 1;
      const target = resumeAt ?? 0;
      const now = Date.now();
      lastRecoveryAtMs.current = now;
      lastProgressAtMs.current = now;
      injectExt(
        `window.__sophiaYtExt && window.__sophiaYtExt.recover("load", ${target}, ${JSON.stringify(videoId)}, ${Boolean(desiredPlaying.current)})`,
      );
      return;
    }
    if (retries.current < MAX_TRANSIENT_RETRIES) {
      retries.current += 1;
      clearRetryTimer();
      retryTimer.current = setTimeout(() => {
        reloadWithStart(resumeAt);
      }, 800 * retries.current);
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
        const now = Date.now();
        resetStallProgress(now, lastTimeSec.current);
        if (typeof payload.duration === "number" && payload.duration > 0) {
          lastDurationSec.current = payload.duration;
        }
        const pending = pendingSeek.current;
        pendingSeek.current = null;
        if (typeof pending === "number" && Math.abs(pending - loadedStartSec.current) > 2) {
          seekState.current = {
            inFlightTargetSec: pending,
            inFlightSinceMs: now,
            lastSeekSentAtMs: now,
            graceUntilMs: now + YOUTUBE_SEEK_GRACE_MS,
          };
          commandGraceUntil.current = now + COMMAND_GRACE_MS;
          // Single authoritative seek/load — never fire a duplicate playVideo() right after.
          injectExt(
            `window.__sophiaYtExt && window.__sophiaYtExt.seek(${pending}, true, ${Boolean(desiredPlaying.current)}, ${JSON.stringify(videoId)})`,
          );
        } else {
          commandGraceUntil.current = now + COMMAND_GRACE_MS;
          sendCommand({ type: desiredPlaying.current ? "play" : "pause" });
        }
        triggerQueryMeta();
        onTick?.(lastTimeSec.current, payload.duration ?? lastDurationSec.current, null);
        return;
      }
      if (payload.type === "error") {
        const code = typeof payload.code === "number" ? payload.code : 5;
        if (!isFatalYoutubeError(code) && classifyYoutubeError(code) === "transient") {
          scheduleTransientRetry(code);
          return;
        }
        onError?.(code);
        return;
      }
      if (payload.type === "tick" || payload.type === "state") {
        const rawTime = typeof payload.time === "number" && Number.isFinite(payload.time) ? payload.time : lastTimeSec.current;
        const duration = typeof payload.duration === "number" && payload.duration > 0 ? payload.duration : lastDurationSec.current;
        const playerState = typeof payload.state === "number" ? payload.state : lastPlayerState.current;
        if (typeof payload.state === "number") lastPlayerState.current = payload.state;

        const now = Date.now();
        const ignoreStale = shouldIgnoreStaleTickAfterSeek(
          rawTime,
          seekState.current.inFlightTargetSec,
          now,
          seekState.current.graceUntilMs,
        );
        seekState.current = settleYoutubeSeek(seekState.current, {
          tickSec: rawTime,
          playerState,
          nowMs: now,
        });

        const time = ignoreStale && seekState.current.inFlightTargetSec !== null
          ? seekState.current.inFlightTargetSec
          : rawTime;
        if (!ignoreStale && time > 0) lastTimeSec.current = time;
        if (duration > 0) lastDurationSec.current = duration;

        if (playerState === 1 && Math.abs(time - lastProgressTimeSec.current) >= 0.25) {
          resetStallProgress(now, time);
          retries.current = 0;
          inPlaceErrorRetries.current = 0;
        }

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
        key={`${videoId}-${reloadState.key}`}
        ref={ref}
        originWhitelist={["https://*", "http://*"]}
        source={source}
        style={styles.web}
        androidLayerType="hardware"
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        thirdPartyCookiesEnabled
        sharedCookiesEnabled
        mixedContentMode="never"
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows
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
