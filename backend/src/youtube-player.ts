/** Official YouTube IFrame player page served over HTTPS so embeds get a real Referer. */

const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;
const MAX_START_SECONDS = 86_400;

export function sanitizeYoutubeVideoId(raw: unknown): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  return VIDEO_ID.test(value) ? value : null;
}

export function sanitizeYoutubeStartSeconds(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_START_SECONDS, Math.floor(n));
}

export function youtubePlayerOrigin(publicOrigin: string | null | undefined, fallbackHost: string, protocol: string): string {
  const fromEnv = (publicOrigin ?? "").trim().replace(/\/$/, "");
  if (/^https?:\/\//i.test(fromEnv)) return fromEnv;
  const host = fallbackHost.trim() || "api.sophia-build.com";
  const proto = protocol === "http" ? "http" : "https";
  return `${proto}://${host}`;
}

export function youtubePlayerHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Content-Security-Policy": [
      "default-src 'none'",
      "script-src 'unsafe-inline' https://www.youtube.com https://s.ytimg.com",
      "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
      "style-src 'unsafe-inline'",
      "img-src https://i.ytimg.com https://i9.ytimg.com data:",
      "connect-src https://www.youtube.com https://www.youtube-nocookie.com",
      "media-src https://www.youtube.com https://www.youtube-nocookie.com blob:",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; "),
    "Permissions-Policy": "autoplay=*, encrypted-media=*, fullscreen=*",
  };
}

export function youtubePlayerHtml(videoId: string, origin: string, startSeconds?: number): string {
  const id = sanitizeYoutubeVideoId(videoId) ?? "";
  const safeOrigin = origin.replace(/"/g, "");
  const startSec = sanitizeYoutubeStartSeconds(startSeconds);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<link rel="preconnect" href="https://www.youtube.com" crossorigin />
<link rel="preconnect" href="https://s.ytimg.com" crossorigin />
<link rel="preconnect" href="https://i.ytimg.com" crossorigin />
<link rel="preconnect" href="https://www.google.com" crossorigin />
<link rel="dns-prefetch" href="https://www.youtube.com" />
<link rel="dns-prefetch" href="https://s.ytimg.com" />
<style>html,body,#player{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}</style>
</head>
<body>
<div id="player"></div>
<script>
var player;
var currentVideoId = ${JSON.stringify(id)};
var origin = ${JSON.stringify(safeOrigin)};
var startSec = ${startSec};
var tickTimer = null;
var lastRate = 1;
function post(payload){
  var raw = JSON.stringify(payload);
  try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(raw); } catch (e) {}
  try { if (window.parent && window.parent !== window) window.parent.postMessage(raw, "*"); } catch (e) {}
}
function safeState(){
  try { return player && typeof player.getPlayerState === "function" ? player.getPlayerState() : -1; } catch (e) { return -1; }
}
function safeTime(){
  try { return player && typeof player.getCurrentTime === "function" ? (player.getCurrentTime() || 0) : 0; } catch (e) { return 0; }
}
function safeDuration(){
  try { return player && typeof player.getDuration === "function" ? (player.getDuration() || 0) : 0; } catch (e) { return 0; }
}
function scheduleTick(){
  if (tickTimer) clearTimeout(tickTimer);
  var st = safeState();
  var delay = st === 1 ? 400 : 1000;
  tickTimer = setTimeout(function(){
    if (player && player.getCurrentTime) {
      post({ type: "tick", time: safeTime(), duration: safeDuration(), state: safeState() });
    }
    scheduleTick();
  }, delay);
}
function performSeek(seconds, allowSeekAhead, resume){
  if (!player) return;
  var sec = Math.max(0, Number(seconds) || 0);
  var st = safeState();
  if ((st === -1 || st === 5) && resume && typeof player.loadVideoById === "function" && currentVideoId) {
    player.loadVideoById({ videoId: currentVideoId, startSeconds: sec });
    return;
  }
  if (typeof player.seekTo === "function") {
    player.seekTo(sec, allowSeekAhead !== false);
  }
  // Never call playVideo() while already buffering (3) or playing (1); doing so
  // cancels in-flight buffering on long-offset seeks.
  if (resume && allowSeekAhead !== false && (st === 2 || st === 0) && typeof player.playVideo === "function") {
    player.playVideo();
  }
}
function performRecover(mode, seconds, resume){
  if (!player) return;
  var sec = Math.max(0, Number(seconds) || safeTime() || 0);
  if (mode === "load" && typeof player.loadVideoById === "function" && currentVideoId) {
    player.loadVideoById({ videoId: currentVideoId, startSeconds: sec });
    return;
  }
  if (mode === "cue" && typeof player.cueVideoById === "function" && currentVideoId) {
    player.cueVideoById({ videoId: currentVideoId, startSeconds: sec });
    if (resume && typeof player.playVideo === "function") {
      setTimeout(function(){ try { player.playVideo(); } catch (e) {} }, 120);
    }
    return;
  }
  if (typeof player.seekTo === "function") {
    player.seekTo(sec, true);
  }
  var st = safeState();
  if (resume && (st === 2 || st === 5 || st === -1 || st === 0) && typeof player.playVideo === "function") {
    player.playVideo();
  }
}
function onYouTubeIframeAPIReady(){
  var vars = {
    playsinline: 1,
    enablejsapi: 1,
    rel: 0,
    modestbranding: 1,
    // Native YouTube controls (including native CC/subtitles toggle; cc_load_policy left optional)
    controls: 1,
    fs: 0,
    origin: origin,
    widget_referrer: origin
  };
  if (startSec > 0) vars.start = startSec;
  player = new YT.Player("player", {
    width: "100%",
    height: "100%",
    videoId: currentVideoId,
    playerVars: vars,
    events: {
      onReady: function(){
        post({ type: "ready", duration: safeDuration() });
        scheduleTick();
      },
      onStateChange: function(event){
        post({ type: "state", state: event.data, time: safeTime(), duration: safeDuration() });
        scheduleTick();
      },
      onError: function(event){ post({ type: "error", code: event.data }); }
    }
  });
}
function handle(raw){
  try {
    var msg = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!player || !msg) return;
    if (msg.type === "play") player.playVideo();
    if (msg.type === "pause") player.pauseVideo();
    if (msg.type === "seek") performSeek(msg.seconds || 0, msg.allowSeekAhead !== false, msg.resume !== false);
    if (msg.type === "recover") performRecover(msg.mode || "nudge", msg.seconds, msg.resume !== false);
    if (msg.type === "rate" && typeof msg.rate === "number" && player.setPlaybackRate) {
      var nextRate = Number(msg.rate) || 1;
      if (Math.abs(nextRate - lastRate) > 0.005) {
        lastRate = nextRate;
        player.setPlaybackRate(nextRate);
      }
    }
  } catch (e) {}
}
document.addEventListener("message", function(e){ handle(e.data); });
window.addEventListener("message", function(e){ handle(e.data); });
window.sophiaYt = { handle: handle, performSeek: performSeek, performRecover: performRecover };
</script>
<script async src="https://www.youtube.com/iframe_api"></script>
</body>
</html>`;
}
