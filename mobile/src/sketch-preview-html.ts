/**
 * Runs inside the Studio WebView (before the scene's own code) to make a Sketch → 3D scene transparent,
 * and, for the small chat preview, to drive it from the phone: a native pan gesture sends the drags in
 * (the WebView itself never sees touches, so vertical scrolling and message swipes keep working), the
 * scene pauses when told to, and a transparent PNG snapshot can be taken for the static fallback.
 *
 * mode "full": transparent canvas only (the full-size viewer).  mode "preview": also hides the scene's
 * own overlay (title, hint, buttons) and exposes window.__sp for the phone to call.
 */
export type SketchPreviewMode = "full" | "preview";


export const SKETCH_MESSAGE = "sophia-sketch-preview";

export function transparentStyle(mode: SketchPreviewMode) {
  const base = "html,body{background:transparent!important}canvas{background:transparent!important}";
  return mode === "preview" ? base + "body{margin:0!important}canvas{pointer-events:none!important}button,input,select,textarea,a,.top,.bar,.hint{display:none!important}" : base;
}

/** Plain ES5 source of the injected script. It is a function body of (window, document). */
export function sketchPreviewScript(mode: SketchPreviewMode): string {
  return [
    "(function (window, document) {",
    "  'use strict';",
    "  var PREVIEW = " + JSON.stringify(mode === "preview") + ";",
    "  var KIND = " + JSON.stringify(SKETCH_MESSAGE) + ";",
    "  var P = { api: null, paused: false, held: [], dragging: false, pT: 0, pP: 0, lastT: 0, lastP: 0, snap: false, ready: false, timer: 0 };",
    "  function post(m) { try { m.t = KIND; window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} }",
    "  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }",
    "",
    "  // 1. Transparent three.js: the renderer always has alpha and never paints a background colour or texture.",
    "  var T;",
    "  function patchThree(v) {",
    "    if (!v || v.__sophiaSketch || typeof v.WebGLRenderer !== 'function') return v;",
    "    var Orig = v.WebGLRenderer;",
    "    function Patched(params) {",
    "      var p = {}; for (var k in (params || {})) p[k] = params[k]; p.alpha = true; p.premultipliedAlpha = true;",
    "      var r = new Orig(p); try { r.setClearColor(0x000000, 0); } catch (e) {} return r;",
    "    }",
    "    Patched.prototype = Orig.prototype;",
    "    var render = Orig.prototype.render;",
    "    Orig.prototype.render = function (scene, camera) {",
    "      if (scene && scene.background) scene.background = null;",
    "      try { this.setClearColor(0x000000, 0); } catch (e) {}",
    "      return render.call(this, scene, camera);",
    "    };",
    "    // three's namespace object has read-only getters, so hand the scene a copy with the patched renderer.",
    "    var copy = {}; Object.getOwnPropertyNames(v).forEach(function (name) { try { copy[name] = v[name]; } catch (e) {} });",
    "    copy.WebGLRenderer = Patched;",
    "    Object.defineProperty(copy, '__sophiaSketch', { value: true });",
    "    return copy;",
    "  }",
    "  try { Object.defineProperty(window, 'THREE', { configurable: true, get: function () { return T; }, set: function (v) { T = patchThree(v); } }); } catch (e) {}",
    "",
    "  if (!PREVIEW) return;",
    "",
    "  // 2. Capture the orbit controls so the phone can turn the model, and keep it gently auto-rotating.",
    "  var O;",
    "  function wrapOrbit(lib) {",
    "    if (!lib || typeof lib.attach !== 'function' || lib.__sophiaSketch) return lib;",
    "    return { __sophiaSketch: true, attach: function (camera, element, options) {",
    "      var o = {}; for (var k in (options || {})) o[k] = options[k]; o.autoRotate = true; o.autoRotateSpeed = Math.max(0.5, Math.min(1.2, o.autoRotateSpeed || 0.6));",
    "      var api = lib.attach(camera, element, o); if (!P.api) P.api = api; return api;",
    "    } };",
    "  }",
    "  try { Object.defineProperty(window, 'SophiaOrbit', { configurable: true, get: function () { return O; }, set: function (v) { O = wrapOrbit(v); } }); } catch (e) {}",
    "",
    "  // 3. Frame loop control: pause (hold the scene's callbacks), apply drags once per frame, take snapshots.",
    "  var raf = window.requestAnimationFrame.bind(window);",
    "  function biggestCanvas() { var list = document.querySelectorAll('canvas'), best = null; for (var i = 0; i < list.length; i++) if (!best || list[i].width * list[i].height > best.width * best.height) best = list[i]; return best; }",
    "  function takeSnap() {",
    "    var c = biggestCanvas(); if (!c || !c.width || !c.height) return;",
    "    var s = Math.min(1, 288 / Math.max(c.width, c.height)), out = document.createElement('canvas');",
    "    out.width = Math.max(1, Math.round(c.width * s)); out.height = Math.max(1, Math.round(c.height * s));",
    "    try { out.getContext('2d').drawImage(c, 0, 0, out.width, out.height); post({ k: 'snap', url: out.toDataURL('image/png') }); } catch (e) {}",
    "  }",
    "  function tick() {",
    "    var a = P.api;",
    "    if (a && P.dragging) {",
    "      var s = a.state; a.autoRotate = false;",
    "      s.theta += P.pT; s.phi = clamp(s.phi + P.pP, 0.4, Math.PI - 0.4); s.vTheta = 0; s.vPhi = 0;",
    "      P.lastT = P.pT; P.lastP = P.pP; P.pT = 0; P.pP = 0;",
    "    }",
    "  }",
    "  function frame(cb) {",
    "    return function (time) {",
    "      tick(); cb(time);",
    "      if (!P.ready) { P.ready = true; post({ k: 'ready', orbit: Boolean(P.api) }); }",
    "      if (P.snap) { P.snap = false; takeSnap(); }",
    "    };",
    "  }",
    "  window.requestAnimationFrame = function (cb) {",
    "    if (P.paused) { P.held.push(cb); return 0; }",
    "    return raf(frame(cb));",
    "  };",
    "",
    "  // 4. The phone's side: window.__sp",
    "  var size = function () { return Math.max(160, Math.min(window.innerWidth || 240, window.innerHeight || 240)); };",
    "  window.__sp = {",
    "    drag: function (dx, dy) {",
    "      var a = P.api; if (!a) return;",
    "      if (!P.dragging) { P.dragging = true; a.autoRotate = false; a.state.vTheta = 0; a.state.vPhi = 0; clearTimeout(P.timer); }",
    "      var k = Math.PI * 1.6 / size(); P.pT -= dx * k; P.pP -= dy * k * 0.6;",
    "    },",
    "    end: function () {",
    "      var a = P.api; if (!a || !P.dragging) return;",
    "      tick(); P.dragging = false; a.state.vTheta = P.lastT; a.state.vPhi = 0; P.lastT = 0; P.lastP = 0;",
    "      clearTimeout(P.timer); P.timer = setTimeout(function () { a.autoRotate = true; }, 2500);",
    "    },",
    "    pause: function (on) {",
    "      on = Boolean(on); if (on === P.paused) return; P.paused = on;",
    "      if (!on) { var held = P.held; P.held = []; for (var i = 0; i < held.length; i++) raf(frame(held[i])); }",
    "    },",
    "    snap: function () { P.snap = true; if (P.paused) P.snap = false; },",
    "  };",
    "",
    "  // 5. Hide the scene's own overlay (title, hint, buttons): only the model belongs on the bubble.",
    "  function hideUi() {",
    "    var all = document.body ? document.body.querySelectorAll('*') : [];",
    "    for (var i = 0; i < all.length; i++) {",
    "      var el = all[i], tag = el.tagName;",
    "      if (tag === 'CANVAS' || tag === 'SCRIPT' || tag === 'STYLE' || el.querySelector('canvas')) continue;",
    "      var pos = ''; try { pos = window.getComputedStyle(el).position; } catch (e) {}",
    "      if (pos === 'fixed' || pos === 'absolute' || tag === 'BUTTON') el.style.setProperty('display', 'none', 'important');",
    "    }",
    "  }",
    "  function start() {",
    "    hideUi(); setTimeout(hideUi, 400); setTimeout(hideUi, 1500);",
    "    setTimeout(function () { if (!P.api) post({ k: 'noorbit' }); }, 1800);",
    "    setTimeout(function () { P.snap = true; }, 1600);",
    "  }",
    "  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();",
    "  window.addEventListener('error', function (e) { post({ k: 'error', message: String(e && e.message || 'error').slice(0, 200) }); });",
    "})(window, document);",
  ].join("\n");
}

/** Messages the preview page sends up (see sketch-preview-html.ts). */
export type SketchPreviewEvent = { k: "ready"; orbit: boolean } | { k: "snap"; url: string } | { k: "noorbit" } | { k: "error"; message: string };

export function parseSketchPreviewMessage(raw: unknown): SketchPreviewEvent | null {
  if (typeof raw !== "string" || raw.length > 700_000) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!value || value.t !== SKETCH_MESSAGE) return null;
    if (value.k === "ready") return { k: "ready", orbit: value.orbit === true };
    if (value.k === "snap" && typeof value.url === "string") return { k: "snap", url: value.url };
    if (value.k === "noorbit") return { k: "noorbit" };
    if (value.k === "error") return { k: "error", message: String(value.message ?? "").slice(0, 200) };
  } catch { /* not ours */ }
  return null;
}

/** Drag horizontally to turn the model; a mostly vertical drag fails this gesture so the chat list scrolls. */
export const SKETCH_PAN_ACTIVE_X = 6;
export const SKETCH_PAN_FAIL_Y = 10;

