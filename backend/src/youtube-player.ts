/** Official YouTube IFrame player page served over HTTPS so embeds get a real Referer. */

const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;

export function sanitizeYoutubeVideoId(raw: unknown): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  return VIDEO_ID.test(value) ? value : null;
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

export function youtubePlayerHtml(videoId: string, origin: string): string {
  const id = sanitizeYoutubeVideoId(videoId) ?? "";
  const safeOrigin = origin.replace(/"/g, "");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<style>html,body,#player{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}</style>
</head>
<body>
<div id="player"></div>
<script>
var player;
var origin = ${JSON.stringify(safeOrigin)};
function post(payload){
  var raw = JSON.stringify(payload);
  try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(raw); } catch (e) {}
  try { if (window.parent && window.parent !== window) window.parent.postMessage(raw, "*"); } catch (e) {}
}
function onYouTubeIframeAPIReady(){
  player = new YT.Player("player", {
    width: "100%",
    height: "100%",
    videoId: ${JSON.stringify(id)},
    playerVars: {
      playsinline: 1,
      enablejsapi: 1,
      rel: 0,
      modestbranding: 1,
      // Native YouTube controls (including native CC/subtitles toggle; cc_load_policy left optional)
      controls: 1,
      fs: 0,
      origin: origin,
      widget_referrer: origin
    },
    events: {
      onReady: function(){ post({ type: "ready", duration: player.getDuration() }); },
      onStateChange: function(event){ post({ type: "state", state: event.data, time: player.getCurrentTime(), duration: player.getDuration() }); },
      onError: function(event){ post({ type: "error", code: event.data }); }
    }
  });
  setInterval(function(){
    if (!player || !player.getCurrentTime) return;
    post({ type: "tick", time: player.getCurrentTime(), duration: player.getDuration(), state: player.getPlayerState() });
  }, 400);
}
function handle(raw){
  try {
    var msg = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!player || !msg) return;
    if (msg.type === "play") player.playVideo();
    if (msg.type === "pause") player.pauseVideo();
    if (msg.type === "seek") player.seekTo(msg.seconds || 0, true);
    if (msg.type === "rate" && typeof msg.rate === "number" && player.setPlaybackRate) player.setPlaybackRate(msg.rate);
  } catch (e) {}
}
document.addEventListener("message", function(e){ handle(e.data); });
window.addEventListener("message", function(e){ handle(e.data); });
window.sophiaYt = { handle: handle };
</script>
<script src="https://www.youtube.com/iframe_api"></script>
</body>
</html>`;
}
