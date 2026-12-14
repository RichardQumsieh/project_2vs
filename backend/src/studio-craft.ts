/**
 * SophiaCraft: an offline helper library for realistic Sketch → 3D scenes ("craft.js").
 *
 * The Studio sandbox has no network, so the model can't download models, HDRs or textures. craft.js
 * gives it high-quality building blocks instead: a studio rig (ACES tone mapping, sRGB, soft shadows,
 * a procedural PMREM environment, contact shadow, auto framing), physically based materials with
 * procedural textures (skin, fabric, satin, velvet, wood, metal...), smooth tubes and folded lathes,
 * a stylized-realistic person builder, sports balls and common props. Injected like earth.js.
 */
import { CRAFT_RUNTIME } from "./studio-craft-runtime.generated.js";
import type { StudioFiles } from "./studio-spec.js";

export const CRAFT_FILE = "craft.js";

/** craft.js: a classic script that defines window.SophiaCraft (needs the global THREE). */
export function craftScript(): string {
  return "(function () {\nif (!window.THREE) return;\n" + CRAFT_RUNTIME + "\n})();\n";
}

/** What the model is told about craft.js. */
export const CRAFT_DOC = [
  "CRAFT LIBRARY: the app already contains craft.js (loaded after sophia:three and sophia:orbit, before app.js). It is fully offline and defines window.SophiaCraft. BUILD WITH IT instead of raw primitives:",
  "var s = SophiaCraft.studio({ title, backdrop: 'studio'|'warm'|'cool'|'blush'|'sky'|'sunset'|'dark'|'night'|'transparent', ground: 'studio'|'wood'|'marble'|'grass'|'dark'|false, exposure?: 1, autoRotate?: true })",
  "  -> { scene, camera, renderer, orbit, lights:{key,fill,rim,hemi}, frame(object, padding=1.18), onFrame(fn(t, dt)), start() }. It sets ACES tone mapping, sRGB, soft shadows, a procedural environment light, the title, the 'Drag to rotate · pinch to zoom' bar with Auto/Reset buttons, resize and SophiaOrbit. Call s.frame(subject) after adding it, then s.start().",
  "SophiaCraft.person({ gender:'female'|'male', height:1.7, skin:'fair'|'light'|'medium'|'olive'|'tan'|'brown'|'deep'|'#hex', hair:'long'|'short'|'ponytail'|'bun'|'updo'|'none', hairColor:'blonde'|'golden'|'brown'|'black'|'red'|'auburn'|'gray'|'#hex', eyeColor,",
  "  outfit:'gown'|'dress'|'shirt'|'suit'|'casual'|'none', dress:'#hex', top, bottom, shoes, sleeves:'puff'|'long'|'short'|'none', fabric:'satin'|'velvet'|'fabric', pose:'stand'|'hands-hips'|'wave', build:'slim'|'broad', accessory:['tiara'|'crown'|'glasses'] })",
  "  -> Group with feet at y=0 facing +z, real proportions, sculpted face (eyes with iris/pupil/lids/lashes, nose, two-lobed lips, ears), hair, hands and clothing with folds. Example Cinderella: person({ outfit:'gown', dress:'#a9c8ee', hair:'updo', hairColor:'golden', accessory:['tiara'] }).",
  "SophiaCraft.ball('basketball'|'soccer'|'tennis'|'baseball'|'volleyball'|'football', { radius, color }) -> Group with real seams and pebbled/felt materials. SophiaCraft.prop('tree'|'table'|'cup'|'lamp', { color }).",
  "SophiaCraft.material(kind, { color, ...MeshPhysicalMaterial props }) kinds: skin, fabric, cotton, linen, knit, wool, denim, satin, silk, velvet, leather, rubber, plastic, glossy, metal, brushed, gold, silver, chrome, glass, crystal, gem, wood, marble, stone, concrete, hair, ceramic, glow.",
  "SophiaCraft.tube([[x,y,z],...], radii | [r0, r1, ...], { material }) smooth tapered limb/tube. SophiaCraft.lathe([[radius, y], ...], { material, folds, foldDepth }) for vases, skirts, bottles. SophiaCraft.smooth(geometry, 1) rounds a low-poly geometry. SophiaCraft.shadow(object) enables shadows.",
  "Compose: build the subject from these, add a few supporting details from the prompt (props, a gentle idle animation such as breathing sway, a slow turn, floating sparkles), keep the camera framed on the subject.",
].join("\n");

/** Make sure index.html loads craft.js right before app.js (and before earth.js is fine too). */
export function ensureCraftWiring(files: StudioFiles): StudioFiles {
  const html = files["index.html"] ?? "";
  if (typeof files[CRAFT_FILE] !== "string" || /src\s*=\s*["']craft\.js["']/i.test(html)) return files;
  const tag = "<script src=\"craft.js\"><\/script>";
  const app = html.search(/<script\b[^>]*\bsrc\s*=\s*["'](?:earth|app)\.js["']/i);
  const next = app >= 0 ? html.slice(0, app) + tag + html.slice(app)
    : /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tag + "</body>")
    : html + tag;
  return { ...files, "index.html": next };
}

/** Add craft.js (and its script tag) to an app's files. */
export function withCraft(files: StudioFiles): StudioFiles {
  return ensureCraftWiring({ ...files, [CRAFT_FILE]: craftScript() });
}

export type CraftSubject = "person" | "ball" | "prop" | "none";

const PERSON = /\b(person|people|man|woman|girl|boy|lady|guy|princess|prince|queen|king|cinderella|bride|groom|character|portrait|human|doll|dancer|she|he|her|him|elsa|belle|ariel|snow white)\b/i;
const BALL = /\b(basketball|soccer|football|tennis|baseball|volleyball|ball)\b/i;

/** What ready-made subject fits a prompt when the model can't help. */
export function pickCraftSubject(prompt: string): { subject: CraftSubject; code: string; name: string; emoji: string } {
  const text = prompt.toLowerCase();
  if (PERSON.test(text)) {
    const princess = /\b(princess|cinderella|queen|bride|gown|ball ?gown|elsa|belle)\b/.test(text);
    const male = /\b(man|boy|guy|prince|king|groom|he|him)\b/.test(text) && !/\b(woman|girl|lady|princess|queen|she|her)\b/.test(text);
    const hair = /\bblonde?|golden\b/.test(text) ? "golden" : /\bred ?hair|ginger\b/.test(text) ? "auburn" : /\bblack hair\b/.test(text) ? "black" : male ? "dark_brown" : "brown";
    const options = male
      ? "{ gender: 'male', outfit: " + (princess ? "'suit'" : "'casual'") + ", hairColor: '" + hair + "', hair: 'short'" + (/\bking\b/.test(text) ? ", accessory: ['crown']" : "") + " }"
      : princess
        ? "{ gender: 'female', outfit: 'gown', dress: '" + (/\bpink\b/.test(text) ? "#e9a6c1" : /\bgold|yellow\b/.test(text) ? "#e8c66a" : /\bred\b/.test(text) ? "#b8343f" : "#a9c8ee") + "', hair: 'updo', hairColor: '" + (/cinderella/.test(text) ? "golden" : hair) + "', accessory: ['tiara'] }"
        : "{ gender: 'female', outfit: 'dress', hairColor: '" + hair + "', hair: 'long' }";
    return { subject: "person", code: "SophiaCraft.person(" + options + ")", name: princess ? (/cinderella/.test(text) ? "Cinderella" : "Princess") : male ? "Portrait" : "Portrait", emoji: princess ? "👸" : "🧍" };
  }
  const ball = text.match(BALL);
  if (ball) {
    const kind = ball[1] === "ball" ? "basketball" : ball[1]!;
    return { subject: "ball", code: "(function () { var b = SophiaCraft.ball('" + kind + "', { radius: 0.12 }); b.position.y = 0.12; return b; })()", name: kind.charAt(0).toUpperCase() + kind.slice(1), emoji: kind === "basketball" ? "🏀" : kind === "soccer" ? "⚽" : kind === "tennis" ? "🎾" : kind === "baseball" ? "⚾" : kind === "volleyball" ? "🏐" : "🏈" };
  }
  for (const kind of ["tree", "table", "cup", "lamp"] as const) if (new RegExp("\\b" + kind + "\\b").test(text)) return { subject: "prop", code: "SophiaCraft.prop('" + kind + "')", name: kind.charAt(0).toUpperCase() + kind.slice(1), emoji: kind === "tree" ? "🌳" : kind === "cup" ? "☕" : kind === "lamp" ? "💡" : "🪑" };
  return { subject: "none", code: "", name: "", emoji: "" };
}

const CRAFT_HTML = [
  "<!doctype html>",
  "<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">",
  "<style>html,body{margin:0;height:100%;overflow:hidden;background:#111;touch-action:none;user-select:none}#stage,#stage canvas{position:fixed;inset:0;display:block}</style></head>",
  "<body><div id=\"stage\"></div>",
  "<script src=\"sophia:three\"><\/script><script src=\"sophia:orbit\"><\/script><script src=\"sketch.js\"><\/script><script src=\"craft.js\"><\/script><script src=\"app.js\"><\/script>",
  "</body></html>",
].join("\n");

/** A ready-made, realistic offline scene for prompts like "Cinderella" or "a basketball". Null when nothing fits. */
export function craftFallbackApp(prompt: string, sketchJs: string): { name: string; emoji: string; description: string; files: StudioFiles } | null {
  const pick = pickCraftSubject(prompt);
  if (pick.subject === "none") return null;
  const person = pick.subject === "person";
  const app = [
    "(function () {",
    "  if (!window.SophiaCraft) { document.body.innerHTML = '<p style=\"color:#fff;padding:24px;text-align:center\">Update Sophia to view this 3D scene.</p>'; return; }",
    "  var s = SophiaCraft.studio({ title: " + JSON.stringify(pick.emoji + " " + pick.name) + ", backdrop: " + (person ? "'blush'" : "'warm'") + ", ground: " + (person ? "'studio'" : "'wood'") + " });",
    "  var subject = " + pick.code + ";",
    "  s.scene.add(subject); s.frame(subject, " + (person ? "1.15" : "1.7") + ");",
    "  var baseY = subject.position.y;",
    "  s.onFrame(function (t) { " + (person ? "subject.rotation.y = Math.sin(t * 0.4) * 0.12; subject.scale.y = 1 + Math.sin(t * 1.6) * 0.004;" : "subject.position.y = baseY + Math.abs(Math.sin(t * 2.2)) * 0.05; subject.rotation.y = t * 0.6;") + " });",
    "  s.start();",
    "})();",
  ].join("\n");
  return {
    name: pick.name, emoji: pick.emoji,
    description: pick.name + " in realistic 3D. Drag to rotate, pinch to zoom.",
    files: { "index.html": CRAFT_HTML, "app.js": app, "sketch.js": sketchJs, [CRAFT_FILE]: craftScript() },
  };
}
