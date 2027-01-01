
/**
 * A tiny, fully offline "Earth" for Studio apps (Sketch → 3D globes and friends).
 *
 * The Studio sandbox has no network, so an app can't download a world map, topojson or an earth
 * texture. This file ships simplified continent outlines (hand-simplified lon/lat polygons, about
 * 3 KB) plus labelled countries as a classic script, "earth.js", that defines window.SophiaEarth.
 * The model is told about it, and a ready-made Earth globe is built from it when the model can't
 * help, so "show me a globe with continents and countries" never fails.
 *
 * Borders are NOT drawn (that needs real geodata); countries are shown as labelled dots.
 */
import { sketchFallbackApp } from "./studio-sketch-scenes.js";
import type { StudioFiles } from "./studio-spec.js";

type Ring = number[]; // lon, lat, lon, lat ...

/** Name and outline of each landmass. */
export const EARTH_LAND: Array<[string, Ring]> = [
  ["Eurasia", [-5.5,36, -9,37, -9.5,39, -8.8,41.8, -9.2,43, -6,43.6, -2,43.4, -1.5,45.5, -4.5,48, -1.5,48.7, -1.5,49.7, 1.5,50.2, 2.5,51, 4,52, 5,53.3, 8,53.7, 8.5,55.5, 8.2,57, 7,58, 5.5,58.8, 5,61, 7,63, 10,64.5, 13,66.5, 15,68.5, 18,70, 23,70.9, 28,71.2, 31,70, 33.5,69.3, 41,67.2, 40,66, 34.5,66.5, 33,66.8, 35,64.5, 37.5,64.5, 40,64.8, 44,66.2, 44,68.3, 54,68.4, 60,69, 66,69.2, 69,68.8, 68,71, 72,72.8, 80,72.5, 86,74, 95,76, 100,77, 105,77.7, 113,75.6, 113,73.7, 120,73, 127,73.5, 131,71, 138,71.5, 150,71.5, 160,69.7, 170,70, 178,69.5, 180,68.8, 180,65, 178,64.5, 177,62.5, 170,60, 163.5,59.8, 162,56.5, 156.5,51, 155.8,57, 150,59.5, 143,59, 139,54.7, 141.2,52.5, 140.5,48.5, 138,46, 135.5,43.5, 133,43, 130,42.3, 129.7,40.8, 128,39, 129.5,37, 129.3,35.3, 126.5,34.5, 126,37.5, 124.5,39.8, 122,40.5, 121,39, 122.5,37, 119,37.2, 120.5,35, 122,31, 121.5,29, 119.5,25.5, 117,23.5, 114,22.3, 110,21, 108,21.5, 106,20, 108.5,15.5, 109,12, 106.5,10, 105,8.7, 103,10.5, 101,12.7, 100,13, 99.5,9.5, 100.8,7, 102,6, 103.3,4, 104,1.5, 103.5,1.4, 101.3,2.8, 100.3,5.5, 98.5,8, 98.5,10, 97.8,13, 97.5,16.5, 94.5,16, 94,19, 92.5,20, 91,22.5, 89,22, 87,21.5, 82,17, 80,15.5, 80,10, 77.5,8, 76,9, 73,16, 72.5,21, 68,23.5, 66.5,25.4, 61.5,25.2, 57,25.5, 56,27, 52.5,27.5, 50,30, 48,30, 48.5,28.5, 50,26.5, 51,26, 51.5,24.5, 54,24.2, 56.3,26.3, 57,24, 59.8,22.5, 58.5,20.5, 55,17.8, 52,16, 49,14.5, 45,13, 43.5,12.7, 42,16, 38,24, 34.8,28, 34.9,29.5, 34.2,31.3, 35,33, 36,36.6, 32.5,36.1, 30,36.3, 27.5,37, 26.5,38, 26,40.5, 24,40.5, 24,38, 22,36.5, 21,38.5, 19.5,40.3, 19,42, 16,43.5, 13.5,45.5, 12.3,45.3, 12.5,44, 14,42.2, 16,41.5, 18.5,40.2, 17,39, 16,38, 15.7,40, 14,40.8, 12,41.8, 10.5,43, 9,44.3, 7,43.7, 4,43.4, 3,42.3, 0,40, -0.5,38.5, -2,36.8]],
  ["Russia east", [-180,68.8, -175,67.5, -170,66, -170,65.5, -172,64.5, -177,65.2, -180,65]],
  ["North America", [-168,65.5, -166,68.5, -156.5,71.3, -141,69.7, -128,70, -115,68.5, -108,68, -96,68.5, -95,72, -86,69.5, -82,69.5, -81,67, -87,64.5, -93,61.5, -94.5,59, -92.5,57, -88,56, -82.5,55, -82,52.5, -79,51.5, -78.8,55, -77,60, -78,62.3, -73,62, -70,60.5, -65,60.3, -61.5,56.5, -57,53, -56,51.5, -60,50.2, -66,50.2, -70,47, -65,48.8, -64.5,46, -61,45.5, -66,43.8, -70,43.5, -70,41.7, -74,40.5, -76,38, -75.5,35.5, -78,33.8, -81,31.5, -80,27, -80.3,25.2, -81.5,25.8, -82.8,28, -84,30, -87,30.4, -90,29.2, -93.5,29.7, -97,27.8, -97.5,24, -97.8,21, -96,19, -94.5,18.2, -91,18.7, -90.5,21, -87,21.5, -88,18, -88.3,16, -84,15.8, -83.3,12.5, -83.7,10.5, -81.5,8.8, -79.5,9.5, -77.5,8.5, -80,7.3, -82.8,8.2, -85.7,10, -87.5,13, -92,14.5, -96,15.8, -99,16.8, -105.5,19.8, -105.5,22.5, -109,25.5, -112.4,29.3, -114.8,31.7, -114.6,30, -112.3,27, -110,23.2, -112,24.8, -114.5,27.5, -115.8,30, -117,32.5, -118.5,34, -120.6,34.6, -122.5,37.5, -124,40.3, -124.2,43, -124,46.2, -123.5,48.4, -127,50.8, -130,54.5, -134,58, -139,59.8, -144,60, -148,60.5, -152,59, -154,57.5, -158,56.3, -162,55, -165,54.5, -160,58.5, -162,60, -165,62, -166,64.5]],
  ["Greenland", [-73,78, -62,82, -40,83.5, -20,82, -18,77, -20,72, -22,70, -26,68, -33,67.5, -40,65, -43,60, -48,61, -51,64, -54,67, -54,70, -58,75.5, -66,76]],
  ["South America", [-77.5,8.5, -75.5,10.8, -72,12, -71.5,10.5, -68,10.5, -64,10.5, -61,10.6, -60,8.5, -57,6, -52.5,5, -50,1.5, -50,-0.5, -45,-1.5, -41,-2.8, -37,-4.8, -35,-7, -35,-9, -37.5,-12, -39,-15, -39.5,-18, -41,-22, -44,-23, -48,-25.5, -48.8,-28.5, -52,-32, -54,-34.5, -58,-34, -57,-36.5, -62,-39, -65,-41, -64,-43, -66,-45.5, -67.5,-46.5, -66,-48, -69,-51, -68.5,-52.5, -70,-54, -67.5,-55, -72,-54, -74.5,-51, -75.5,-47, -74,-42, -73.5,-37, -71.5,-32, -71.5,-27, -70.2,-18.5, -75,-15, -77,-12, -79.5,-7.5, -81,-5, -80,-2.5, -80.5,0, -78.5,2, -77.5,4.5]],
  ["Africa", [-5.8,35.8, -2,35.2, 3,36.8, 10,37.3, 11,35, 10,33.5, 15,32.3, 20,32, 20,30.5, 24,32, 29,31, 32.3,31.2, 32.6,29.9, 33.5,27, 35.5,24, 37.3,20, 38.8,16, 41,14.5, 43.2,12.5, 44.5,10.5, 48,11.2, 51.3,11.8, 51,10.5, 48,5, 44,1, 41.5,-2, 39.5,-5, 39.3,-8, 40.5,-11, 40.5,-15, 37,-18, 35,-20, 35.5,-24, 32.8,-26, 32.5,-28.5, 30,-31.5, 27.5,-33.5, 24,-34.2, 20,-34.8, 18.4,-34, 17.5,-30.5, 15.2,-27, 14.5,-22.5, 12,-17.5, 13.5,-12, 12.5,-6, 9,-1, 9.5,3.5, 8.5,4.7, 5,5.8, 1,6, -2,4.8, -5,5.2, -8,4.5, -11.5,7, -13.5,9.5, -16.7,12.5, -17.5,14.7, -16.5,19, -17,21.2, -15,24.5, -13,27.5, -10,29.5, -9.8,31.5, -8.5,33.5]],
  ["Madagascar", [49.3,-12, 50.5,-15.5, 49.5,-18, 47.2,-24.8, 45,-25.5, 43.7,-23, 44.3,-19.5, 46.5,-15.7]],
  ["Australia", [113.5,-22, 114,-26, 115,-34, 118,-35, 123.5,-34, 129,-31.5, 131.5,-31.5, 135,-34.8, 138,-35, 140,-38, 144,-38.5, 147,-38.5, 150,-37.2, 153,-31, 153.5,-28, 153,-25, 149.5,-22, 146,-18.8, 145.3,-15, 143.5,-14, 142.5,-10.8, 141.5,-13, 141.5,-17, 139.5,-17.5, 136.5,-15.5, 137,-12, 135,-12, 132.5,-11.5, 130,-13, 129.5,-15, 126.5,-14, 123.5,-17, 122,-18, 119,-20, 116,-21]],
  ["Tasmania", [144.7,-40.8, 148.3,-40.9, 147.9,-43.2, 146,-43.5]],
  ["New Zealand N", [172.7,-34.5, 175,-37, 178.5,-37.7, 175.5,-41.5, 174.5,-39.5, 173.7,-36.8]],
  ["New Zealand S", [172.7,-40.5, 174.3,-41.7, 171,-44.5, 169,-46.7, 166.5,-46, 168,-44, 171.5,-41.5]],
  ["Great Britain", [-5.5,50, 1.5,51, 1.7,52.8, -0.5,54.5, -2,56, -1.8,57.5, -3,58.6, -5,58.6, -6,57, -5.5,55, -3,54.8, -3,53.4, -4.8,52.5, -5.2,51.7, -3.5,51.3]],
  ["Ireland", [-10,51.8, -6,52, -6,54.2, -8,55.3, -10,54]],
  ["Iceland", [-24,65.5, -21.5,64, -18,63.4, -14,64.5, -13.5,65.5, -16,66.5, -21,66.4]],
  ["Honshu", [130.9,31, 131.5,33.5, 130.5,34, 132.5,35.4, 136,36, 137,37.5, 139.5,39.5, 140,41.2, 141.5,41.3, 142,39.5, 141,37, 140.9,35.7, 139.8,34.9, 137,34.6, 135.2,33.5, 134.5,34.5, 131,33.9]],
  ["Hokkaido", [140,42, 141.5,45.4, 145,44, 143.5,42]],
  ["Sumatra", [95.3,5.5, 98,4, 104,-1, 106,-3, 105.8,-5.8, 102,-4, 98.5,0.5]],
  ["Borneo", [109,1.8, 113,3.2, 117,7, 119,5, 117.5,1, 116.5,-3.5, 114.5,-4, 111,-3, 110,-1.5]],
  ["Java", [105.2,-6.8, 108,-6.5, 112.5,-6.8, 114.5,-7.7, 114,-8.7, 108,-7.8, 105.5,-7]],
  ["Sulawesi", [119.5,-5.5, 120.5,-2.8, 119.8,0.8, 123.5,1, 125,1.5, 121,-0.8, 123,-1, 122,-4, 121,-3.5, 121,-5]],
  ["New Guinea", [131,-0.8, 135,-3.3, 138,-1.5, 141,-2.7, 145.5,-4.5, 147.5,-6.2, 150,-10.4, 147,-10, 144,-7.7, 141,-9.2, 138,-8.3, 137,-5.5, 133.5,-4]],
  ["Luzon", [120.5,18.5, 122.2,18.3, 122,16, 124,13.5, 121,13.6, 120,14.7]],
  ["Mindanao", [122,7, 125.5,9.8, 126.5,7, 125.5,5.8, 123.5,7.2]],
  ["Sri Lanka", [80,9.8, 81.8,7.5, 80.5,5.9, 79.8,7.5]],
  ["Cuba", [-85,21.9, -82,23.1, -79,22.5, -77,21.2, -74.2,20.2, -77.5,19.9, -80,21.6]],
  ["Hispaniola", [-74.4,18.5, -72.5,19.9, -69.9,19.7, -68.4,18.5, -71.5,17.6]],
  ["Antarctica", [-180,-90, -180,-78, -160,-78.5, -130,-74, -100,-73.5, -75,-73, -70,-68, -62,-64.5, -58,-63.5, -60,-66, -65,-70, -60,-75, -45,-78.5, -30,-78, -15,-72, 0,-70, 20,-70, 40,-68, 60,-67, 70,-68, 90,-66, 110,-66, 130,-66, 150,-68, 165,-71, 170,-77, 180,-78, 180,-90]],
];

/** Inland seas, drawn in the ocean colour on top of the land. */
export const EARTH_SEAS: Ring[] = [
  [47,45, 50,46, 53,45, 53,41, 54,37.5, 50,37, 49,40, 47.5,43],
  [28,41.2, 28.7,43.5, 30,45.5, 33,46, 35,45, 37.5,44.5, 41.5,41.5, 36,41.5, 32,41.8],
  [10.9,54.5, 14,53.9, 19,54.4, 21.2,55.2, 21,56.8, 21.6,57.6, 24,57.1, 24.5,58.3, 23.5,59.2, 28,59.5, 30.2,59.9, 28,60.6, 22,59.9, 21.5,61, 21.2,62.8, 25,65.1, 24,65.8, 21.5,65.4, 20,63.2, 17.2,61.2, 17.5,60.3, 18.9,59.6, 18.3,58.6, 16.6,56.9, 16.1,56.2, 14.3,55.4, 12.9,55.4, 12.4,56.3, 11.5,57, 10.4,56.9, 10.5,56],
  [-95,60, -91,57, -85,55, -80,52, -79,55, -87,57, -94,59],
];

/** Continent names: name, lat, lon. */
export const EARTH_CONTINENTS: Array<[string, number, number]> = [
  ["ASIA", 50, 90], ["EUROPE", 52, 18], ["AFRICA", 5, 20], ["NORTH AMERICA", 48, -102], ["SOUTH AMERICA", -14, -60], ["OCEANIA", -25, 134], ["ANTARCTICA", -80, 20],
];

/** Labelled countries: name, lat, lon. */
export const EARTH_COUNTRIES: Array<[string, number, number]> = [
  ["USA", 39, -98], ["Canada", 58, -105], ["Mexico", 23.5, -102], ["Cuba", 21.8, -79], ["Colombia", 4, -73], ["Venezuela", 7, -66], ["Peru", -9, -75], ["Brazil", -10, -52], ["Bolivia", -17, -64.5], ["Chile", -35, -71.5], ["Argentina", -36, -65],
  ["Greenland", 73, -42], ["Iceland", 65, -18.5], ["UK", 54, -2.5], ["Ireland", 53.2, -8], ["France", 46.5, 2.5], ["Spain", 40, -3.7], ["Germany", 51, 10.3], ["Italy", 42.8, 12.5], ["Poland", 52, 19.4], ["Sweden", 62, 15], ["Ukraine", 49, 31.5], ["Turkey", 39, 35], ["Russia", 61, 95],
  ["Morocco", 32, -6], ["Algeria", 28, 2.5], ["Libya", 27, 17], ["Egypt", 26.5, 30], ["Sudan", 15.5, 30], ["Nigeria", 9.5, 8.5], ["Ethiopia", 8.5, 39.5], ["DR Congo", -2, 23.5], ["Kenya", 0.5, 37.8], ["Tanzania", -6.3, 34.8], ["Angola", -12, 17.5], ["South Africa", -29, 24.5], ["Madagascar", -19.5, 46.8],
  ["Jordan", 31.2, 36.5], ["Saudi Arabia", 24, 45], ["Iraq", 33, 43.5], ["Iran", 32.5, 54.5], ["Afghanistan", 33.8, 66], ["Pakistan", 30, 69.5], ["India", 22, 79], ["Kazakhstan", 48, 67], ["Mongolia", 46.8, 103], ["China", 35, 103], ["Myanmar", 21, 96.5], ["Thailand", 15, 101], ["Vietnam", 15.5, 107.5], ["Malaysia", 4, 102], ["Indonesia", -2.5, 117], ["Philippines", 12.5, 122], ["S. Korea", 36.4, 127.9], ["Japan", 36.5, 138.5],
  ["Australia", -25, 134], ["New Zealand", -42.5, 172],
];

const flat = (rings: Ring[]) => JSON.stringify(rings);

/** The painter and helpers. Plain ES5 so it runs in any WebView; data is injected by earthScript(). */
const EARTH_RUNTIME = [
  "var D = window.__SOPHIA_EARTH_DATA__; delete window.__SOPHIA_EARTH_DATA__;",
  "function xy(c, lon, lat) { return [(lon + 180) / 360 * c.width, (90 - lat) / 180 * c.height]; }",
  "function trace(g, c, ring) { g.beginPath(); for (var i = 0; i < ring.length; i += 2) { var p = xy(c, ring[i], ring[i + 1]); if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); } g.closePath(); }",
  "function paint(canvas, options) {",
  "  options = options || {};",
  "  var g = canvas.getContext('2d'), w = canvas.width, h = canvas.height, night = options.style === 'night';",
  "  var sea = g.createLinearGradient(0, 0, 0, h);",
  "  if (night) { sea.addColorStop(0, '#07122e'); sea.addColorStop(0.5, '#0b2a5b'); sea.addColorStop(1, '#07122e'); }",
  "  else { sea.addColorStop(0, '#1e3a8a'); sea.addColorStop(0.5, '#0ea5e9'); sea.addColorStop(1, '#1e3a8a'); }",
  "  g.fillStyle = sea; g.fillRect(0, 0, w, h);",
  "  if (options.grid !== false) {",
  "    g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = Math.max(1, w / 1400); g.beginPath();",
  "    for (var lon = -150; lon <= 180; lon += 30) { var a = xy(canvas, lon, 90), b = xy(canvas, lon, -90); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }",
  "    for (var lat = -60; lat <= 60; lat += 30) { var c1 = xy(canvas, -180, lat), c2 = xy(canvas, 180, lat); g.moveTo(c1[0], c1[1]); g.lineTo(c2[0], c2[1]); }",
  "    g.stroke();",
  "  }",
  "  var land = g.createLinearGradient(0, 0, 0, h);",
  "  if (night) { land.addColorStop(0, '#1f3b2d'); land.addColorStop(1, '#2b4a38'); } else { land.addColorStop(0, '#d7e6c0'); land.addColorStop(0.3, '#6fae5a'); land.addColorStop(0.55, '#c9b56a'); land.addColorStop(0.8, '#4f9a55'); land.addColorStop(1, '#eef3f8'); }",
  "  g.fillStyle = land; g.strokeStyle = night ? 'rgba(160,220,190,0.55)' : 'rgba(30,60,40,0.55)'; g.lineWidth = Math.max(1, w / 1000); g.lineJoin = 'round';",
  "  for (var i = 0; i < D.land.length; i++) { trace(g, canvas, D.land[i][1]); g.fill(); g.stroke(); }",
  "  g.fillStyle = night ? '#0b2a5b' : '#2f7fd0';",
  "  for (var s = 0; s < D.seas.length; s++) { trace(g, canvas, D.seas[s]); g.fill(); g.stroke(); }",
  "  if (options.labels !== false) {",
  "    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';",
  "    var big = Math.round(w / 64), small = Math.round(w / 118);",
  "    g.font = '800 ' + big + 'px system-ui, sans-serif'; g.lineWidth = big / 4; g.strokeStyle = 'rgba(0,20,40,0.55)'; g.fillStyle = 'rgba(255,255,255,0.78)';",
  "    for (var k = 0; k < D.continents.length; k++) { var q = xy(canvas, D.continents[k][2], D.continents[k][1]); g.strokeText(D.continents[k][0], q[0], q[1]); g.fillText(D.continents[k][0], q[0], q[1]); }",
  "    g.font = '700 ' + small + 'px system-ui, sans-serif'; g.lineWidth = small / 3.2;",
  "    for (var n = 0; n < D.countries.length; n++) { var m = xy(canvas, D.countries[n][2], D.countries[n][1]); g.fillStyle = '#ffe27a'; g.beginPath(); g.arc(m[0], m[1] - small * 0.9, small * 0.22, 0, 6.2832); g.fill(); g.strokeStyle = 'rgba(0,20,40,0.75)'; g.fillStyle = '#ffffff'; g.strokeText(D.countries[n][0], m[0], m[1]); g.fillText(D.countries[n][0], m[0], m[1]); }",
  "  }",
  "  return canvas;",
  "}",
  "function texture(THREE, options) {",
  "  options = options || {};",
  "  var canvas = document.createElement('canvas'); canvas.width = options.width || 2048; canvas.height = canvas.width / 2;",
  "  paint(canvas, options);",
  "  var tex = new THREE.CanvasTexture(canvas); if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; return tex;",
  "}",
  "function latLonToVector3(THREE, lat, lon, radius) {",
  "  var phi = (lon + 180) * Math.PI / 180, theta = (90 - lat) * Math.PI / 180, r = radius || 1;",
  "  return new THREE.Vector3(-r * Math.cos(phi) * Math.sin(theta), r * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta));",
  "}",
  "window.SophiaEarth = { land: D.land, countries: D.countries, continents: D.continents, paint: paint, texture: texture, latLonToVector3: latLonToVector3 };",
].join("\n");

/** earth.js: a classic script that defines window.SophiaEarth. About 12 KB. */
export function earthScript(): string {
  const data = "{land:" + JSON.stringify(EARTH_LAND) + ",seas:" + flat(EARTH_SEAS) + ",continents:" + JSON.stringify(EARTH_CONTINENTS) + ",countries:" + JSON.stringify(EARTH_COUNTRIES) + "}";
  return "(function () {\nwindow.__SOPHIA_EARTH_DATA__ = " + data + ";\n" + EARTH_RUNTIME + "\n})();\n";
}

/** What the model is told about earth.js. */
export const EARTH_DOC = [
  "EARTH LIBRARY: the app already contains earth.js (a classic script, loaded before app.js). It works fully offline and defines window.SophiaEarth:",
  "SophiaEarth.texture(THREE, { width?: 2048, style?: 'day' | 'night', labels?: boolean, grid?: boolean }) -> THREE.CanvasTexture of a world map (oceans, continents, lakes, a lat/lon grid, continent names and ~55 labelled countries; country borders are not drawn).",
  "SophiaEarth.paint(canvas, options) draws the same map onto any 2:1 canvas (use it to add your own overlays on top). SophiaEarth.latLonToVector3(THREE, lat, lon, radius) -> Vector3 on a THREE.SphereGeometry globe, for markers, pins and arcs.",
  "SophiaEarth.land (list of [name, [lon,lat,lon,lat,...]]), SophiaEarth.countries ([name, lat, lon]) and SophiaEarth.continents expose the data.",
  "Use it for globes, maps, continents, countries and world views. Never download maps, topojson, geojson or textures (there is no network) and never use THREE.TextureLoader with a URL.",
].join("\n");

/** The user wants a map, globe, continents or countries (so earth.js is worth adding). */
export const EARTH_ASK = /\b(globe|earth|world|planet|continents?|countr(?:y|ies)|map|atlas|geograph\w*|nations?)\b/i;
export const EARTH_FILE = "earth.js";

/** Make sure index.html loads earth.js right before app.js (or at the end of the body). */
export function ensureEarthWiring(files: StudioFiles): StudioFiles {
  const html = files["index.html"] ?? "";
  if (typeof files[EARTH_FILE] !== "string" || /src\s*=\s*["']earth\.js["']/i.test(html)) return files;
  const tag = "<script src=\"earth.js\"><\/script>";
  const app = html.search(/<script\b[^>]*\bsrc\s*=\s*["']app\.js["']/i);
  const next = app >= 0 ? html.slice(0, app) + tag + html.slice(app)
    : /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tag + "</body>")
    : html + tag;
  return { ...files, "index.html": next };
}

/** Add earth.js (and its script tag) to an app's files. */
export function withEarth(files: StudioFiles): StudioFiles {
  return ensureEarthWiring({ ...files, [EARTH_FILE]: earthScript() });
}

export function wantsEarth(prompt: string) {
  return EARTH_ASK.test(prompt);
}

const EARTH_APP = [
  "(function () {",
  "  var THREE = window.THREE;",
  "  function fail(message) { var p = document.createElement('p'); p.className = 'err'; p.textContent = String(message || ''); document.body.textContent = ''; document.body.appendChild(p); }",
  "  if (!THREE || !window.SophiaOrbit || !window.SophiaEarth) { fail('The 3D engine is not available in this version of Sophia. Update the app to view this scene.'); return; }",
  "  var renderer;",
  "  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch (e) { fail('3D graphics are not available on this device.'); return; }",
  "  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));",
  "  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;",
  "  document.getElementById('stage').appendChild(renderer.domElement);",
  "  document.getElementById('title').textContent = '🌍 Earth';",
  "  var scene = new THREE.Scene();",
  "  var camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);",
  "  var orbit = SophiaOrbit.attach(camera, renderer.domElement, { distance: 4.2, autoRotate: true, autoRotateSpeed: 0.6, minDistance: 2, maxDistance: 9 });",
  "  scene.add(new THREE.AmbientLight(0xffffff, 1.0));",
  "  var sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(4, 3, 5); scene.add(sun);",
  "  var stars = new THREE.BufferGeometry(); var pts = [];",
  "  for (var i = 0; i < 600; i++) { var r = 20 + Math.random() * 20, t = Math.random() * Math.PI * 2, p = Math.acos(2 * Math.random() - 1); pts.push(r * Math.sin(p) * Math.cos(t), r * Math.cos(p), r * Math.sin(p) * Math.sin(t)); }",
  "  stars.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));",
  "  scene.add(new THREE.Points(stars, new THREE.PointsMaterial({ color: 0xffffff, size: 0.08, transparent: true, opacity: 0.8 })));",
  "  var globe = new THREE.Mesh(new THREE.SphereGeometry(1.3, 96, 64), new THREE.MeshStandardMaterial({ map: SophiaEarth.texture(THREE, { width: 2048 }), roughness: 0.8, metalness: 0 }));",
  "  scene.add(globe);",
  "  var air = new THREE.Mesh(new THREE.SphereGeometry(1.4, 64, 48), new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.16, side: THREE.BackSide }));",
  "  scene.add(air);",
  "  function resize() { var w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }",
  "  window.addEventListener('resize', resize); resize();",
  "  var spin = document.getElementById('spin');",
  "  function paintSpin() { spin.className = orbit.autoRotate ? 'on' : ''; }",
  "  spin.onclick = function () { orbit.setAutoRotate(!orbit.autoRotate); paintSpin(); }; paintSpin();",
  "  document.getElementById('reset').onclick = function () { orbit.reset(); paintSpin(); };",
  "  var clock = new THREE.Clock();",
  "  function loop() { var dt = clock.getDelta(); orbit.update(dt); renderer.render(scene, camera); requestAnimationFrame(loop); }",
  "  loop();",
  "})();",
].join("\n");

const PLACEHOLDER_IMAGE = "data:image/png;base64,AA==";

/**
 * A ready-made Earth globe for a Sketch → 3D app: oceans, continents and labelled countries, drag to
 * rotate. Keeps the app's sketch.js (so it stays a sketch app) but does not draw the sketch.
 */
export function earthGlobeFiles(current: StudioFiles): StudioFiles {
  const shell = sketchFallbackApp("globe", PLACEHOLDER_IMAGE).files;
  return withEarth({
    "index.html": shell["index.html"]!,
    "style.css": shell["style.css"]!,
    "app.js": EARTH_APP,
    ...(typeof current["sketch.js"] === "string" ? { "sketch.js": current["sketch.js"] } : {}),
  });
}
