import type { FastifyBaseLogger } from "fastify";
import { resolveModelMode, type ModelClientConfig } from "./model-provider.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { callSophiaModel, type SophiaLogger } from "./sophia-model.js";
import {
  STUDIO_BRIDGE_DOC, STUDIO_LIMITS, missingStudioReferences, parseStudioEdit, remoteStudioReferences, studioBundleBytes, validateStudioFiles,
  type StudioFiles,
} from "./studio-spec.js";
import type { StudioResult } from "./studio-generate.js";
import { sketchFallbackApp, sketchScript } from "./studio-sketch-scenes.js";

export { pickSketchShape, sketchFallbackApp, sketchScript, type SketchShape } from "./studio-sketch-scenes.js";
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
