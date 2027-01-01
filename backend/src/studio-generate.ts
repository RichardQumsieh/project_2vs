import type { FastifyBaseLogger } from "fastify";
import { resolveModelMode, type ModelClientConfig } from "./model-provider.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { callSophiaCompletion, type SophiaLogger } from "./sophia-model.js";
import { SophiaModelError } from "./sophia-errors.js";
import {
  STUDIO_BRIDGE_DOC, STUDIO_LIMITS, applyStudioEdit, isSketch3dFiles, missingStudioReferences, parseStudioEdit, remoteStudioReferences,
  studioBundleBytes, validateStudioFiles, type StudioEdit, type StudioFiles,
} from "./studio-spec.js";
import { EARTH_DOC, EARTH_FILE, ensureEarthWiring, wantsEarth, withEarth } from "./studio-earth.js";
import { ensureSketchWiring } from "./studio-sketch.js";
import { CRAFT_DOC, CRAFT_FILE, ensureCraftWiring, withCraft } from "./studio-craft.js";
import { parseModelJson } from "./theme-generate.js";

/**
 * Living Studio generation: Sophia (the cloud model) writes or edits a whole multi-file web app.
 * The phone sends the current files and the chat so far; the model answers with whole files and/or
 * find-and-replace patches. Every reply is applied and validated here before it goes back, and the
 * phone validates again before saving a version.
 *
 * No fallbacks or templates: if the cloud model is unavailable or cannot produce a valid app after
 * repair attempts, an honest error is returned and zero credits are charged.
 */

export const STUDIO_LIMIT = 30;
export const STUDIO_WINDOW_MS = 60 * 60 * 1000;

export type StudioTurn = { role: "user" | "assistant"; text: string };
export type StudioTokenUsage = { inputTokens: number; outputTokens: number };
/** One model call. It may return plain text, or the text plus finish reason and token counts. */
export type StudioCompletion = (input: {
  system: string;
  user: string;
  repair?: string;
  timeoutMs?: number;
}) => Promise<string | { text: string; finishReason?: string; inputTokens?: number; outputTokens?: number }>;

export type StudioResult =
  | {
      ok: true;
      mode: "create" | "edit";
      name: string;
      emoji: string;
      description: string;
      reply: string;
      edit: StudioEdit;
      bytes: number;
      warnings: string[];
      source: "model";
      notice: string | null;
      usage?: StudioTokenUsage;
      creditsCharged?: number;
    }
  | { ok: false; status: number; error: string };

export const STUDIO_SYSTEM = [
  "You are Sophia, a world-class mobile web app engineer and product designer living inside Sophia Living Studio, an app builder in a private messenger.",
  "You build REAL, complete, commercial-grade, touch-first mobile apps that run on the user's phone, then keep improving them through conversation.",
  "Build exactly what the person asks for. If they ask for a camera, mirror or photo app, use the live camera through sophia.camera.start (never a checklist or a form instead).",
  "If they ask for a game, make it genuinely playable and responsive with touch controls; for tools, utilities and trackers, make every button, calculation and persistence flow work end to end. Never return placeholders, TODOs, fake data stubs, kids-level output or lorem ipsum.",
  "Design bar: calm, refined, commercial-grade dark glassy UI, crisp typography, generous tap targets (44px+), safe areas with env(safe-area-inset-*), smooth CSS transitions (clean easing, no jitter or gimmicks), fits a phone screen without horizontal overflow or zooming.",
  'Language & RTL: match the user\'s language. If the user writes in Arabic, write natural Arabic UI labels and copy and set <html lang="ar" dir="rtl">.',
  "Zero network in the sandbox: never load external scripts, stylesheets, fonts, images or icons from any URL/CDN. Draw icons with crisp inline SVG and custom graphics with <canvas>.",
  "",
  STUDIO_BRIDGE_DOC,
  "",
  "OUTPUT: return ONE JSON object only, no markdown:",
  '{ "name": short app name, "emoji": one emoji, "description": one sentence, "reply": 1-3 friendly sentences telling the user what you built or changed,',
  '  "files": { "path": complete file content, ... }, "patches": [ { "path", "find", "replace" } ], "delete": [ paths ] }.',
  'For a NEW app: put every file in "files" (at least index.html; usually index.html, style.css and app.js).',
  'For an EDIT of the current app: change only what is needed. Use "patches" for small changes (find must be an exact, unique snippet copied from the current file) and "files" with the complete new content for big rewrites. Do not resend unchanged files.',
  "Allowed file types: html, js, css, json, svg, txt, md, csv, glsl. Paths are simple and relative (e.g. app.js, game/levels.json). Keep the whole app under 400 KB of code.",
  "Write robust code: wait for sophia.ready, persist state with sophia.storage, catch errors from the bridge and show clear in-app messages, and never block the UI thread with infinite loops.",
].join("\n");

const PROMPT_LIMIT = 2_000;
/** Whole request budget across attempts, so a slow model never outlives the phone's patience or the proxy. */
const STUDIO_BUDGET_MS = 180_000;

function modelCompletion(config: ModelClientConfig, log?: SophiaLogger): StudioCompletion {
  return async ({ system, user, repair, timeoutMs }) => {
    const result = await callSophiaCompletion({
      purpose: "studio",
      // generateStudio owns retries and the total time budget; never repeat a timed-out generation.
      maxRetries: 0,
      config,
      log,
      temperature: repair ? 0.2 : 0.5,
      maxTokens: 24_000,
      timeoutMs: timeoutMs ?? 110_000,
      responseFormat: { type: "json_object" },
      messages: [
        { role: "system", content: repair ? system + "\n\nYour previous reply was rejected: " + repair + " Fix it and return one JSON object only." : system },
        { role: "user", content: user },
      ],
    });
    return {
      text: result.text,
      finishReason: result.finishReason,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    };
  };
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/** The user message for the model: request, the chat so far and (for edits) the current files. */
export function studioUserMessage(input: { prompt: string; files?: StudioFiles; name?: string; history?: StudioTurn[] }) {
  const parts: string[] = [];
  if (input.history?.length) {
    parts.push("CONVERSATION SO FAR (oldest first):");
    for (const turn of input.history) parts.push((turn.role === "user" ? "User: " : "Sophia: ") + turn.text);
    parts.push("");
  }
  if (input.files) {
    parts.push("CURRENT APP" + (input.name ? " \"" + input.name + "\"" : "") + " FILES:");
    for (const [path, content] of Object.entries(input.files)) parts.push("=== " + path + " ===\n" + content);
    parts.push("");
    parts.push("EDIT REQUEST: " + input.prompt);
  } else {
    parts.push("NEW APP REQUEST: " + input.prompt);
  }
  return parts.join("\n");
}

/** Why the last attempt failed, so the phone can show something more useful than "try again". */
type Failure = "timeout" | "model" | "length" | "json" | "remote" | "invalid";

const CREATE_FAILURE: Record<Failure, string> = {
  timeout: "Sophia took too long to build that app, so nothing was charged. Try again or ask for a simpler first version.",
  model: "Sophia couldn't be reached just now, so nothing was charged. Try again in a minute.",
  length: "That app was too big to write in one go, so nothing was charged. Start with a focused first version and build on it.",
  json: "Sophia's answer got cut off or garbled, so nothing was charged. Try again or phrase it another way.",
  remote: "Sophia tried to load external internet resources that the sandbox blocks, so nothing was charged. Try again.",
  invalid: "Sophia couldn't finish a valid app for that request, so nothing was charged. Try rephrasing what you want.",
};

const EDIT_FAILURE: Record<Failure, string> = {
  timeout: "Sophia took too long on that change, so nothing was changed or charged. Try a smaller step, one change at a time.",
  model: "Sophia couldn't be reached just now, so nothing was changed or charged. Try again in a minute.",
  length: "That change was too big for Sophia to write in one go. Nothing was changed or charged. Try asking for it in smaller steps.",
  json: "Sophia's answer got garbled, so nothing was changed or charged. Try again, or say it another way.",
  remote: "Sophia tried to use pictures or data from the internet, which apps here can't load. Nothing was changed or charged. Ask her to draw it with code instead.",
  invalid: "Sophia couldn't finish that change. Nothing was changed or charged; try saying it another way.",
};

/** Model errors that retrying can't fix (bad key, no credits, wrong model). */
const FATAL_MODEL_CODES = new Set(["config_missing_key", "config_invalid_key", "model_auth_failed", "model_not_found", "model_rate_limited_or_no_credits"]);

function modelFailure(error: unknown): { kind: Failure; fatal: boolean } {
  if (error instanceof SophiaModelError) {
    if (error.code === "model_unreachable" && /timeout|abort/i.test(error.upstreamBody)) return { kind: "timeout", fatal: false };
    return { kind: "model", fatal: FATAL_MODEL_CODES.has(error.code) };
  }
  return { kind: /timeout|abort/i.test(error instanceof Error ? error.message : "") ? "timeout" : "model", fatal: false };
}

/** Files the model must never rewrite: the user's sketch image and the bundled earth library. */
const PROTECTED_FILES = new Set(["sketch.js", EARTH_FILE, CRAFT_FILE]);

export const SKETCH_EDIT_NOTES = [
  "THIS APP IS A SKETCH → 3D SCENE. index.html loads, in this order: sophia:three, sophia:orbit, sketch.js, (craft.js,) (earth.js,) app.js. Keep those script tags.",
  "sketch.js only sets window.SKETCH (the user's drawing as an image data URL). It is shown to you as a short placeholder. NEVER rewrite, patch, delete or resend sketch.js, craft.js or earth.js; they are kept for you.",
  "If the user does not want their sketch any more, just stop using window.SKETCH in app.js. Do not remove sketch.js.",
  "There is NO NETWORK in the sandbox: textures, world maps, topojson/geojson, fonts and models can NOT be downloaded. Never use THREE.TextureLoader, ImageLoader, fetch or Image.src with a URL. Draw textures yourself on a <canvas> (CanvasTexture) or build geometry in code.",
  "Keep your reply SMALL: prefer replacing app.js (and style.css if needed) with a compact, complete file. Do not paste big data tables or base64. Never include sketch.js in your reply.",
].join("\n");

/** What the model sees for a sketch app: big or reusable files are summarised, not pasted. */
export function modelView(files: StudioFiles): StudioFiles {
  const view: StudioFiles = {};
  for (const [path, content] of Object.entries(files)) {
    if (path === "sketch.js") view[path] = "/* window.SKETCH = \"<the user's sketch as an image data URL, " + Math.round(content.length / 1000) + " KB, omitted here; it is kept as is>\" */";
    else if (path === CRAFT_FILE) view[path] = "/* offline SophiaCraft library (studio lighting, materials, person builder, balls), kept as is. API: see CRAFT LIBRARY in the instructions. */";
    else if (path === EARTH_FILE) view[path] = "/* offline Earth library, kept as is. API: see EARTH LIBRARY in the instructions. */";
    else view[path] = content;
  }
  return view;
}

/** Textures or data pulled from a URL in a sketch scene: the sandbox blocks all of it. */
export function remoteSceneLoads(files: StudioFiles): string[] {
  const found = new Set<string>();
  const pattern = /(?:TextureLoader|ImageLoader|FileLoader|GLTFLoader)[\s\S]{0,240}?["'](https?:\/\/[^"']+)["']|\.src\s*=\s*["'](https?:\/\/[^"']+)["']|fetch\(\s*["'](https?:\/\/[^"']+)["']|\bimport\(\s*["'](https?:\/\/[^"']+)["']/g;
  for (const [path, content] of Object.entries(files)) {
    if (!/\.(js|html?)$/i.test(path) || PROTECTED_FILES.has(path)) continue;
    for (const match of content.matchAll(pattern)) found.add((match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").slice(0, 120));
  }
  return [...found].filter(Boolean);
}

/** The smallest edit that turns before into after (whole files for changes, deletes for removals). */
export function diffEdit(before: StudioFiles, after: StudioFiles): StudioEdit {
  const files: StudioFiles = {};
  for (const [path, content] of Object.entries(after)) if (before[path] !== content) files[path] = content;
  const removed = Object.keys(before).filter((path) => !(path in after));
  return { ...(Object.keys(files).length ? { files } : {}), ...(removed.length ? { delete: removed } : {}) };
}

export async function generateStudio(input: {
  userId: string;
  prompt: string;
  files?: unknown;
  name?: string;
  history?: StudioTurn[];
  now: number;
  buckets: Map<string, RateBucket>;
  config?: ModelClientConfig;
  log?: SophiaLogger | FastifyBaseLogger;
  complete?: StudioCompletion;
}): Promise<StudioResult> {
  const prompt = text(input.prompt, PROMPT_LIMIT);
  if (prompt.length < 2) return { ok: false, status: 400, error: "Tell Sophia what to build or change." };
  let current: StudioFiles | undefined;
  if (input.files !== undefined) {
    const checked = validateStudioFiles(input.files);
    if (!checked.ok) return { ok: false, status: 400, error: checked.error };
    if (checked.bytes > STUDIO_LIMITS.maxEditInputBytes) return { ok: false, status: 413, error: "This app's code is too big for Sophia to edit in one go (over " + Math.round(STUDIO_LIMITS.maxEditInputBytes / 1000) + " KB). Move large data into the app's file store." };
    current = checked.files;
  }
  const mode: "create" | "edit" = current ? "edit" : "create";
  const sketch = Boolean(current && isSketch3dFiles(current));
  const earth = sketch && wantsEarth(prompt);
  const history = (input.history ?? []).slice(-12).map((turn) => ({ role: turn.role === "assistant" ? "assistant" as const : "user" as const, text: text(turn.text, PROMPT_LIMIT) })).filter((turn) => turn.text);
  const log = input.log as SophiaLogger | undefined;

  pruneRateLimits(input.buckets, STUDIO_WINDOW_MS, input.now);
  const rate = consumeRateLimit(input.buckets, "studio:" + input.userId, STUDIO_LIMIT, STUDIO_WINDOW_MS, input.now);
  if (!rate.ok) return { ok: false, status: 429, error: "Sophia has built a lot this hour. Try again a bit later." };

  const config = input.config ?? {};
  const complete = input.complete ?? (resolveModelMode(config) === "real" ? modelCompletion(config, log) : null);

  if (!complete) {
    return {
      ok: false,
      status: 503,
      error: mode === "edit"
        ? "Sophia's cloud model isn't set up on this server, so she can't edit apps right now. Nothing was changed."
        : "Sophia's cloud model isn't set up on this server, so she can't build apps right now.",
    };
  }

  // The app the model edits: for a globe/map request on a sketch app it already has the offline Earth library.
  const working: StudioFiles | undefined = current ? (earth ? withEarth(sketch ? withCraft(current) : current) : sketch ? withCraft(current) : current) : undefined;
  const system = sketch ? [STUDIO_SYSTEM, SKETCH_EDIT_NOTES, ...(working && CRAFT_FILE in working ? [CRAFT_DOC, "For quality: keep the scene realistic (PBR materials, the studio rig from SophiaCraft.studio). Do not paste the user's sketch into the scene as a framed picture unless asked."] : []), ...(working && EARTH_FILE in working ? [EARTH_DOC] : [])].join("\n\n") : STUDIO_SYSTEM;
  const user = studioUserMessage({ prompt, files: working ? (sketch ? modelView(working) : working) : undefined, name: text(input.name, 60) || undefined, history });
  const started = Date.now();
  let repair: string | undefined;
  let failure: Failure = "invalid";
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let sawTokenCounts = false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remaining = STUDIO_BUDGET_MS - (Date.now() - started);
    if (attempt > 0 && remaining < 20_000) {
      log?.warn?.({ attempt, remaining, failure }, "studio stopping retries: time budget spent");
      break;
    }
    let reply: string;
    let finishReason: string | undefined;
    try {
      const out = await complete({ system, user, repair, timeoutMs: Math.max(20_000, Math.min(110_000, remaining - 5_000)) });
      if (typeof out === "string") {
        reply = out;
      } else {
        reply = out.text;
        finishReason = out.finishReason;
        if (typeof out.inputTokens === "number" || typeof out.outputTokens === "number") {
          sawTokenCounts = true;
          totalInputTokens += Math.max(0, out.inputTokens ?? 0);
          totalOutputTokens += Math.max(0, out.outputTokens ?? 0);
        }
      }
    } catch (error) {
      const classified = modelFailure(error);
      failure = classified.kind;
      log?.warn?.({ attempt, mode, sketch, failure, fatal: classified.fatal, err: error instanceof Error ? error.message : String(error) }, "studio model call failed");
      // Never repeat a timeout or a fatal config/auth error: the user has already waited long enough.
      if (classified.fatal || classified.kind === "timeout") break;
      continue;
    }
    if (reply.length > STUDIO_LIMITS.maxModelReplyChars) {
      failure = "length";
      repair = "The reply was too long. Keep the code under 400 KB and use patches for edits.";
      continue;
    }
    let parsed: unknown;
    try {
      parsed = parseModelJson(reply);
    } catch {
      const cutOff = finishReason === "length";
      failure = cutOff ? "length" : "json";
      log?.warn?.({ attempt, mode, sketch, failure, finishReason, chars: reply.length }, "studio reply was not valid JSON");
      repair = cutOff
        ? "Your previous reply was cut off before the JSON finished. Write a MUCH smaller app.js (under 15 KB) with no big data tables, and return one complete JSON object."
        : "The reply was not valid JSON. Return one JSON object only, with no markdown fences.";
      continue;
    }
    const record = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
    const edit = parseStudioEdit(record);
    if (!edit.ok) { failure = "invalid"; repair = edit.error; continue; }
    // Keep protected sketch files intact: even if the model accidentally echoed or tried to delete them, ignore that.
    if (sketch) {
      if (edit.edit.files) for (const name of PROTECTED_FILES) delete edit.edit.files[name];
      if (edit.edit.patches) edit.edit.patches = edit.edit.patches.filter((patch) => !PROTECTED_FILES.has(patch.path));
      if (edit.edit.delete) edit.edit.delete = edit.edit.delete.filter((name) => !PROTECTED_FILES.has(name));
      const hasChanges = Boolean(
        (edit.edit.files && Object.keys(edit.edit.files).length > 0) ||
        (edit.edit.patches && edit.edit.patches.length > 0) ||
        (edit.edit.delete && edit.edit.delete.length > 0)
      );
      if (!hasChanges) {
        failure = "invalid";
        repair = "Your edit was empty after keeping protected files (sketch.js, craft.js, earth.js). Change app.js or style.css instead.";
        continue;
      }
    }
    const applied = applyStudioEdit(working ?? {}, edit.edit);
    if (!applied.ok) { failure = "invalid"; repair = applied.error; continue; }
    // Keep the runtime scripts wired (this is what keeps it a Sketch → 3D app, so chats still show the live preview).
    const finalFiles = sketch ? ensureEarthWiring(ensureCraftWiring(ensureSketchWiring(applied.files))) : applied.files;
    const missing = missingStudioReferences(finalFiles);
    if (missing.length) { failure = "invalid"; repair = "index.html loads files that are not in the app: " + missing.join(", ") + ". Include them or inline the code."; continue; }
    const remote = remoteStudioReferences(finalFiles);
    if (remote.length) { failure = "remote"; repair = "The app loads remote resources the sandbox blocks: " + remote.slice(0, 3).join(", ") + ". Write that code yourself instead."; continue; }
    if (sketch) {
      const loads = remoteSceneLoads(finalFiles);
      if (loads.length) {
        failure = "remote";
        repair = "The scene loads textures or data from the internet (" + loads.slice(0, 2).join(", ") + "), but there is no network. " + (EARTH_FILE in finalFiles ? "Use SophiaEarth.texture(THREE) from earth.js for the world map, or draw it yourself on a canvas." : "Draw it yourself on a canvas or build it from geometry.");
        continue;
      }
    }
    const warnings: string[] = [];
    if (mode === "create" && /\b(camera|mirror|selfie)\b/i.test(prompt) && !Object.values(finalFiles).some((content) => content.includes("sophia.camera"))) {
      failure = "invalid";
      repair = "The user asked for a camera app but the code never calls sophia.camera.start. Use the live camera.";
      continue;
    }
    return {
      ok: true,
      mode,
      name: text(record.name, 60) || text(input.name, 60) || "My app",
      emoji: text(record.emoji, 8) || "🧩",
      description: text(record.description, 200),
      reply: text(record.reply, 600) || (mode === "create" ? "Your app is ready. Try it out and tell me what to change." : "Updated the app."),
      // For sketch edits we may have added earth.js or repaired wiring, so send the clean diff from the phone's current files.
      edit: sketch && current ? diffEdit(current, finalFiles) : edit.edit,
      bytes: studioBundleBytes(finalFiles),
      warnings,
      source: "model",
      notice: null,
      ...(sawTokenCounts ? { usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens } } : {}),
    };
  }

  return {
    ok: false,
    status: 502,
    error: mode === "edit" ? EDIT_FAILURE[failure] : CREATE_FAILURE[failure],
  };
}
