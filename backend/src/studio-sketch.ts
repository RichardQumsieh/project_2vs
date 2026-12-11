import type { FastifyBaseLogger } from "fastify";
import { resolveModelMode, type ModelClientConfig } from "./model-provider.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { callSophiaModel, type SophiaLogger } from "./sophia-model.js";
import {
  STUDIO_BRIDGE_DOC, STUDIO_LIMITS, missingStudioReferences, parseStudioEdit, remoteStudioReferences, studioBundleBytes, validateStudioFiles,
  type StudioFiles,
} from "./studio-spec.js";
import type { StudioResult } from "./studio-generate.js";
import { parseModelJson } from "./theme-generate.js";

/**
 * Sketch to 3D: the phone sends a finger sketch (small JPEG/PNG data URL) plus a prompt such as
 * "make it 3d and rotatable". A vision-capable model looks at the sketch and writes a three.js scene
 * for the Studio runtime; if the model can't see images we retry text-only, and if there is no model
 * (or it fails) a ready-made scene is built around the sketch itself (a textured globe, a cube, or the
 * drawing extruded into a floating 3D cut-out). It never just fails.
 */

export const SKETCH3D_LIMIT = 20;
export const SKETCH3D_WINDOW_MS = 60 * 60 * 1000;
/** Base64 data URL characters (about 900 KB of image). The phone sends ~512px JPEGs, usually 30-90 KB. */
export const SKETCH_IMAGE_MAX_CHARS = 1_200_000;
export const SKETCH_DEFAULT_PROMPT = "Make it 3D and rotatable";

export type SketchCompletion = (input: { system: string; user: string; image: string | null; repair?: string }) => Promise<string>;

const IMAGE_PATTERN = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function validateSketchImage(image: unknown): { ok: true; image: string } | { ok: false; error: string } {
  if (typeof image !== "string" || !image) return { ok: false, error: "Draw something first." };
  if (image.length > SKETCH_IMAGE_MAX_CHARS) return { ok: false, error: "That sketch is too big. Try again." };
  if (!IMAGE_PATTERN.test(image)) return { ok: false, error: "The sketch must be a JPEG, PNG or WebP image." };
  return { ok: true, image };
}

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

export const SKETCH_SYSTEM = [
  "You are Sophia, a brilliant 3D artist and three.js engineer inside Sophia Studio, a mobile app builder in a private messenger.",
  "The user drew a sketch with their finger and wrote a prompt. Turn the sketch into a beautiful, LIVE, interactive 3D scene that runs on a phone.",
  "Look carefully at the sketch: recreate its subject as real 3D geometry (spheres, boxes, cylinders, lathes, extrusions from shapes you trace, groups) with good materials and lighting.",
  "The original sketch image is available at runtime as window.SKETCH (a data URL). Use it as a texture or decal when it helps (e.g. continents on a globe), but build real geometry too.",
  "Always: the user can rotate with one finger and pinch to zoom (use SophiaOrbit), the scene auto-rotates gently until touched, and add tasteful live animation (spinning, floating, orbiting, pulsing, particles) that matches the prompt.",
  "Fit the canvas to the full screen, handle resize, use devicePixelRatio up to 2, keep 60fps on a mid-range phone (no more than ~150k triangles, no post-processing).",
  "Add a small overlay: the scene name, a hint 'Drag to rotate · pinch to zoom', an auto-rotate toggle and a reset-view button (44px tap targets, dark glass style, env(safe-area-inset-*)).",
  "",
  STUDIO_BRIDGE_DOC,
  "",
  "FILES: index.html MUST load, in this order: <script src=\"sophia:three\"><\/script> <script src=\"sophia:orbit\"><\/script> <script src=\"sketch.js\"><\/script> <script src=\"app.js\"><\/script>.",
  "Do NOT write sketch.js yourself; it is added for you. Write index.html, style.css (optional) and app.js. Use the global THREE (no imports, no addons, no OrbitControls).",
  "OUTPUT: ONE JSON object only, no markdown: { \"name\": short scene name, \"emoji\": one emoji, \"description\": one sentence, \"reply\": 1-2 friendly sentences, \"files\": { \"index.html\": ..., \"app.js\": ..., \"style.css\": ... } }.",
].join("\n");

export function sketchUserMessage(prompt: string, canSee: boolean) {
  return [
    "PROMPT: " + prompt,
    canSee
      ? "The attached image is the user's sketch."
      : "You can't see the sketch this time. Infer the subject from the prompt, and use window.SKETCH as a texture on the main object so the user's drawing still shows.",
  ].join("\n");
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function modelCompletion(config: ModelClientConfig & { visionModel?: string }, log?: SophiaLogger): SketchCompletion {
  return async ({ system, user, image, repair }) => {
    const model = image && config.visionModel ? config.visionModel : config.model;
    const result = await callSophiaModel({
      purpose: "studio-sketch",
      config: { ...config, model },
      log,
      temperature: repair ? 0.2 : 0.6,
      maxTokens: 20_000,
      timeoutMs: 150_000,
      responseFormat: { type: "json_object" },
      messages: [
        { role: "system", content: repair ? system + "\n\nYour previous reply was rejected: " + repair + " Fix it and return one JSON object only." : system },
        { role: "user", content: image ? [{ type: "image_url", image_url: { url: image, detail: "high" } }, { type: "text", text: user }] : user },
      ],
    });
    return result.text;
  };
}

/** Make sure the model's app actually loads the runtime libs and the sketch. */
export function ensureSketchWiring(files: StudioFiles): StudioFiles {
  let html = files["index.html"] ?? "";
  const needed = ["sophia:three", "sophia:orbit", "sketch.js"];
  const missing = needed.filter((src) => !html.includes(src));
  if (missing.length) {
    const tags = missing.map((src) => "<script src=\"" + src + "\"><\/script>").join("");
    const firstScript = html.search(/<script\b/i);
    html = firstScript >= 0 ? html.slice(0, firstScript) + tags + html.slice(firstScript) : html.replace(/<\/body>/i, tags + "</body>") || html + tags;
    if (!html.includes(missing[0]!)) html += tags;
  }
  return { ...files, "index.html": html };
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
  "  function fail(message) { document.body.innerHTML = '<p class=\"err\">' + message + '</p>'; }",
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
  const files: StudioFiles = { "index.html": FALLBACK_HTML, "style.css": FALLBACK_CSS, "app.js": app, "sketch.js": sketchScript(image) };
  return { shape, ...meta, files };
}

export async function generateSketch3d(input: {
  userId: string;
  prompt?: string;
  image: unknown;
  now: number;
  buckets: Map<string, RateBucket>;
  config?: ModelClientConfig & { visionModel?: string };
  log?: SophiaLogger | FastifyBaseLogger;
  complete?: SketchCompletion;
}): Promise<StudioResult> {
  const checked = validateSketchImage(input.image);
  if (!checked.ok) return { ok: false, status: 400, error: checked.error };
  const image = checked.image;
  const prompt = text(input.prompt, 2_000) || SKETCH_DEFAULT_PROMPT;
  const log = input.log as SophiaLogger | undefined;

  pruneRateLimits(input.buckets, SKETCH3D_WINDOW_MS, input.now);
  const rate = consumeRateLimit(input.buckets, "sketch3d:" + input.userId, SKETCH3D_LIMIT, SKETCH3D_WINDOW_MS, input.now);
  if (!rate.ok) return { ok: false, status: 429, error: "Sophia has made a lot of 3D scenes this hour. Try again a bit later." };

  const fallback = (source: "mock" | "fallback", notice: string): StudioResult => {
    const made = sketchFallbackApp(prompt, image);
    return { ok: true, mode: "create", name: made.name, emoji: made.emoji, description: made.description, reply: "Here's your sketch in 3D. Drag to spin it, pinch to zoom.", edit: { files: made.files }, bytes: studioBundleBytes(made.files), warnings: [], source, notice };
  };

  const config = input.config ?? {};
  const complete = input.complete ?? (resolveModelMode(config) === "real" ? modelCompletion(config, log) : null);
  if (!complete) return fallback("mock", "Sophia's cloud model isn't set up on this server, so she built a ready-made 3D scene from your sketch.");

  const system = SKETCH_SYSTEM;
  let canSee = true;
  let repair: string | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let reply: string;
    try {
      reply = await complete({ system, user: sketchUserMessage(prompt, canSee), image: canSee ? image : null, repair });
    } catch (error) {
      log?.warn?.({ reason: error instanceof Error ? error.message.slice(0, 200) : "model failed", withImage: canSee }, "studio sketch model failed");
      if (canSee) { canSee = false; continue; }
      break;
    }
    if (reply.length > STUDIO_LIMITS.maxModelReplyChars) { repair = "The reply was too long. Keep the scene smaller."; continue; }
    let parsed: unknown;
    try { parsed = parseModelJson(reply); } catch { repair = "The reply was not valid JSON."; continue; }
    const record = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
    const edit = parseStudioEdit({ files: record.files });
    if (!edit.ok || !edit.edit.files) { repair = edit.ok ? "Include the files." : edit.error; continue; }
    const files = ensureSketchWiring({ ...edit.edit.files, "sketch.js": sketchScript(image) });
    const valid = validateStudioFiles(files);
    if (!valid.ok) { repair = valid.error; continue; }
    const missing = missingStudioReferences(files);
    if (missing.length) { repair = "index.html loads files that are not in the app: " + missing.join(", ") + "."; continue; }
    const remote = remoteStudioReferences(files);
    if (remote.length) { repair = "The scene loads remote resources the sandbox blocks: " + remote.slice(0, 3).join(", ") + ". Use the global THREE only."; continue; }
    if (!/THREE\./.test(files["app.js"] ?? Object.values(files).join("\n"))) { repair = "The scene must use three.js (the global THREE)."; continue; }
    return {
      ok: true,
      mode: "create",
      name: text(record.name, 60) || "Sketch in 3D",
      emoji: text(record.emoji, 8) || "🧊",
      description: text(record.description, 200),
      reply: text(record.reply, 600) || "Your sketch is alive in 3D. Drag to spin it, pinch to zoom.",
      edit: { files },
      bytes: valid.bytes,
      warnings: canSee ? [] : ["Sophia couldn't look at the sketch image this time, so she worked from your prompt and used the drawing as a texture."],
      source: "model",
      notice: null,
    };
  }
  return fallback("fallback", "Sophia couldn't finish a custom scene this time, so here's your sketch as a ready-made 3D model.");
}
