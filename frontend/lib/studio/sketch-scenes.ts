/**
 * Ready-made, offline three.js scenes built from a finger sketch (Sketch to 3D). Shared byte-for-byte
 * by the server (fallback when the model can't help) and the phone (no network at all), so a sketch
 * never just fails. Keep this file free of imports: it is mirrored to frontend/lib/studio/sketch-scenes.ts.
 */

type SceneFiles = { [path: string]: string };

/** The sketch ships inside the app as a classic script so it works offline in the sandbox. */
export function sketchScript(image: string) {
  return "window.SKETCH = " + JSON.stringify(image) + ";\n";
}

export type SketchShape = "globe" | "cube" | "cutout";

/** Which ready-made scene fits the prompt when the model can't help. */
export function pickSketchShape(prompt: string): SketchShape {
  const text = prompt.toLowerCase();
  if (/\b(globe|planet|earth|world|ball|sphere|moon|sun|orb|mars|jupiter)\b/.test(text)) return "globe";
  if (/\b(cube|box|dice|die|crate|block|gift)\b/.test(text)) return "cube";
  return "cutout";
}

const SHAPE_NAMES: Record<SketchShape, { name: string; emoji: string; description: string }> = {
  globe: { name: "Sketch Globe", emoji: "🌍", description: "Your sketch wrapped around a spinning 3D globe. Drag to rotate, pinch to zoom." },
  cube: { name: "Sketch Cube", emoji: "🧊", description: "Your sketch on every side of a floating 3D cube. Drag to rotate, pinch to zoom." },
  cutout: { name: "Sketch in 3D", emoji: "✏️", description: "Your drawing extruded into a floating 3D model. Drag to rotate, pinch to zoom." },
};

const FALLBACK_HTML = [
  "<!doctype html>",
  "<html><head><meta charset=\"utf-8\"><link rel=\"stylesheet\" href=\"style.css\"></head>",
  "<body>",
  "<div id=\"stage\"></div>",
  "<div class=\"top\"><span id=\"title\"></span></div>",
  "<div class=\"bar\"><span class=\"hint\">Drag to rotate · pinch to zoom</span>",
  "<button id=\"spin\" aria-label=\"Toggle auto-rotate\">⟳ Auto</button><button id=\"reset\" aria-label=\"Reset view\">⌖ Reset</button></div>",
  "<script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script><script src=\"sketch.js\"><\/script><script src=\"app.js\"><\/script>",
  "</body></html>",
].join("\n");

const FALLBACK_CSS = [
  "html,body{margin:0;height:100%;overflow:hidden;background:radial-gradient(circle at 50% 30%,#1e1b4b,#05060a 70%);color:#eef;font:15px system-ui,sans-serif;touch-action:none;user-select:none}",
  "#stage,#stage canvas{position:fixed;inset:0;width:100%;height:100%;display:block}",
  ".top{position:fixed;left:0;right:0;top:calc(env(safe-area-inset-top) + 12px);text-align:center;font-weight:700;font-size:17px;text-shadow:0 2px 8px #000}",
  ".bar{position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 12px);display:flex;gap:8px;align-items:center;padding:6px 8px;border-radius:16px;background:rgba(20,20,35,.6);backdrop-filter:blur(10px)}",
  ".hint{flex:1;opacity:.75;font-size:13px}",
  "button{min-height:44px;min-width:44px;padding:0 12px;border:0;border-radius:12px;background:rgba(255,255,255,.14);color:#fff;font-weight:700}",
  "button.on{background:#7c3aed}",
  ".err{padding:24px;text-align:center}",
].join("\n");

/** Shared scene setup for the ready-made scenes. Plain ES5-ish code with single quotes. */
const FALLBACK_COMMON = [
  "(function () {",
  "  var THREE = window.THREE;",
  "  function fail(message) { var p = document.createElement('p'); p.className = 'err'; p.textContent = String(message || ''); document.body.textContent = ''; document.body.appendChild(p); }",
  "  if (!THREE || !window.SophiaOrbit) { fail('The 3D engine is not available in this version of Sophia. Update the app to view this scene.'); return; }",
  "  var renderer;",
  "  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch (e) { fail('3D graphics are not available on this device.'); return; }",
  "  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));",
  "  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;",
  "  document.getElementById('stage').appendChild(renderer.domElement);",
  "  var scene = new THREE.Scene();",
  "  var camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);",
  "  var orbit = SophiaOrbit.attach(camera, renderer.domElement, { distance: 4.2, autoRotate: true, autoRotateSpeed: 0.6, minDistance: 2, maxDistance: 9 });",
  "  scene.add(new THREE.AmbientLight(0xffffff, 0.9));",
  "  var sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(4, 3, 5); scene.add(sun);",
  "  var rim = new THREE.DirectionalLight(0x8b5cf6, 1.2); rim.position.set(-4, -2, -3); scene.add(rim);",
  "  var stars = new THREE.BufferGeometry(); var pts = [];",
  "  for (var i = 0; i < 600; i++) { var r = 20 + Math.random() * 20, t = Math.random() * Math.PI * 2, p = Math.acos(2 * Math.random() - 1); pts.push(r * Math.sin(p) * Math.cos(t), r * Math.cos(p), r * Math.sin(p) * Math.sin(t)); }",
  "  stars.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));",
  "  scene.add(new THREE.Points(stars, new THREE.PointsMaterial({ color: 0xffffff, size: 0.08, transparent: true, opacity: 0.8 })));",
  "  function resize() { var w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }",
  "  window.addEventListener('resize', resize); resize();",
  "  var spin = document.getElementById('spin');",
  "  function paintSpin() { spin.className = orbit.autoRotate ? 'on' : ''; }",
  "  spin.onclick = function () { orbit.setAutoRotate(!orbit.autoRotate); paintSpin(); }; paintSpin();",
  "  document.getElementById('reset').onclick = function () { orbit.reset(); paintSpin(); };",
  "  function texture(canvas) { var tex = new THREE.CanvasTexture(canvas); if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; return tex; }",
  "  function load(done) { var img = new Image(); img.onload = function () { done(img); }; img.onerror = function () { done(null); }; img.src = window.SKETCH || ''; if (!window.SKETCH) done(null); }",
  "  function inkCanvas(img, w, h) {",
  "    var c = document.createElement('canvas'); c.width = w; c.height = h; var g = c.getContext('2d');",
  "    if (img) { g.drawImage(img, 0, 0, w, h); var d = g.getImageData(0, 0, w, h), a = d.data;",
  "      for (var k = 0; k < a.length; k += 4) { var light = (a[k] + a[k + 1] + a[k + 2]) / 3; var alpha = Math.max(0, Math.min(255, (235 - light) * 4)); a[k + 3] = alpha; }",
  "      g.putImageData(d, 0, 0); }",
  "    return c;",
  "  }",
  "  var clock = new THREE.Clock(); var tick = function () {};",
  "  function loop() { var dt = clock.getDelta(), t = clock.elapsedTime; tick(t, dt); orbit.update(dt); renderer.render(scene, camera); requestAnimationFrame(loop); }",
].join("\n");

const FALLBACK_SHAPES: Record<SketchShape, string> = {
  globe: [
    "  load(function (img) {",
    "    var c = document.createElement('canvas'); c.width = 1024; c.height = 512; var g = c.getContext('2d');",
    "    var sea = g.createLinearGradient(0, 0, 0, 512); sea.addColorStop(0, '#1e3a8a'); sea.addColorStop(0.5, '#0ea5e9'); sea.addColorStop(1, '#1e3a8a');",
    "    g.fillStyle = sea; g.fillRect(0, 0, 1024, 512);",
    "    var ink = inkCanvas(img, 512, 512); g.globalAlpha = 0.95; g.drawImage(ink, 0, 0, 512, 512); g.drawImage(ink, 512, 0, 512, 512);",
    "    var globe = new THREE.Mesh(new THREE.SphereGeometry(1.3, 96, 64), new THREE.MeshStandardMaterial({ map: texture(c), roughness: 0.65, metalness: 0.05 }));",
    "    scene.add(globe);",
    "    var air = new THREE.Mesh(new THREE.SphereGeometry(1.42, 64, 48), new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.14, side: THREE.BackSide }));",
    "    scene.add(air);",
    "    var moon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 32, 24), new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 1 })); scene.add(moon);",
    "    tick = function (t, dt) { globe.rotation.y += dt * 0.35; moon.position.set(Math.cos(t * 0.6) * 2.1, Math.sin(t * 0.6) * 0.35, Math.sin(t * 0.6) * 2.1); };",
    "    loop();",
    "  });",
  ].join("\n"),
  cube: [
    "  load(function (img) {",
    "    var c = document.createElement('canvas'); c.width = 512; c.height = 512; var g = c.getContext('2d');",
    "    g.fillStyle = '#fdfcf7'; g.fillRect(0, 0, 512, 512); if (img) g.drawImage(img, 16, 16, 480, 480);",
    "    var cube = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), new THREE.MeshStandardMaterial({ map: texture(c), roughness: 0.5 }));",
    "    scene.add(cube);",
    "    tick = function (t, dt) { cube.rotation.x += dt * 0.25; cube.rotation.y += dt * 0.4; cube.position.y = Math.sin(t * 1.4) * 0.12; };",
    "    loop();",
    "  });",
  ].join("\n"),
  cutout: [
    "  load(function (img) {",
    "    var w = img ? img.naturalWidth || img.width : 1, h = img ? img.naturalHeight || img.height : 1, aspect = w / h || 1;",
    "    var ink = texture(inkCanvas(img, 512, Math.round(512 / aspect)));",
    "    var group = new THREE.Group(); var layers = 18, depth = 0.32, width = aspect >= 1 ? 2.6 : 2.6 * aspect, height = width / aspect;",
    "    for (var i = 0; i < layers; i++) {",
    "      var edge = i > 0 && i < layers - 1; var shade = edge ? 0.45 + 0.25 * Math.sin(i / layers * Math.PI) : 1;",
    "      var mat = new THREE.MeshBasicMaterial({ map: ink, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, color: new THREE.Color(shade, shade, shade * 1.1) });",
    "      var plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat); plane.position.z = (i / (layers - 1) - 0.5) * depth; group.add(plane);",
    "    }",
    "    var floor = new THREE.Mesh(new THREE.CircleGeometry(1.3, 48), new THREE.MeshBasicMaterial({ color: 0x7c3aed, transparent: true, opacity: 0.18 }));",
    "    floor.rotation.x = -Math.PI / 2; floor.position.y = -height / 2 - 0.35; scene.add(floor);",
    "    scene.add(group);",
    "    tick = function (t) { group.position.y = Math.sin(t * 1.3) * 0.1; group.rotation.z = Math.sin(t * 0.7) * 0.04; floor.scale.setScalar(1 - Math.sin(t * 1.3) * 0.06); };",
    "    loop();",
    "  });",
  ].join("\n"),
};

/** A complete offline scene built from the sketch itself. */
export function sketchFallbackApp(prompt: string, image: string) {
  const shape = pickSketchShape(prompt);
  const meta = SHAPE_NAMES[shape];
  const app = [
    FALLBACK_COMMON,
    "  document.getElementById('title').textContent = " + JSON.stringify(meta.emoji + " " + meta.name) + ";",
    FALLBACK_SHAPES[shape],
    "})();",
  ].join("\n");
  const files: SceneFiles = { "index.html": FALLBACK_HTML, "style.css": FALLBACK_CSS, "app.js": app, "sketch.js": sketchScript(image) };
  return { shape, ...meta, files };
}

