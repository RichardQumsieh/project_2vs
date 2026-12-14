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
import { EARTH_DOC, EARTH_FILE, earthScript, ensureEarthWiring, wantsEarth } from "./studio-earth.js";
import { CRAFT_DOC, CRAFT_FILE, craftFallbackApp, craftScript, ensureCraftWiring } from "./studio-craft.js";

export { pickSketchShape, sketchFallbackApp, sketchScript, type SketchShape } from "./studio-sketch-scenes.js";
import { parseModelJson } from "./theme-generate.js";

/**
 * Sketch to 3D: the phone sends a finger sketch (small JPEG/PNG data URL) plus a prompt such as
 * "make it 3d and rotatable", or just a prompt with no sketch ("Describe it instead"). A vision-capable
 * model looks at the sketch and writes a three.js scene for the Studio runtime, composing from the
 * offline SophiaCraft library (studio lighting, realistic materials, a person builder, sports balls).
 * If the model can't see the image we retry, then quietly work from the prompt alone. If there is no
 * model (or it fails) a ready-made realistic scene is built (a person, a ball, a prop, or the sketch
 * itself). It never just fails, and it never shows the user a warning about vision.
 */

export const SKETCH3D_LIMIT = 20;
export const SKETCH3D_WINDOW_MS = 60 * 60 * 1000;
/** Base64 data URL characters (about 900 KB of image). The phone sends ~512px JPEGs, usually 30-90 KB. */
export const SKETCH_IMAGE_MAX_CHARS = 1_200_000;
export const SKETCH_DEFAULT_PROMPT = "Make it 3D and rotatable";

export type SketchCompletion = (input: { system: string; user: string; image: string | null; repair?: string; model?: string }) => Promise<string>;

const IMAGE_PATTERN = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/** Detect the real image type from its first bytes, so a mislabelled MIME type can't break vision. */
export function sniffImageType(bytes: Buffer): "jpeg" | "png" | "webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/**
 * Validate and normalise a sketch image: strips whitespace/newlines and a URL-safe alphabet from the
 * base64, and fixes the MIME type from the actual bytes. Missing/empty image = prompt-only (image null).
 */
export function validateSketchImage(image: unknown, optional = false): { ok: true; image: string | null } | { ok: false; error: string } {
  if (image === undefined || image === null || image === "") {
    return optional ? { ok: true, image: null } : { ok: false, error: "Draw something first." };
  }
  if (typeof image !== "string") return { ok: false, error: "The sketch must be a JPEG, PNG or WebP image." };
  if (image.length > SKETCH_IMAGE_MAX_CHARS) return { ok: false, error: "That sketch is too big. Try again." };
  const comma = image.indexOf(",");
  const head = comma > 0 ? image.slice(0, comma).toLowerCase().replace(/\s+/g, "") : "";
  if (!/^data:image\/(jpeg|jpg|png|webp);base64$/.test(head)) return { ok: false, error: "The sketch must be a JPEG, PNG or WebP image." };
  const b64 = image.slice(comma + 1).replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const normalized = head + "," + padded;
  if (!IMAGE_PATTERN.test(normalized)) return { ok: false, error: "The sketch must be a JPEG, PNG or WebP image." };
  const bytes = Buffer.from(padded, "base64");
  const real = sniffImageType(bytes);
  if (!real) return { ok: false, error: "The sketch image couldn't be read. Draw it again." };
  return { ok: true, image: "data:image/" + real + ";base64," + padded };
}

const REALISM = [
  "QUALITY BAR: the result must look like a polished, realistic 3D render (a product shot or a stylized-realistic character), never a toy, a cartoon or a stack of plain primitives.",
  "- Realistic proportions and shapes. People: use SophiaCraft.person (real human proportions, sculpted face, eyes, hair, clothing with folds). Balls: use SophiaCraft.ball (real seams and surface).",
  "- Physically based materials only: SophiaCraft.material(...) or THREE.MeshStandardMaterial / THREE.MeshPhysicalMaterial with correct roughness/metalness, clearcoat for glossy things, sheen for fabric and skin. Never MeshBasicMaterial or flat colours for solid objects.",
  "- Lighting: start with var s = SophiaCraft.studio({ title, backdrop, ground }) which gives ACES tone mapping, sRGB output, soft shadows, a procedural environment light and a contact shadow. Do not add a starry space background unless asked.",
  "- Camera: call s.frame(subject) so the whole subject is nicely framed, then s.start(). Add gentle live motion that suits the subject.",
  "- Build with the library's tubes, lathes and smooth geometry for extra parts; avoid visible seams between parts.",
];

export const SKETCH_SYSTEM = [
  "You are Sophia, a brilliant 3D artist and three.js engineer inside Sophia Studio, a mobile app builder in a private messenger.",
  "The user drew a sketch with their finger and/or wrote a prompt. Turn it into a beautiful, LIVE, interactive 3D scene that runs on a phone.",
  "If a sketch image is attached, look carefully at it: it guides the SUBJECT, its SHAPE, POSE, PROPORTIONS and COLOURS. Recreate that subject as real 3D geometry.",
  "NEVER paste the sketch image into the scene as a picture, a framed picture, a poster, a plane or a backdrop, unless the user explicitly asks to show their drawing. window.SKETCH (the sketch as a data URL) is only for cases where the drawing itself is the artwork on an object the user asked for.",
  "If there is no sketch, build exactly what the prompt describes.",
  ...REALISM,
  "Always: the user can rotate with one finger and pinch to zoom (SophiaOrbit, already set up by SophiaCraft.studio), the scene auto-rotates gently until touched.",
  "Fit the canvas to the full screen, handle resize, use devicePixelRatio up to 2, keep 60fps on a mid-range phone (no more than ~200k triangles, no post-processing).",
  "Keep app.js compact (well under 12 KB): compose from SophiaCraft instead of writing long geometry code.",
  "",
  CRAFT_DOC,
  "",
  STUDIO_BRIDGE_DOC,
  "",
  "FILES: index.html MUST load, in this order: <script src=\"sophia:three\"><\/script> <script src=\"sophia:orbit\"><\/script> <script src=\"sketch.js\"><\/script> <script src=\"craft.js\"><\/script> <script src=\"app.js\"><\/script>.",
  "Do NOT write sketch.js or craft.js yourself; they are added for you. Write index.html, style.css (optional) and app.js. Use the global THREE and SophiaCraft (no imports, no addons, no OrbitControls).",
  "There is NO NETWORK: never load textures, models, fonts or HDR files from a URL.",
  "OUTPUT: ONE JSON object only, no markdown: { \"name\": short scene name, \"emoji\": one emoji, \"description\": one sentence, \"reply\": 1-2 friendly sentences, \"files\": { \"index.html\": ..., \"app.js\": ..., \"style.css\": ... } }.",
].join("\n");

export function sketchUserMessage(prompt: string, mode: "sketch" | "unseen" | "prompt-only") {
  return [
    "PROMPT: " + prompt,
    mode === "sketch"
      ? "The attached image is the user's sketch. Use it as a guide for subject, shape, pose and colours; do not show the drawing itself as a picture."
      : mode === "unseen"
        ? "The user drew a sketch but you can't see it this time. Build the subject described by the prompt as realistic 3D with SophiaCraft. Do not paste the drawing into the scene."
        : "There is no sketch: the user only described it. Build exactly what the prompt describes as realistic 3D with SophiaCraft.",
  ].join("\n");
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/** Does the upstream error say this model can't take images (so retrying the image is pointless)? */
function imageRejected(error: unknown) {
  const body = error && typeof error === "object" && "upstreamBody" in error ? String((error as { upstreamBody?: unknown }).upstreamBody ?? "") : "";
  const message = error instanceof Error ? error.message : "";
  return /image|vision|multimodal|content.*part/i.test(body + " " + message) && !/timeout|abort/i.test(message);
}

function modelCompletion(config: ModelClientConfig & { visionModel?: string }, log?: SophiaLogger): SketchCompletion {
  return async ({ system, user, image, repair, model: forced }) => {
    const model = forced ?? (image && config.visionModel ? config.visionModel : config.model);
    const result = await callSophiaModel({
      purpose: "studio-sketch",
      config: { ...config, ...(model ? { model } : {}) },
      log,
      temperature: repair ? 0.2 : 0.5,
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

/** Make sure the model's app actually loads the runtime libs, the sketch and craft.js. */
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
  return ensureCraftWiring({ ...files, "index.html": html });
}

/** Inject the offline helper libraries into a sketch app. */
export function withSketchLibs(files: StudioFiles, prompt: string): StudioFiles {
  const next: StudioFiles = { ...files, [CRAFT_FILE]: typeof files[CRAFT_FILE] === "string" ? files[CRAFT_FILE]! : craftScript() };
  if (wantsEarth(prompt) && typeof next[EARTH_FILE] !== "string") next[EARTH_FILE] = earthScript();
  return ensureEarthWiring(ensureSketchWiring(next));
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
  const promptText = text(input.prompt, 2_000);
  const hasImage = !(input.image === undefined || input.image === null || input.image === "");
  const checked = validateSketchImage(input.image, true);
  if (!checked.ok) return { ok: false, status: 400, error: checked.error };
  const image = checked.image;
  if (!image && !hasImage && promptText.length < 2) return { ok: false, status: 400, error: "Draw something or describe it first." };
  const prompt = promptText || SKETCH_DEFAULT_PROMPT;
  const log = input.log as SophiaLogger | undefined;

  pruneRateLimits(input.buckets, SKETCH3D_WINDOW_MS, input.now);
  const rate = consumeRateLimit(input.buckets, "sketch3d:" + input.userId, SKETCH3D_LIMIT, SKETCH3D_WINDOW_MS, input.now);
  if (!rate.ok) return { ok: false, status: 429, error: "Sophia has made a lot of 3D scenes this hour. Try again a bit later." };

  const sketchJs = sketchScript(image ?? "");
  const fallback = (source: "mock" | "fallback"): StudioResult => {
    const craft = craftFallbackApp(prompt, sketchJs);
    if (craft) {
      return { ok: true, mode: "create", name: craft.name, emoji: craft.emoji, description: craft.description, reply: craft.name + " is ready in 3D. Drag to spin it, pinch to zoom.", edit: { files: craft.files }, bytes: studioBundleBytes(craft.files), warnings: [], source, notice: null };
    }
    if (image) {
      const made = sketchFallbackApp(prompt, image);
      return { ok: true, mode: "create", name: made.name, emoji: made.emoji, description: made.description, reply: "Here's your sketch in 3D. Drag to spin it, pinch to zoom.", edit: { files: made.files }, bytes: studioBundleBytes(made.files), warnings: [], source, notice: source === "mock" ? "Sophia's cloud model isn't set up on this server, so she built a ready-made 3D scene from your sketch." : null };
    }
    const made = sketchFallbackApp("cube", "data:image/png;base64,iVBORw0KGgo=");
    const files = withSketchLibs({ ...made.files, "sketch.js": sketchJs, "app.js": made.files["app.js"]!.replace(/if \(img\) g\.drawImage\(img, 16, 16, 480, 480\);/, "") }, prompt);
    return { ok: true, mode: "create", name: "3D Scene", emoji: "🧊", description: made.description, reply: "Here's a 3D scene to start from. Drag to spin it, pinch to zoom.", edit: { files }, bytes: studioBundleBytes(files), warnings: [], source, notice: null };
  };

  const config = input.config ?? {};
  const complete = input.complete ?? (resolveModelMode(config) === "real" ? modelCompletion(config, log) : null);
  if (!complete) return fallback("mock");

  const system = SKETCH_SYSTEM + (wantsEarth(prompt) ? "\n\n" + EARTH_DOC : "");
  /** null = no image sent (prompt-only, or vision gave up). */
  let useImage: string | null = image;
  let imageTries = 0;
  let repair: string | undefined;
  let step = 0;
  for (let attempt = 0; attempt < 4 && step < 3; attempt += 1) {
    const mode = useImage ? "sketch" : image ? "unseen" : "prompt-only";
    let reply: string;
    try {
      // Second image try: use the main model in case a configured vision model is the problem.
      const forced = useImage && imageTries === 1 ? config.model : undefined;
      reply = await complete({ system, user: sketchUserMessage(prompt, mode), image: useImage, repair, ...(forced ? { model: forced } : {}) });
    } catch (error) {
      log?.warn?.({ reason: error instanceof Error ? error.message.slice(0, 200) : "model failed", withImage: Boolean(useImage), imageTries }, "studio sketch model failed");
      if (useImage) {
        imageTries += 1;
        // One more try with the image (unless the model clearly can't read images), then go prompt-only.
        if (imageTries >= 2 || imageRejected(error)) useImage = null;
        continue;
      }
      break;
    }
    step += 1;
    if (reply.length > STUDIO_LIMITS.maxModelReplyChars) { repair = "The reply was too long. Keep the scene smaller."; continue; }
    let parsed: unknown;
    try { parsed = parseModelJson(reply); } catch { repair = "The reply was not valid JSON."; continue; }
    const record = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
    const edit = parseStudioEdit({ files: record.files });
    if (!edit.ok || !edit.edit.files) { repair = edit.ok ? "Include the files." : edit.error; continue; }
    const own = Object.fromEntries(Object.entries(edit.edit.files).filter(([path]) => path !== "sketch.js" && path !== CRAFT_FILE && path !== EARTH_FILE));
    const files = withSketchLibs({ ...own, "sketch.js": sketchJs }, prompt);
    const valid = validateStudioFiles(files);
    if (!valid.ok) { repair = valid.error; continue; }
    const missing = missingStudioReferences(files);
    if (missing.length) { repair = "index.html loads files that are not in the app: " + missing.join(", ") + "."; continue; }
    const remote = remoteStudioReferences(files);
    if (remote.length) { repair = "The scene loads remote resources the sandbox blocks: " + remote.slice(0, 3).join(", ") + ". Use the global THREE and SophiaCraft only."; continue; }
    if (!/THREE\.|SophiaCraft\./.test(files["app.js"] ?? Object.values(files).join("\n"))) { repair = "The scene must use three.js (the global THREE) and SophiaCraft."; continue; }
    const name = text(record.name, 60) || "Sketch in 3D";
    return {
      ok: true,
      mode: "create",
      name,
      emoji: text(record.emoji, 8) || "🧊",
      description: text(record.description, 200),
      reply: text(record.reply, 600) || "Your 3D scene is ready. Drag to spin it, pinch to zoom.",
      edit: { files },
      bytes: valid.bytes,
      warnings: [],
      source: "model",
      notice: null,
    };
  }
  return fallback("fallback");
}
