import { PDFJS_LIB_SOURCE, PDFJS_WORKER_SOURCE } from "./pdf-libs.generated";
import { DOC_LIMITS } from "./limits";

/** Strings the sandboxed pages show themselves (page counter, zoom buttons). */
export type DocPageStrings = {
  page: string;
  of: string;
  prev: string;
  next: string;
  zoomIn: string;
  zoomOut: string;
  loading: string;
  tooManyPages: string;
};

export type DocPageTheme = { dark: boolean; rtl?: boolean };

const PALETTE = {
  light: { bg: "#F3F0FA", ink: "#241B3A", muted: "#6F6585", card: "#FFFFFF", bar: "rgba(255,255,255,0.94)", line: "#DDD5EB", link: "#5B3FA6", accent: "#6D55A5" },
  dark: { bg: "#120E1E", ink: "#ECE8F6", muted: "#A79FBC", card: "#1C1630", bar: "rgba(28,22,48,0.94)", line: "#2E2646", link: "#B9A5F2", accent: "#9D86E0" },
};

function inlineScript(source: string): string {
  // A <\/script> or <!-- inside inlined source would end or hide the script block.
  return source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

/** CSP for the static (script-free) page used for DOCX/ODT. No script, no network, images only as data: URIs. */
export const HTML_PAGE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
/** CSP for the pdf.js page: inline script only; the PDF bytes arrive by message, never by URL. */
export const PDF_PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";

/**
 * A complete, script-free HTML document for already-sanitized DOCX/ODT HTML. JavaScript is not just
 * disabled by the host: the CSP forbids it too.
 */
export function buildHtmlDocPage(sanitizedBody: string, theme: DocPageTheme): string {
  const c = theme.dark ? PALETTE.dark : PALETTE.light;
  return (
    '<!doctype html><html dir="auto"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + HTML_PAGE_CSP + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, user-scalable=yes">' +
    "<style>" +
    "*{box-sizing:border-box}html,body{margin:0;background:" + c.bg + ";color:" + c.ink + ";-webkit-text-size-adjust:100%}" +
    "body{font:16px/1.55 -apple-system,Roboto,'Segoe UI',Helvetica,Arial,sans-serif;padding:14px 14px 40px;overflow-wrap:anywhere}" +
    "main{max-width:820px;margin:0 auto;background:" + c.card + ";border:1px solid " + c.line + ";border-radius:14px;padding:18px 16px}" +
    "p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote{unicode-bidi:plaintext}" +
    "h1{font-size:1.6em}h2{font-size:1.35em}h3{font-size:1.15em}h1,h2,h3,h4{line-height:1.25;margin:1.1em 0 .45em}p{margin:.55em 0}" +
    "a{color:" + c.link + ";text-decoration:underline}img{max-width:100%;height:auto;border-radius:6px}" +
    "table{border-collapse:collapse;display:block;overflow-x:auto;max-width:100%;margin:.8em 0}td,th{border:1px solid " + c.line + ";padding:6px 9px;vertical-align:top;min-width:64px}th{background:" + (theme.dark ? "#241C3C" : "#F3F0FA") + "}" +
    "blockquote{margin:.8em 0;padding-left:12px;border-inline-start:3px solid " + c.accent + ";color:" + c.muted + "}pre,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em}pre{white-space:pre-wrap;overflow-x:auto}" +
    "</style></head><body><main>" + sanitizedBody + "</main></body></html>"
  );
}

/**
 * The pdf.js viewer page. It is the ONLY page that runs JavaScript. The PDF bytes are handed in
 * (by chunked injection on mobile, by postMessage on web) and rendered to canvases: no links,
 * no forms, no scripting, no eval, no network (see PDF_PAGE_CSP).
 */
export function buildPdfPage(theme: DocPageTheme, strings: DocPageStrings): string {
  const c = theme.dark ? PALETTE.dark : PALETTE.light;
  const cfg = JSON.stringify({ dark: theme.dark, maxPages: DOC_LIMITS.maxPdfPages, strings }).replace(/</g, "\\u003c");
  return (
    '<!doctype html><html dir="' + (theme.rtl ? "rtl" : "ltr") + '"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + PDF_PAGE_CSP + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">' +
    "<style>" +
    "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%;background:" + c.bg + ";color:" + c.ink + ";font:14px -apple-system,Roboto,Helvetica,Arial,sans-serif;overflow:hidden}" +
    "#scroll{position:absolute;inset:0 0 58px 0;overflow:auto;-webkit-overflow-scrolling:touch;touch-action:pan-x pan-y;overscroll-behavior:contain}" +
    "#pages{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:12px;width:max-content;min-width:100%}" +
    ".pg{background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.25);position:relative;flex:none;margin:0 auto}.pg canvas{display:block;width:100%;height:100%}" +
    "#bar{position:absolute;left:0;right:0;bottom:0;height:58px;display:flex;align-items:center;justify-content:center;gap:8px;background:" + c.bar + ";border-top:1px solid " + c.line + ";padding:0 8px}" +
    "#bar button{min-width:44px;height:40px;border-radius:12px;border:1px solid " + c.line + ";background:" + c.card + ";color:" + c.ink + ";font-size:18px;font-weight:600}#bar button:disabled{opacity:.4}" +
    "#pgl{min-width:96px;text-align:center;color:" + c.muted + ";font-variant-numeric:tabular-nums}" +
    "#msg{position:absolute;inset:0 0 58px 0;display:flex;align-items:center;justify-content:center;color:" + c.muted + ";padding:24px;text-align:center}#msg[hidden]{display:none}" +
    "</style></head><body>" +
    '<div id="scroll"><div id="pages"></div></div><div id="msg"></div>' +
    '<div id="bar"><button id="prev" aria-label="prev">‹</button><span id="pgl"></span><button id="next" aria-label="next">›</button><button id="zo" aria-label="zoom out">−</button><button id="zi" aria-label="zoom in">+</button></div>' +
    "<script>" + inlineScript(PDFJS_LIB_SOURCE) + "<\/script>" +
    "<script>" + inlineScript(PDFJS_WORKER_SOURCE) + "<\/script>" +
    "<script>window.__SOPHIA_CFG=" + cfg + ";<\/script>" +
    "<script>" + inlineScript(PDF_PAGE_SCRIPT) + "<\/script></body></html>"
  );
}

export const PDF_PAGE_SCRIPT = String.raw`
(function () {
  "use strict";
  var cfg = window.__SOPHIA_CFG, S = cfg.strings;
  var scroll = document.getElementById("scroll"), pagesEl = document.getElementById("pages"), msg = document.getElementById("msg");
  var pgl = document.getElementById("pgl"), prevB = document.getElementById("prev"), nextB = document.getElementById("next");
  var doc = null, count = 0, zoom = 1, ratio = 1.414, current = 1, pageEls = [], tasks = {}, opened = false, chunks = [], io = null;
  function post(o) {
    var s = JSON.stringify(o);
    try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s); } catch (e) {}
    try { if (window.parent && window.parent !== window) window.parent.postMessage({ sophiaDoc: o }, "*"); } catch (e) {}
  }
  function say(text) { msg.textContent = text || ""; msg.hidden = !text; }
  function fail(code) { say(""); post({ t: "error", code: code }); }
  function fitWidth() { return Math.max(120, scroll.clientWidth - 24); }
  function label() { pgl.textContent = count ? S.page + " " + current + " " + S.of + " " + count : ""; prevB.disabled = current <= 1; nextB.disabled = current >= count; }
  function b64ToBytes(b64) {
    var bin = atob(b64), n = bin.length, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function size(el) { var w = fitWidth() * zoom; el.style.width = w + "px"; el.style.height = w * (el._ratio || ratio) + "px"; }
  function release(i) {
    var t = tasks[i]; if (t) { try { t.cancel(); } catch (e) {} delete tasks[i]; }
    var el = pageEls[i]; if (el && el._canvas) { el._canvas.width = 0; el._canvas.height = 0; el.removeChild(el._canvas); el._canvas = null; el._done = false; }
  }
  function render(i) {
    var el = pageEls[i];
    if (!el || el._done || tasks[i] || !doc) return;
    tasks[i] = true;
    doc.getPage(i + 1).then(function (page) {
      var v1 = page.getViewport({ scale: 1 });
      el._ratio = v1.height / v1.width; size(el);
      var cssW = fitWidth() * zoom, dpr = Math.min(window.devicePixelRatio || 1, 2), scale = (cssW / v1.width) * dpr;
      var max = 14e6, area = v1.width * v1.height * scale * scale;
      if (area > max) scale *= Math.sqrt(max / area);
      var vp = page.getViewport({ scale: scale });
      var canvas = document.createElement("canvas");
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      var task = page.render({ canvasContext: canvas.getContext("2d", { alpha: false }), viewport: vp, background: "#ffffff", annotationMode: 0 });
      tasks[i] = task;
      return task.promise.then(function () {
        if (tasks[i] !== task) return;
        el.appendChild(canvas); el._canvas = canvas; el._done = true; delete tasks[i];
        try { page.cleanup(); } catch (e) {}
      });
    }).catch(function (e) { delete tasks[i]; if (!(e && e.name === "RenderingCancelledException")) { /* leave the page blank */ } });
  }
  function relayout() {
    for (var i = 0; i < pageEls.length; i++) { release(i); size(pageEls[i]); }
    observeAll();
  }
  function observeAll() {
    if (io) io.disconnect();
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var i = en.target._i;
        if (en.isIntersecting) render(i); else release(i);
      });
    }, { root: scroll, rootMargin: "120% 0px 120% 0px" });
    pageEls.forEach(function (el) { io.observe(el); });
  }
  function track() {
    var mid = scroll.scrollTop + scroll.clientHeight * 0.35, best = 1;
    for (var i = 0; i < pageEls.length; i++) { if (pageEls[i].offsetTop <= mid) best = i + 1; else break; }
    if (best !== current) { current = best; label(); post({ t: "page", page: current, pages: count }); }
  }
  function goto(n) {
    n = Math.max(1, Math.min(count, n)); var el = pageEls[n - 1];
    if (el) scroll.scrollTo({ top: el.offsetTop - 8, behavior: "auto" });
  }
  function setZoom(z, cx, cy) {
    z = Math.max(1, Math.min(5, z)); if (z === zoom) return;
    var f = z / zoom, x = scroll.scrollLeft + (cx == null ? scroll.clientWidth / 2 : cx), y = scroll.scrollTop + (cy == null ? scroll.clientHeight / 2 : cy);
    zoom = z; relayout();
    scroll.scrollLeft = x * f - (cx == null ? scroll.clientWidth / 2 : cx);
    scroll.scrollTop = y * f - (cy == null ? scroll.clientHeight / 2 : cy);
    track();
  }
  function open(bytes) {
    if (opened) return; opened = true; say(S.loading);
    var task;
    try {
      task = pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false, disableAutoFetch: true, disableStream: true, disableRange: true, useSystemFonts: false, verbosity: 0, maxImageSize: 16 * 1024 * 1024, stopAtErrors: false });
    } catch (e) { return fail("corrupt"); }
    task.onPassword = function () { fail("encrypted"); try { task.destroy(); } catch (e) {} };
    task.promise.then(function (d) {
      doc = d; count = Math.min(d.numPages, cfg.maxPages);
      if (d.numPages > cfg.maxPages) post({ t: "info", code: "too_many_pages", pages: d.numPages });
      return d.getPage(1);
    }).then(function (p) {
      var v = p.getViewport({ scale: 1 }); ratio = v.height / v.width;
      for (var i = 0; i < count; i++) {
        var el = document.createElement("div"); el.className = "pg"; el._i = i; size(el); pagesEl.appendChild(el); pageEls.push(el);
      }
      say(""); label(); observeAll();
      post({ t: "ready-doc", pages: count });
    }).catch(function (e) {
      fail(e && e.name === "PasswordException" ? "encrypted" : "corrupt");
    });
  }
  window.__sophiaChunk = function (b64, last) {
    chunks.push(b64);
    if (last) { var all = chunks.join(""); chunks = []; try { open(b64ToBytes(all)); } catch (e) { fail("corrupt"); } }
  };
  window.__sophiaGoto = goto;
  window.addEventListener("message", function (ev) {
    var d = ev.data;
    if (ev.source === window.parent && d && d.sophiaPdf instanceof ArrayBuffer) open(new Uint8Array(d.sophiaPdf));
  });
  scroll.addEventListener("scroll", track, { passive: true });
  prevB.onclick = function () { goto(current - 1); }; nextB.onclick = function () { goto(current + 1); };
  document.getElementById("zi").onclick = function () { setZoom(zoom * 1.35); };
  document.getElementById("zo").onclick = function () { setZoom(zoom / 1.35); };
  window.addEventListener("resize", function () { if (opened) relayout(); });
  // Pinch zoom: scale the page container live, then re-render crisply at the final zoom on release.
  var pinch = null;
  function dist(t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy); }
  scroll.addEventListener("touchstart", function (e) {
    if (e.touches.length === 2) {
      var cx = (e.touches[0].clientX + e.touches[1].clientX) / 2, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      pinch = { d: dist(e.touches), z: zoom, r: 1, cx: cx, cy: cy };
      pagesEl.style.transformOrigin = (scroll.scrollLeft + cx) + "px " + (scroll.scrollTop + cy) + "px";
    }
  }, { passive: true });
  scroll.addEventListener("touchmove", function (e) {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      pinch.r = Math.max(1 / pinch.z, Math.min(5 / pinch.z, dist(e.touches) / pinch.d));
      pagesEl.style.transform = "scale(" + pinch.r + ")";
    }
  }, { passive: false });
  function endPinch() {
    if (!pinch) return;
    var p = pinch; pinch = null;
    pagesEl.style.transform = ""; pagesEl.style.transformOrigin = "";
    var z = p.z * p.r;
    zoom = p.z; setZoom(z, p.cx, p.cy);
  }
  scroll.addEventListener("touchend", function (e) { if (pinch && e.touches.length < 2) endPinch(); }, { passive: true });
  scroll.addEventListener("touchcancel", endPinch, { passive: true });
  post({ t: "ready" });
})();
`;
