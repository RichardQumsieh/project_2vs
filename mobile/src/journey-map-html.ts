/**
 * Journeys map: the HTML page and the message protocol for the MapLibre WebView (pure, unit tested).
 *
 * Why this approach: MapLibre GL JS ships inside the app (src/map-libs.generated.ts), so there is no
 * API key, no new native module and no CDN. Vector tiles, fonts and sprites come from OpenFreeMap's
 * public instance (free, no key, no registration, no request limits, commercial use allowed; data
 * © OpenStreetMap contributors via OpenMapTiles). We never call tile.openstreetmap.org, so the OSM
 * tile usage policy's limits don't apply. Attribution is always visible under the map.
 *
 * Privacy: the page has no access to the device location (geolocationEnabled is off); it only draws
 * the points the app already received from the server for people who chose to share with you.
 */

export type MapTheme = "dark" | "light";
export type LatLng = { lat: number; lng: number };

export type MapMarker = {
  id: string;
  kind: "stop" | "live";
  lat: number;
  lng: number;
  color: string;
  /** Stops: the number shown in the pin. Live: initials when there is no photo. */
  label?: string;
  avatarUrl?: string | null;
  planned?: boolean;
  /** Live: accuracy in metres (coarse sharing is drawn as a soft area, not a point). */
  accuracy?: number | null;
  current?: boolean;
};

export type MapTrail = { id: string; color: string; points: LatLng[] };

export type MapState = {
  markers: MapMarker[];
  /** Reached stops in time order. */
  route: LatLng[];
  /** Planned stops after the last reached one (drawn dashed). */
  planned: LatLng[];
  /** Live trails drawn while the map is open (kept in memory only). */
  trails: MapTrail[];
};

export type MapOptions = {
  theme: MapTheme;
  mode: "view" | "pick" | "snapshot";
  interactive: boolean;
  accent: string;
  center?: LatLng | null;
  zoom?: number;
  /** Label language (Arabic labels are shaped by the RTL text plugin). */
  lang?: "ar" | "en";
  /** Fit all markers when the first state arrives. */
  fitOnFirst?: boolean;
};

export type MapCommand =
  | { type: "fit"; animate?: boolean }
  | { type: "focus"; id: string; zoom?: number }
  | { type: "center"; lat: number; lng: number; zoom?: number; animate?: boolean };

export type SnapshotJob = { id: string; lat: number; lng: number; zoom: number };

export type MapEvent =
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "center"; lat: number; lng: number; zoom: number }
  | { type: "marker"; id: string }
  | { type: "snapshot"; id: string; data: string | null };

export const OPENFREEMAP_STYLES: Record<MapTheme, string> = {
  dark: "https://tiles.openfreemap.org/styles/dark",
  light: "https://tiles.openfreemap.org/styles/positron",
};
export const MAP_ORIGIN = "https://map.sophia.local";
/** Esri World Imagery: free satellite and aerial tiles, no key or sign-up, attribution shown. */
export const SATELLITE_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const MAP_HOSTS = ["tiles.openfreemap.org", "server.arcgisonline.com"];
export const ATTRIBUTION = "Imagery © Esri, Maxar, Earthstar Geographics · © OpenStreetMap contributors · OpenFreeMap";
/** Shown under the map while tiles load (deep ocean blue, never a black void). */
export const MAP_LOADING_BG = "#0B2233";

type MapLang = "ar" | "en";

/** A place name in the reader's language, falling back to the local name. */
function nameField(lang: MapLang) {
  return lang === "ar"
    ? ["coalesce", ["get", "name:ar"], ["get", "name"], ["get", "name:latin"]]
    : ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];
}

/**
 * The Journeys map style: the real earth (satellite imagery) with major roads, borders and place
 * names from OpenFreeMap's vector tiles on top. The old style was OpenFreeMap "dark", a near-black
 * vector theme, which on the app's dark background read as a black map.
 */
export function satelliteStyle(lang: MapLang = "en") {
  const label = { "text-color": "#FFFFFF", "text-halo-color": "rgba(0,0,0,0.82)", "text-halo-width": 1.5, "text-halo-blur": 0.4 };
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      satellite: { type: "raster", tiles: [SATELLITE_TILES], tileSize: 256, maxzoom: 19, attribution: "Esri, Maxar, Earthstar Geographics" },
      openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": MAP_LOADING_BG } },
      { id: "satellite", type: "raster", source: "satellite", paint: { "raster-fade-duration": 250, "raster-saturation": 0.05, "raster-contrast": 0.05 } },
      { id: "boundary", type: "line", source: "openmaptiles", "source-layer": "boundary", filter: ["all", ["<=", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "rgba(255,255,255,0.55)", "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 10, 1.4], "line-dasharray": [3, 2] } },
      { id: "roads", type: "line", source: "openmaptiles", "source-layer": "transportation", minzoom: 8,
        filter: ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary"], true, false],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "rgba(255,236,190,0.55)", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.5, 12, 1.3, 16, 3.5] } },
      { id: "road-names", type: "symbol", source: "openmaptiles", "source-layer": "transportation_name", minzoom: 13,
        layout: { "symbol-placement": "line", "text-field": nameField(lang), "text-font": ["Noto Sans Regular"], "text-size": 11, "text-max-angle": 30 }, paint: label },
      { id: "places", type: "symbol", source: "openmaptiles", "source-layer": "place",
        filter: ["match", ["get", "class"], ["city", "town", "village", "suburb", "neighbourhood", "quarter", "hamlet"], true, false],
        layout: {
          "text-field": nameField(lang), "text-font": ["match", ["get", "class"], ["city"], ["literal", ["Noto Sans Bold"]], ["literal", ["Noto Sans Regular"]]],
          "text-size": ["match", ["get", "class"], "city", 16, "town", 14, "village", 12.5, 11.5], "text-max-width": 8,
          "symbol-sort-key": ["get", "rank"],
        }, paint: label },
      { id: "countries", type: "symbol", source: "openmaptiles", "source-layer": "place", maxzoom: 7, filter: ["==", ["get", "class"], "country"],
        layout: { "text-field": nameField(lang), "text-font": ["Noto Sans Bold"], "text-size": 14, "text-transform": "uppercase", "text-letter-spacing": 0.08 }, paint: label },
    ],
  };
}

export function styleUrl(theme: MapTheme) {
  return OPENFREEMAP_STYLES[theme];
}

/** JSON that is safe inside an inline script (no closing tags, no line separators). */
export function scriptJson(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function isFiniteLatLng(point: { lat: unknown; lng: unknown } | null | undefined): point is LatLng {
  return Boolean(point) && typeof point!.lat === "number" && typeof point!.lng === "number" && Number.isFinite(point!.lat) && Number.isFinite(point!.lng)
    && Math.abs(point!.lat as number) <= 90 && Math.abs(point!.lng as number) <= 180;
}

/** [[west, south], [east, north]] around the points, or null when there are none. */
export function boundsOf(points: LatLng[]): [[number, number], [number, number]] | null {
  const valid = points.filter(isFiniteLatLng);
  if (!valid.length) return null;
  let west = 180, south = 90, east = -180, north = -90;
  for (const p of valid) {
    west = Math.min(west, p.lng); east = Math.max(east, p.lng);
    south = Math.min(south, p.lat); north = Math.max(north, p.lat);
  }
  return [[west, south], [east, north]];
}

/** Only avatar photos the page can load without our session cookie (https or inline data). */
export function safeAvatarUrl(url: string | null | undefined) {
  if (!url) return null;
  if (/^https:\/\/[^\s"'<>]+$/i.test(url) && url.length < 2048) return url;
  if (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(url) && url.length < 200_000) return url;
  return null;
}

/** Keeps a live trail short and drops jitter: at most maxPoints, a new point only when it moved ~8 m. */
export function appendTrail(points: LatLng[], next: LatLng, maxPoints = 240) {
  const last = points[points.length - 1];
  if (last && Math.abs(last.lat - next.lat) < 0.00007 && Math.abs(last.lng - next.lng) < 0.00007) return points;
  const out = [...points, { lat: next.lat, lng: next.lng }];
  return out.length > maxPoints ? out.slice(out.length - maxPoints) : out;
}

/** A zoom level for a single place by how precise it is. */
export function zoomFor(precision: "coarse" | "precise" | null | undefined) {
  return precision === "precise" ? 15 : 12.5;
}

export function snapshotKey(job: { lat: number; lng: number; zoom: number }, theme: MapTheme) {
  return "sat1:" + theme + ":" + job.lat.toFixed(5) + "," + job.lng.toFixed(5) + "@" + job.zoom;
}

export function mapUpdateScript(state: MapState) {
  return "window.__sophiaMap&&window.__sophiaMap.update(" + scriptJson(state) + ");true;";
}

export function mapCommandScript(command: MapCommand) {
  return "window.__sophiaMap&&window.__sophiaMap.command(" + scriptJson(command) + ");true;";
}

export function snapshotScript(job: SnapshotJob) {
  return "window.__sophiaMap&&window.__sophiaMap.snapshot(" + scriptJson(job) + ");true;";
}

/** Parses a message from the page; anything unexpected is dropped. */
export function parseMapEvent(raw: unknown): MapEvent | null {
  if (typeof raw !== "string" || raw.length > 2_000_000) return null;
  let value: any;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  switch (value.type) {
    case "ready": return { type: "ready" };
    case "error": return { type: "error", message: String(value.message ?? "").slice(0, 200) };
    case "center": { const zoom: unknown = value.zoom; return typeof zoom === "number" && Number.isFinite(zoom) && isFiniteLatLng(value) ? { type: "center", lat: value.lat, lng: value.lng, zoom } : null; }
    case "marker": return typeof value.id === "string" ? { type: "marker", id: value.id.slice(0, 80) } : null;
    case "snapshot": return typeof value.id === "string" ? { type: "snapshot", id: value.id.slice(0, 120), data: typeof value.data === "string" && value.data.startsWith("data:image/") ? value.data : null } : null;
    default: return null;
  }
}

/** Allows only the inline page itself; links never open inside the map. */
export function isMapNavigationAllowed(url: string) {
  return url === "about:blank" || url.startsWith(MAP_ORIGIN);
}

const PAGE_CSS = [
  "html,body,#map{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:var(--bg);}",
  "body{-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;font-family:sans-serif;}",
  ".maplibregl-ctrl-attrib,.maplibregl-ctrl-logo{display:none!important;}",
  ".pin{width:28px;height:28px;border-radius:14px;display:flex;align-items:center;justify-content:center;font:700 12px/1 sans-serif;color:#fff;border:2.5px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,.35);transition:transform .32s cubic-bezier(.22,1,.36,1);}",
  ".pin.planned{background:transparent!important;border-style:dashed;color:var(--ink);}",
  ".pin.current{transform:scale(1.18);}",
  ".live{position:relative;width:44px;height:44px;}",
  ".live .ring{position:absolute;inset:0;border-radius:22px;opacity:.35;animation:pulse 2.2s cubic-bezier(.22,1,.36,1) infinite;}",
  ".live .face{position:absolute;left:5px;top:5px;width:34px;height:34px;border-radius:17px;border:3px solid #fff;overflow:hidden;display:flex;align-items:center;justify-content:center;font:800 13px/1 sans-serif;color:#fff;box-shadow:0 6px 18px rgba(0,0,0,.4);background-size:cover;background-position:center;}",
  "@keyframes pulse{0%{transform:scale(.7);opacity:.5}100%{transform:scale(1.7);opacity:0}}",
  "@media (prefers-reduced-motion: reduce){.live .ring{animation:none}.pin{transition:none}}",
  "#cross{position:absolute;left:50%;top:50%;width:34px;height:46px;margin:-46px 0 0 -17px;pointer-events:none;display:none;transition:transform .2s ease-out;}",
  "body.moving #cross{transform:translateY(-8px);}",
].join("\n");

/** The page script. Plain ES2018; talks to the app through window.ReactNativeWebView.postMessage. */
const PAGE_SCRIPT = String.raw`
(function(){
  var O = window.__OPTIONS__;
  var post = function(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} };
  var map;
  // Arabic and Hebrew labels: the bundled RTL plugin joins letters and orders them right to left.
  // Without it MapLibre drew Arabic place names reversed and disconnected.
  try {
    if (window.__RTL_SRC__ && maplibregl.getRTLTextPluginStatus && maplibregl.getRTLTextPluginStatus() === "unavailable") {
      var rtlUrl = URL.createObjectURL(new Blob([window.__RTL_SRC__], { type: "text/javascript" }));
      var loading = maplibregl.setRTLTextPlugin(rtlUrl, false);
      if (loading && loading.catch) loading.catch(function(e){ post({ type: "error", message: "rtl: " + String(e && e.message || e) }); });
    }
  } catch (e) {}
  try {
    map = new maplibregl.Map({
      container: "map", style: O.style, center: O.center ? [O.center.lng, O.center.lat] : [35.93, 31.95], zoom: O.zoom || 11,
      interactive: O.interactive, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
      preserveDrawingBuffer: O.mode === "snapshot", fadeDuration: O.mode === "snapshot" ? 0 : 200, pixelRatio: Math.min(window.devicePixelRatio || 1, O.mode === "snapshot" ? 2 : 3),
      maxPitch: 0, renderWorldCopies: false
    });
  } catch (e) { post({ type: "error", message: String(e && e.message || e) }); return; }
  if (map.touchZoomRotate) map.touchZoomRotate.disableRotation();
  map.on("error", function(e){ if (e && e.error && /webgl/i.test(String(e.error.message))) post({ type: "error", message: String(e.error.message) }); });

  var ease = function(t){ return t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3) / 2; };
  var markers = {}; var state = null; var loaded = false; var fitted = false; var queue = [];
  var empty = { type: "FeatureCollection", features: [] };
  var line = function(points){ return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: points.map(function(p){ return [p.lng, p.lat]; }) } }; };
  var circle = function(lat, lng, meters){
    var pts = [], k = meters / 111320, kx = k / Math.max(.2, Math.cos(lat * Math.PI / 180));
    for (var i = 0; i <= 48; i++) { var a = i / 48 * Math.PI * 2; pts.push([lng + Math.cos(a) * kx, lat + Math.sin(a) * k]); }
    return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [pts] } };
  };
  var esc = function(s){ return String(s || "").replace(/[&<>"']/g, function(c){ return "&#" + c.charCodeAt(0) + ";"; }); };

  function addLayers(){
    map.addSource("route", { type: "geojson", data: empty });
    map.addSource("planned", { type: "geojson", data: empty });
    map.addSource("trails", { type: "geojson", data: empty });
    map.addSource("areas", { type: "geojson", data: empty });
    map.addLayer({ id: "areas", type: "fill", source: "areas", paint: { "fill-color": ["get", "color"], "fill-opacity": .14 } });
    map.addLayer({ id: "areas-edge", type: "line", source: "areas", paint: { "line-color": ["get", "color"], "line-opacity": .45, "line-width": 1.2 } });
    map.addLayer({ id: "route-glow", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": O.accent, "line-width": 11, "line-opacity": .22, "line-blur": 3 } });
    map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": O.accent, "line-width": 3.2 } });
    map.addLayer({ id: "planned", type: "line", source: "planned", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": O.accent, "line-width": 2.4, "line-opacity": .7, "line-dasharray": [1.4, 1.8] } });
    map.addLayer({ id: "trails", type: "line", source: "trails", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": .85 } });
  }

  function markerEl(m){
    var el = document.createElement("div");
    if (m.kind === "live") {
      el.className = "live";
      el.innerHTML = '<div class="ring" style="background:' + esc(m.color) + '"></div><div class="face" style="background-color:' + esc(m.color) + '">' + esc(m.label) + '</div>';
      if (m.avatarUrl) {
        var face = el.querySelector(".face"); var img = new Image();
        img.onload = function(){ face.style.backgroundImage = 'url("' + m.avatarUrl.replace(/"/g, "") + '")'; face.textContent = ""; };
        img.src = m.avatarUrl;
      }
    } else {
      el.className = "pin" + (m.planned ? " planned" : "") + (m.current ? " current" : "");
      el.style.background = m.color; el.style.borderColor = m.planned ? m.color : "#fff";
      el.textContent = m.label || "";
    }
    el.addEventListener("click", function(ev){ ev.stopPropagation(); post({ type: "marker", id: m.id }); });
    return el;
  }

  function animateTo(entry, lat, lng){
    var from = entry.marker.getLngLat(); var start = performance.now(); var d = 900;
    if (entry.raf) cancelAnimationFrame(entry.raf);
    var step = function(now){
      var t = Math.min(1, (now - start) / d), k = ease(t);
      entry.marker.setLngLat([from.lng + (lng - from.lng) * k, from.lat + (lat - from.lat) * k]);
      if (t < 1) entry.raf = requestAnimationFrame(step); else entry.raf = 0;
    };
    entry.raf = requestAnimationFrame(step);
  }

  function apply(){
    if (!loaded || !state) return;
    map.getSource("route").setData(state.route.length > 1 ? line(state.route) : empty);
    var plannedLine = state.planned.length ? (state.route.length ? [state.route[state.route.length - 1]].concat(state.planned) : state.planned) : [];
    map.getSource("planned").setData(plannedLine.length > 1 ? line(plannedLine) : empty);
    map.getSource("trails").setData({ type: "FeatureCollection", features: state.trails.filter(function(t){ return t.points.length > 1; }).map(function(t){ var f = line(t.points); f.properties.color = t.color; return f; }) });
    map.getSource("areas").setData({ type: "FeatureCollection", features: state.markers.filter(function(m){ return m.kind === "live" && m.accuracy && m.accuracy >= 300; }).map(function(m){ var f = circle(m.lat, m.lng, Math.min(m.accuracy, 5000)); f.properties.color = m.color; return f; }) });
    var seen = {};
    state.markers.forEach(function(m){
      seen[m.id] = true;
      var key = JSON.stringify([m.kind, m.color, m.label, m.avatarUrl, m.planned, m.current]);
      var entry = markers[m.id];
      if (entry && entry.key !== key) { entry.marker.remove(); entry = null; }
      if (!entry) {
        var marker = new maplibregl.Marker({ element: markerEl(m), anchor: "center" }).setLngLat([m.lng, m.lat]).addTo(map);
        markers[m.id] = { marker: marker, key: key, raf: 0 };
      } else {
        var at = entry.marker.getLngLat();
        if (Math.abs(at.lat - m.lat) > 1e-7 || Math.abs(at.lng - m.lng) > 1e-7) animateTo(entry, m.lat, m.lng);
      }
    });
    Object.keys(markers).forEach(function(id){ if (!seen[id]) { markers[id].marker.remove(); delete markers[id]; } });
    if (O.fitOnFirst && !fitted) { fitted = true; fit(false); }
  }

  function allPoints(){
    if (!state) return [];
    return state.markers.map(function(m){ return [m.lng, m.lat]; }).concat(state.planned.map(function(p){ return [p.lng, p.lat]; }));
  }
  function fit(animate){
    var pts = allPoints(); if (!pts.length) return;
    if (pts.length === 1) { map.easeTo({ center: pts[0], zoom: Math.max(map.getZoom(), 14), duration: animate ? 650 : 0 }); return; }
    var b = new maplibregl.LngLatBounds(pts[0], pts[0]); pts.forEach(function(p){ b.extend(p); });
    var w = window.innerWidth, h = window.innerHeight, pad = Math.max(24, Math.min(70, Math.min(w, h) * .18));
    map.fitBounds(b, { padding: pad, maxZoom: 15.5, duration: animate ? 700 : 0 });
  }

  window.__sophiaMap = {
    update: function(s){ state = s; apply(); },
    command: function(c){
      if (!loaded) { queue.push(c); return; }
      if (c.type === "fit") fit(c.animate !== false);
      else if (c.type === "focus") { var e = markers[c.id]; if (e) map.easeTo({ center: e.marker.getLngLat(), zoom: c.zoom || Math.max(map.getZoom(), 15), duration: 650 }); }
      else if (c.type === "center") map.easeTo({ center: [c.lng, c.lat], zoom: c.zoom || map.getZoom(), duration: c.animate === false ? 0 : 650 });
    },
    snapshot: function(job){
      var done = false;
      var finish = function(){
        if (done) return; done = true;
        var data = null; try { data = map.getCanvas().toDataURL("image/jpeg", .82); } catch(e) {}
        post({ type: "snapshot", id: job.id, data: data });
      };
      var go = function(){ map.jumpTo({ center: [job.lng, job.lat], zoom: job.zoom }); map.once("idle", finish); setTimeout(finish, 8000); };
      if (loaded) go(); else queue.push({ type: "__snap", job: job });
    }
  };

  map.on("load", function(){
    addLayers(); loaded = true; apply();
    var q = queue; queue = [];
    q.forEach(function(c){ if (c.type === "__snap") window.__sophiaMap.snapshot(c.job); else window.__sophiaMap.command(c); });
    post({ type: "ready" });
  });
  if (O.mode === "pick") {
    document.getElementById("cross").style.display = "block";
    var report = function(){ var c = map.getCenter(); post({ type: "center", lat: c.lat, lng: c.lng, zoom: map.getZoom() }); };
    map.on("movestart", function(){ document.body.classList.add("moving"); });
    map.on("moveend", function(){ document.body.classList.remove("moving"); report(); });
    map.on("click", function(e){ map.easeTo({ center: e.lngLat, duration: 450 }); });
    map.once("load", report);
  }
})();
`;

function crossSvg(accent: string) {
  return '<svg id="cross" viewBox="0 0 34 46" xmlns="http://www.w3.org/2000/svg"><path d="M17 45c0 0 15-15.6 15-27A15 15 0 0 0 2 18c0 11.4 15 27 15 27z" fill="' + accent + '" stroke="#fff" stroke-width="2.5"/><circle cx="17" cy="18" r="5.5" fill="#fff"/></svg>';
}

/** The full page. libs = MapLibre's JS and CSS (inlined; the runtime never loads code from the network). */
export function buildMapHtml(libs: { js: string; css: string; rtl?: string }, options: MapOptions) {
  const accent = /^#[0-9a-f]{3,8}$/i.test(options.accent) ? options.accent : "#A855F7";
  const bg = MAP_LOADING_BG;
  const ink = "#ffffff"; // labels and planned pins sit on satellite imagery in both themes
  const page = { ...options, accent, style: satelliteStyle(options.lang === "ar" ? "ar" : "en") };
  const csp = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; child-src blob:; style-src 'unsafe-inline'; img-src data: blob: https:; connect-src " + MAP_HOSTS.map((host) => "https://" + host).join(" ") + "; font-src data:";
  return "<!doctype html><html><head><meta charset=\"utf-8\">"
    + "<meta http-equiv=\"Content-Security-Policy\" content=\"" + csp + "\">"
    + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no\">"
    + "<style>" + libs.css.replace(/<\/style/gi, "<\\/style") + "</style>"
    + "<style>:root{--bg:" + bg + ";--ink:" + ink + ";}" + PAGE_CSS + "</style></head><body>"
    + "<div id=\"map\"></div>" + crossSvg(accent)
    + "<script>" + libs.js.replace(/<\/script/gi, "<\\/script") + "<\/script>"
    + "<script>window.__OPTIONS__=" + scriptJson(page) + ";" + (libs.rtl ? "window.__RTL_SRC__=" + scriptJson(libs.rtl) + ";" : "") + "<\/script>"
    + "<script>" + PAGE_SCRIPT + "<\/script>"
    + "</body></html>";
}
