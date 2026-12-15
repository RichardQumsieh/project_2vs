import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION, appendTrail, boundsOf, buildMapHtml, isMapNavigationAllowed, mapCommandScript, mapUpdateScript, parseMapEvent, safeAvatarUrl,
  scriptJson, snapshotKey, styleUrl, zoomFor, satelliteStyle, SATELLITE_TILES,
} from "./journey-map-html";
import { MAPLIBRE_CSS, MAPLIBRE_JS, MAPLIBRE_VERSION, MAP_RTL_PLUGIN_JS } from "./map-libs.generated";

describe("journey map page", () => {
  it("inlines MapLibre and draws the real earth: keyless satellite imagery with OpenFreeMap labels", () => {
    const html = buildMapHtml({ js: "/*lib*/", css: ".x{}" }, { theme: "dark", mode: "view", interactive: true, accent: "#A855F7" });
    expect(html).toContain("/*lib*/");
    expect(html).toContain("World_Imagery");
    expect(html).toContain("https://tiles.openfreemap.org/planet");
    expect(html).not.toContain("tiles.openfreemap.org/styles/dark");
    expect(styleUrl("light")).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(html).not.toMatch(/api[_-]?key|access_token|tile\.openstreetmap\.org/i);
    expect(html).toContain("connect-src https://tiles.openfreemap.org https://server.arcgisonline.com");
    expect(ATTRIBUTION).toContain("OpenStreetMap");
    expect(ATTRIBUTION).toContain("Esri");
    const style = satelliteStyle("en");
    expect(style.layers.map((layer) => layer.id)).toEqual(expect.arrayContaining(["satellite", "places", "roads"]));
    expect(style.sources.satellite.tiles[0]).toBe(SATELLITE_TILES);
  });

  it("labels in the reader's language and shapes Arabic with the bundled RTL plugin", () => {
    expect(JSON.stringify(satelliteStyle("ar"))).toContain("name:ar");
    expect(MAP_RTL_PLUGIN_JS.length).toBeGreaterThan(50_000);
    const html = buildMapHtml({ js: "", css: "", rtl: "/*rtl-plugin*/" }, { theme: "dark", mode: "view", interactive: true, accent: "#A855F7", lang: "ar" });
    expect(html).toContain("window.__RTL_SRC__=");
    expect(html).toContain("rtl-plugin");
    expect(html).toContain("setRTLTextPlugin");
    // The plugin is WebAssembly: the page allows compiling wasm but still no eval.
    expect(html).toContain("'wasm-unsafe-eval'");
    expect(html).not.toContain("'unsafe-eval'");
  });

  it("ships the pinned MapLibre build without script-breaking sequences", () => {
    expect(MAPLIBRE_VERSION).toBe("5.24.2");
    expect(MAPLIBRE_JS.length).toBeGreaterThan(500_000);
    expect(MAPLIBRE_CSS).toContain(".maplibregl-map");
    const html = buildMapHtml({ js: "a<\/script>b", css: "c</style>d" }, { theme: "light", mode: "pick", interactive: true, accent: "javascript:alert(1)" });
    expect(html).not.toContain("a<\/script>b");
    expect(html).not.toContain("c</style>d");
    expect(html).not.toContain("javascript:alert");
  });

  it("escapes state so names can't break out of the script", () => {
    const script = mapUpdateScript({ markers: [{ id: "1", kind: "live", lat: 1, lng: 2, color: "#fff", label: "<\/script><img src=x>" }], route: [], planned: [], trails: [] });
    expect(script).not.toContain("<\/script>");
    expect(scriptJson("\u2028")).toBe('"\\u2028"');
    expect(mapCommandScript({ type: "fit" })).toContain('"type":"fit"');
  });

  it("parses only known events from the page", () => {
    expect(parseMapEvent(JSON.stringify({ type: "ready" }))).toEqual({ type: "ready" });
    expect(parseMapEvent(JSON.stringify({ type: "center", lat: 31.9, lng: 35.9, zoom: 12 }))).toEqual({ type: "center", lat: 31.9, lng: 35.9, zoom: 12 });
    expect(parseMapEvent(JSON.stringify({ type: "center", lat: 200, lng: 35.9, zoom: 12 }))).toBeNull();
    expect(parseMapEvent(JSON.stringify({ type: "snapshot", id: "a", data: "javascript:x" }))).toEqual({ type: "snapshot", id: "a", data: null });
    expect(parseMapEvent("not json")).toBeNull();
    expect(parseMapEvent(JSON.stringify({ type: "eval", code: "x" }))).toBeNull();
  });

  it("keeps navigation inside the page and avatars to loadable public images", () => {
    expect(isMapNavigationAllowed("about:blank")).toBe(true);
    expect(isMapNavigationAllowed("https://evil.example/")).toBe(false);
    expect(safeAvatarUrl("https://cdn.example/a.jpg")).toBe("https://cdn.example/a.jpg");
    expect(safeAvatarUrl("/avatars/me")).toBeNull();
    expect(safeAvatarUrl("https://x/\"onload=\"")).toBeNull();
  });

  it("bounds, trails, zoom and snapshot keys", () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([{ lat: 31, lng: 35 }, { lat: 29.5, lng: 35.4 }])).toEqual([[35, 29.5], [35.4, 31]]);
    let trail = appendTrail([], { lat: 31, lng: 35 });
    trail = appendTrail(trail, { lat: 31.00001, lng: 35 });
    expect(trail).toHaveLength(1);
    trail = appendTrail(trail, { lat: 31.001, lng: 35 });
    expect(trail).toHaveLength(2);
    const long = Array.from({ length: 300 }, (_, i) => ({ lat: i * 0.001, lng: 0 })).reduce((acc, p) => appendTrail(acc, p, 50), [] as { lat: number; lng: number }[]);
    expect(long).toHaveLength(50);
    expect(zoomFor("precise")).toBeGreaterThan(zoomFor("coarse"));
    expect(snapshotKey({ lat: 31.123456, lng: 35.1, zoom: 14 }, "dark")).toBe("sat1:dark:31.12346,35.10000@14");
  });
});
