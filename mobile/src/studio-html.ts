import type { StudioFiles } from "../../frontend/lib/studio/spec";
import { sketchPreviewScript, transparentStyle, type SketchPreviewMode } from "./sketch-preview-html";
import { STUDIO_LIB_SOURCES } from "./studio-libs.generated";

/**
 * Turns a Studio bundle into one HTML document for the sandboxed WebView: local scripts, styles and
 * SVGs are inlined, a strict Content-Security-Policy is pinned at the very top (no network, no
 * frames, no forms), and the window.sophia bridge is installed before any app code runs.
 */

/** Each app gets its own https origin (nothing is ever fetched from it) so storage never mixes between apps. */
export function studioOrigin(appId: string) {
  const label = appId.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60).replace(/^-+|-+$/g, "") || "app";
  return "https://" + label + ".studio.sophia.invalid";
}

export const STUDIO_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob: mediastream:",
  "font-src data:",
  "connect-src 'none'",
  "worker-src blob:",
  "frame-src 'none'",
  "child-src blob:",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "manifest-src 'none'",
].join("; ");

/** The WebView may only show its own document; every other navigation (links, location changes, redirects) is blocked. */
export function isStudioNavigationAllowed(url: string, origin: string) {
  if (!url) return false;
  if (url === "about:blank" || url === "about:srcdoc") return true;
  if (url.startsWith("data:") || url.startsWith("blob:")) return false;
  return url === origin || url === origin + "/" || url.startsWith(origin + "/#") || url.startsWith(origin + "/?") || url.startsWith(origin + "#");
}

function escapeScript(code: string) {
  return code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

function escapeStyle(css: string) {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

function attr(tag: string, name: string) {
  const match = new RegExp("\\b" + name + "\\s*=\\s*([\"'])(.*?)\\1", "i").exec(tag);
  return match ? match[2]!.trim() : null;
}

function localPath(ref: string | null) {
  if (!ref || /^(?:[a-z]+:|\/\/|#)/i.test(ref)) return null;
  return ref.replace(/^\.\//, "").replace(/[?#].*$/, "");
}

function svgDataUrl(svg: string) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

/** Bundled runtime libraries (three.js, touch orbit controls) for <script src="sophia:NAME"><\/script>. */
export function studioLibSource(name: string): string | null {
  const key = name.toLowerCase();
  return Object.prototype.hasOwnProperty.call(STUDIO_LIB_SOURCES, key) ? STUDIO_LIB_SOURCES[key]! : null;
}

/** Inline <script src>, <link rel=stylesheet href> and <img src="x.svg"> that point at files in the bundle. */
export function inlineStudioFiles(files: StudioFiles): string {
  let html = (files["index.html"] ?? "<p>This app has no index.html.</p>").replace(/<base\b[^>]*>/gi, "");
  html = html.replace(/<script\b([^>]*)\bsrc\s*=\s*(["'])(.*?)\2([^>]*)>\s*<\/script>/gi, (whole, before: string, _q: string, src: string, after: string) => {
    const lib = /^sophia:([a-z]+)$/i.exec(src.trim());
    if (lib) {
      const code = studioLibSource(lib[1]!);
      return code ? "<script>\n" + escapeScript(code) + "\n<\/script>" : "<script>console.warn(" + JSON.stringify("Unknown Sophia library: " + src) + ")<\/script>";
    }
    const path = localPath(src);
    if (!path || typeof files[path] !== "string") return whole;
    const rest = (before + " " + after).replace(/\s+(?:defer|async|crossorigin(?:=["'][^"']*["'])?|integrity=["'][^"']*["'])/gi, "").replace(/\s+/g, " ").trim();
    return "<script" + (rest ? " " + rest : "") + ">\n" + escapeScript(files[path]!) + "\n<\/script>";
  });
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
    const path = localPath(attr(tag, "href"));
    if (!path || typeof files[path] !== "string") return tag;
    return "<style>\n" + escapeStyle(files[path]!) + "\n</style>";
  });
  html = html.replace(/(<img\b[^>]*\bsrc\s*=\s*)(["'])(.*?)\2/gi, (whole, start: string, quote: string, src: string) => {
    const path = localPath(src);
    if (!path || !path.toLowerCase().endsWith(".svg") || typeof files[path] !== "string") return whole;
    return start + quote + svgDataUrl(files[path]!) + quote;
  });
  return html;
}

export type StudioRunInfo = { appId: string; name: string; version: number };

/**
 * The whole document the WebView loads. transparent: a Sketch → 3D scene is drawn without its own
 * background ("full": the big viewer; "preview": the small live preview inside a chat bubble).
 */
export function buildStudioHtml(files: StudioFiles, info: StudioRunInfo, options?: { transparent?: SketchPreviewMode }): string {
  const body = inlineStudioFiles(files).replace(/^\uFEFF?\s*<!doctype[^>]*>/i, "");
  const head = [
    "<!doctype html>",
    "<meta http-equiv=\"Content-Security-Policy\" content=\"" + STUDIO_CSP + "\">",
    "<meta charset=\"utf-8\">",
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">",
    "<script>" + escapeScript(studioBridgeScript(info)) + "<\/script>",
    ...(options?.transparent ? [
      "<style>" + transparentStyle(options.transparent) + "</style>",
      "<script>" + escapeScript(sketchPreviewScript(options.transparent)) + "<\/script>",
    ] : []),
  ].join("\n");
  return head + "\n" + body;
}

/** window.sophia, installed before the app's own code. Everything sensitive is enforced again natively. */
export function studioBridgeScript(info: StudioRunInfo): string {
  return [
    "(function () {",
    "  'use strict';",
    "  var APP = " + JSON.stringify({ id: info.appId, name: info.name, version: info.version }) + ";",
    "  var seq = 0; var pending = {};",
    "  function post(message) { var rn = window.ReactNativeWebView; if (!rn) throw new Error('Sophia Studio bridge is not available.'); rn.postMessage(JSON.stringify(message)); }",
    "  function call(op, args) {",
    "    return new Promise(function (resolve, reject) {",
    "      var id = ++seq; pending[id] = { resolve: resolve, reject: reject };",
    "      try { post({ t: 'sophia-studio', id: id, op: op, args: args === undefined ? null : args }); } catch (error) { delete pending[id]; reject(error); }",
    "    });",
    "  }",
    "  function lock(target, name, value) { try { Object.defineProperty(target, name, { value: value, writable: false, configurable: false }); } catch (e) {} }",
    "  lock(window, '__sophiaReply', function (message) {",
    "    var entry = message && pending[message.id]; if (!entry) return; delete pending[message.id];",
    "    if (message.ok) entry.resolve(message.result); else { var error = new Error(message.error || 'Request failed'); error.name = message.code || 'Error'; entry.reject(error); }",
    "  });",
    "  function denied(what) { var error = new Error('Permission for ' + what + ' was not granted.'); error.name = 'PermissionDenied'; return error; }",
    "",
    "  // No WebRTC (it could reach the network), no popups, no frames (a fresh frame would skip these rules).",
    "  ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription'].forEach(function (name) { lock(window, name, undefined); });",
    "  lock(window, 'open', function () { return null; });",
    "  var realCreate = Document.prototype.createElement;",
    "  lock(Document.prototype, 'createElement', function (name) { if (/^(iframe|frame|frameset|object|embed|portal)$/i.test(String(name))) throw new Error('Frames are not available in Sophia Studio apps.'); return realCreate.apply(this, arguments); });",
    "  ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement', 'HTMLEmbedElement'].forEach(function (name) {",
    "    var C = window[name]; if (!C) return;",
    "    ['contentWindow', 'contentDocument'].forEach(function (prop) { try { Object.defineProperty(C.prototype, prop, { get: function () { return null; }, configurable: false }); } catch (e) {} });",
    "  });",
    "  try { new MutationObserver(function (records) { records.forEach(function (r) { r.addedNodes.forEach(function (n) { if (n.nodeType === 1 && /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(n.nodeName)) n.remove(); }); }); }).observe(document.documentElement || document, { childList: true, subtree: true }); } catch (e) {}",
    "  document.addEventListener('submit', function (event) { if (!event.defaultPrevented) event.preventDefault(); }, true);",
    "  document.addEventListener('click', function (event) {",
    "    var a = event.target && event.target.closest ? event.target.closest('a[href]') : null;",
    "    if (a && !/^#/.test(a.getAttribute('href') || '')) event.preventDefault();",
    "  }, true);",
    "",
    "  // Camera and microphone: the app's own permission prompt comes first, then the system one.",
    "  var md = navigator.mediaDevices;",
    "  var realGum = md && md.getUserMedia ? md.getUserMedia.bind(md) : null;",
    "  async function gatedGum(constraints) {",
    "    var c = constraints || {};",
    "    if (!realGum) throw new Error('This phone cannot share its camera with apps.');",
    "    if (c.video && !(await call('permission', 'camera'))) throw denied('the camera');",
    "    if (c.audio && !(await call('permission', 'microphone'))) throw denied('the microphone');",
    "    return realGum(c);",
    "  }",
    "  if (md) { try { lock(Object.getPrototypeOf(md), 'getUserMedia', gatedGum); } catch (e) {} lock(md, 'getUserMedia', gatedGum); }",
    "  lock(navigator, 'getUserMedia', undefined); lock(navigator, 'webkitGetUserMedia', undefined);",
    "",
    "  function dataUrlParts(url) { var m = /^data:([^;,]+)?(;base64)?,(.*)$/.exec(String(url)); if (!m) throw new Error('Expected a data URL.'); return { mime: m[1] || 'application/octet-stream', base64: m[2] ? m[3] : btoa(unescape(encodeURIComponent(decodeURIComponent(m[3])))) }; }",
    "  function blobToBase64(blob) { return new Promise(function (resolve, reject) { var r = new FileReader(); r.onload = function () { resolve(String(r.result).split(',')[1] || ''); }; r.onerror = function () { reject(r.error); }; r.readAsDataURL(blob); }); }",
    "  function utf8ToBase64(text) { var bytes = new TextEncoder().encode(String(text)); var s = ''; for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }",
    "  function base64ToUtf8(b64) { var s = atob(b64); var bytes = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i); return new TextDecoder().decode(bytes); }",
    "  async function toBase64(data, encoding) {",
    "    if (data instanceof Blob) return blobToBase64(data);",
    "    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return blobToBase64(new Blob([data]));",
    "    if (encoding === 'base64') return String(data);",
    "    if (encoding === 'dataUrl') return dataUrlParts(data).base64;",
    "    return utf8ToBase64(typeof data === 'string' ? data : JSON.stringify(data));",
    "  }",
    "",
    "  var toastEl = null;",
    "  function toast(text) {",
    "    if (!toastEl) { toastEl = document.createElement('div'); toastEl.setAttribute('style', 'position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom) + 90px);transform:translateX(-50%);max-width:80%;padding:10px 16px;border-radius:14px;background:rgba(10,14,30,.88);color:#F4F7FF;font:600 14px system-ui,sans-serif;z-index:2147483647;pointer-events:none;transition:opacity .25s;opacity:0;text-align:center'); (document.body || document.documentElement).appendChild(toastEl); }",
    "    toastEl.textContent = String(text).slice(0, 200); toastEl.style.opacity = '1';",
    "    clearTimeout(toast.t); toast.t = setTimeout(function () { toastEl.style.opacity = '0'; }, 1800);",
    "  }",
    "",
    "  var camera = {",
    "    start: function (options) {",
    "      var o = options || {}; var video = { facingMode: o.facing === 'environment' ? 'environment' : 'user' };",
    "      if (o.width) video.width = { ideal: o.width }; if (o.height) video.height = { ideal: o.height };",
    "      return navigator.mediaDevices.getUserMedia({ video: video, audio: !!o.audio });",
    "    },",
    "    stop: function (stream) { if (stream && stream.getTracks) stream.getTracks().forEach(function (t) { t.stop(); }); },",
    "    switch: function (stream, facing) { camera.stop(stream); return camera.start({ facing: facing }); },",
    "    zoom: async function (stream, level) {",
    "      var track = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;",
    "      if (!track || !track.getCapabilities) return false; var caps = track.getCapabilities(); if (!caps || !caps.zoom) return false;",
    "      var z = Math.min(caps.zoom.max, Math.max(caps.zoom.min, Number(level) || 1));",
    "      try { await track.applyConstraints({ advanced: [{ zoom: z }] }); return true; } catch (e) { return false; }",
    "    },",
    "    torch: async function (stream, on) {",
    "      var track = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;",
    "      if (!track || !track.getCapabilities || !track.getCapabilities().torch) return false;",
    "      try { await track.applyConstraints({ advanced: [{ torch: !!on }] }); return true; } catch (e) { return false; }",
    "    },",
    "    snapshot: function (video, options) {",
    "      var o = options || {}; var w = video.videoWidth || 720; var h = video.videoHeight || 960;",
    "      var canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; var g = canvas.getContext('2d');",
    "      if (o.filter) g.filter = o.filter; if (o.mirror) { g.translate(w, 0); g.scale(-1, 1); }",
    "      g.drawImage(video, 0, 0, w, h);",
    "      return Promise.resolve(canvas.toDataURL('image/jpeg', typeof o.quality === 'number' ? o.quality : 0.92));",
    "    },",
    "  };",
    "",
    "  var sophia = {",
    "    app: APP,",
    "    ready: Promise.resolve(),",
    "    request: function (capability) { return call('permission', String(capability)); },",
    "    camera: camera,",
    "    microphone: { start: function () { return navigator.mediaDevices.getUserMedia({ audio: true, video: false }); }, stop: camera.stop },",
    "    photos: {",
    "      save: function (dataUrl, options) { var p = dataUrlParts(dataUrl); return call('photos.save', { base64: p.base64, mime: p.mime, name: options && options.name }); },",
    "      pick: async function (options) { var list = await call('photos.pick', { multiple: !!(options && options.multiple) }); return (list || []).map(function (item) { return { dataUrl: 'data:' + item.mime + ';base64,' + item.base64, width: item.width, height: item.height, name: item.name }; }); },",
    "    },",
    "    storage: {",
    "      get: async function (key, fallback) { var value = await call('storage.get', { key: String(key) }); return value === null || value === undefined ? (fallback === undefined ? null : fallback) : value; },",
    "      set: function (key, value) { return call('storage.set', { key: String(key), value: value === undefined ? null : JSON.parse(JSON.stringify(value)) }); },",
    "      remove: function (key) { return call('storage.remove', { key: String(key) }); },",
    "      keys: function () { return call('storage.keys'); },",
    "      clear: function () { return call('storage.clear'); },",
    "    },",
    "    files: {",
    "      write: async function (name, data, options) { return call('files.write', { name: String(name), base64: await toBase64(data, options && options.encoding) }); },",
    "      read: async function (name, options) {",
    "        var as = (options && options.as) || 'text'; var result = await call('files.read', { name: String(name) });",
    "        if (as === 'base64') return result.base64; if (as === 'dataUrl') return 'data:' + result.mime + ';base64,' + result.base64; return base64ToUtf8(result.base64);",
    "      },",
    "      list: function () { return call('files.list'); },",
    "      remove: function (name) { return call('files.remove', { name: String(name) }); },",
    "      usage: function () { return call('files.usage'); },",
    "    },",
    "    haptics: {",
    "      tap: function () { return call('haptics', 'tap'); }, success: function () { return call('haptics', 'success'); },",
    "      warning: function () { return call('haptics', 'warning'); }, error: function () { return call('haptics', 'error'); },",
    "    },",
    "    vibrate: function (ms) { return call('vibrate', Number(ms) || 30); },",
    "    clipboard: { copy: function (text) { return call('clipboard.copy', String(text)); }, paste: function () { return call('clipboard.paste'); } },",
    "    sensors: {",
    "      motion: function (callback) {",
    "        var latest = {}; var active = true;",
    "        function onMotion(e) { var a = e.accelerationIncludingGravity || {}; latest.x = a.x; latest.y = a.y; latest.z = a.z; callback(Object.assign({}, latest)); }",
    "        function onTurn(e) { latest.alpha = e.alpha; latest.beta = e.beta; latest.gamma = e.gamma; callback(Object.assign({}, latest)); }",
    "        call('permission', 'sensors').then(async function (ok) {",
    "          if (!ok || !active) return;",
    "          try { if (window.DeviceMotionEvent && DeviceMotionEvent.requestPermission) await DeviceMotionEvent.requestPermission(); } catch (e) {}",
    "          window.addEventListener('devicemotion', onMotion); window.addEventListener('deviceorientation', onTurn);",
    "        });",
    "        return function () { active = false; window.removeEventListener('devicemotion', onMotion); window.removeEventListener('deviceorientation', onTurn); };",
    "      },",
    "    },",
    "    net: {",
    "      fetch: async function (url, options) {",
    "        var o = options || {}; var as = o.as || 'text';",
    "        var result = await call('net.fetch', { url: String(url), method: o.method || 'GET', headers: o.headers || {}, body: o.body === undefined ? null : typeof o.body === 'string' ? o.body : JSON.stringify(o.body), as: as === 'json' ? 'text' : as });",
    "        if (as === 'json') { try { result.body = JSON.parse(result.body); } catch (e) {} }",
    "        return result;",
    "      },",
    "    },",
    "    toast: function (text) { toast(text); return Promise.resolve(); },",
    "  };",
    "  lock(window, 'sophia', Object.freeze(sophia));",
    "",
    "  // Errors go back to Studio so Sophia can offer to fix them.",
    "  function report(level, message) { try { post({ t: 'sophia-studio', id: 0, op: 'log', args: { level: level, message: String(message).slice(0, 500) } }); } catch (e) {} }",
    "  window.addEventListener('error', function (e) { report('error', (e.message || 'Script error') + (e.lineno ? ' (line ' + e.lineno + ')' : '')); });",
    "  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; if (r && r.name === 'PermissionDenied') return; report('error', 'Unhandled: ' + (r && r.message ? r.message : String(r))); });",
    "})();",
  ].join("\n");
}
