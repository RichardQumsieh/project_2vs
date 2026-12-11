import type { FastifyBaseLogger } from "fastify";
import { resolveModelMode, type ModelClientConfig } from "./model-provider.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { callSophiaModel, type SophiaLogger } from "./sophia-model.js";
import {
  STUDIO_BRIDGE_DOC, STUDIO_LIMITS, applyStudioEdit, missingStudioReferences, parseStudioEdit, remoteStudioReferences,
  studioBundleBytes, validateStudioFiles, type StudioEdit, type StudioFiles,
} from "./studio-spec.js";
import { pickStudioTemplate } from "./studio-templates.js";
import { parseModelJson } from "./theme-generate.js";

/**
 * Living Studio generation: Sophia (the cloud model) writes or edits a whole multi-file web app.
 * The phone sends the current files and the chat so far; the model answers with whole files and/or
 * find-and-replace patches. Every reply is applied and validated here before it goes back, and the
 * phone validates again before saving a version.
 */

export const STUDIO_LIMIT = 30;
export const STUDIO_WINDOW_MS = 60 * 60 * 1000;

export type StudioTurn = { role: "user" | "assistant"; text: string };
export type StudioCompletion = (input: { system: string; user: string; repair?: string }) => Promise<string>;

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
      source: "model" | "mock" | "fallback";
      notice: string | null;
    }
  | { ok: false; status: number; error: string };

export const STUDIO_SYSTEM = [
  "You are Sophia, a world-class mobile web app engineer and designer living inside Sophia Studio, an app builder in a private messenger.",
  "You build REAL, complete, polished, touch-first apps that run on the user's phone, then keep improving them through conversation.",
  "Build exactly what the person asks for. If they ask for a camera, mirror or photo app, use the live camera through sophia.camera.start (never a checklist or a form instead).",
  "If they ask for a game, make it playable with touch; for tools, make them actually work end to end. Never return placeholders, TODOs or lorem ipsum.",
  "Design: dark, glassy, modern, generous tap targets (44px+), safe areas with env(safe-area-inset-*), smooth CSS transitions, fits a phone screen without zooming.",
  "",
  STUDIO_BRIDGE_DOC,
  "",
  "OUTPUT: return ONE JSON object only, no markdown:",
  "{ \"name\": short app name, \"emoji\": one emoji, \"description\": one sentence, \"reply\": 1-3 friendly sentences telling the user what you built or changed,",
  "  \"files\": { \"path\": complete file content, ... }, \"patches\": [ { \"path\", \"find\", \"replace\" } ], \"delete\": [ paths ] }.",
  "For a NEW app: put every file in \"files\" (at least index.html; usually index.html, style.css and app.js).",
  "For an EDIT of the current app: change only what is needed. Use \"patches\" for small changes (find must be an exact, unique snippet copied from the current file) and \"files\" with the complete new content for big rewrites. Do not resend unchanged files.",
  "Allowed file types: html, js, css, json, svg, txt, md, csv, glsl. Paths are simple and relative (e.g. app.js, game/levels.json). Keep the whole app under 400 KB of code.",
  "Write robust code: wait for sophia.ready, catch errors from the bridge and show friendly in-app messages, and never block the UI thread with infinite loops.",
].join("\n");

const PROMPT_LIMIT = 2_000;

function modelCompletion(config: ModelClientConfig, log?: SophiaLogger): StudioCompletion {
  return async ({ system, user, repair }) => {
    const result = await callSophiaModel({
      purpose: "studio",
      config,
      log,
      temperature: repair ? 0.2 : 0.5,
      maxTokens: 24_000,
      timeoutMs: 150_000,
      responseFormat: { type: "json_object" },
      messages: [
        { role: "system", content: repair ? system + "\n\nYour previous reply was rejected: " + repair + " Fix it and return one JSON object only." : system },
        { role: "user", content: user },
      ],
    });
    return result.text;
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
  const history = (input.history ?? []).slice(-12).map((turn) => ({ role: turn.role === "assistant" ? "assistant" as const : "user" as const, text: text(turn.text, PROMPT_LIMIT) })).filter((turn) => turn.text);
  const log = input.log as SophiaLogger | undefined;

  pruneRateLimits(input.buckets, STUDIO_WINDOW_MS, input.now);
  const rate = consumeRateLimit(input.buckets, "studio:" + input.userId, STUDIO_LIMIT, STUDIO_WINDOW_MS, input.now);
  if (!rate.ok) return { ok: false, status: 429, error: "Sophia has built a lot this hour. Try again a bit later." };

  const config = input.config ?? {};
  const complete = input.complete ?? (resolveModelMode(config) === "real" ? modelCompletion(config, log) : null);

  const fallback = (source: "mock" | "fallback", notice: string): StudioResult => {
    if (mode === "edit") return { ok: false, status: source === "mock" ? 503 : 502, error: source === "mock" ? "Sophia's cloud model isn't set up on this server, so she can't edit apps yet. Nothing was changed." : "Sophia couldn't finish that change. Nothing was changed; try saying it another way." };
    const template = pickStudioTemplate(prompt);
    return { ok: true, mode, name: template.name, emoji: template.emoji, description: template.description, reply: "Here's " + template.name + " to start with.", edit: { files: template.files }, bytes: studioBundleBytes(template.files), warnings: [], source, notice };
  };

  if (!complete) return fallback("mock", "Sophia's cloud model isn't set up on this server, so she started you from a ready-made app.");

  const system = STUDIO_SYSTEM;
  const user = studioUserMessage({ prompt, files: current, name: text(input.name, 60) || undefined, history });
  let repair: string | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let reply: string;
    try {
      reply = await complete({ system, user, repair });
    } catch (error) {
      log?.warn?.({ reason: error instanceof Error ? error.message.slice(0, 200) : "model failed" }, "studio generate model failed");
      break;
    }
    if (reply.length > STUDIO_LIMITS.maxModelReplyChars) { repair = "The reply was too long. Keep the app smaller or use patches."; continue; }
    let parsed: unknown;
    try { parsed = parseModelJson(reply); } catch { repair = "The reply was not valid JSON."; continue; }
    const record = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
    const editResult = parseStudioEdit(record);
    if (!editResult.ok) { repair = editResult.error; continue; }
    const edit = mode === "create" ? { files: editResult.edit.files ?? {} } : editResult.edit;
    const applied = applyStudioEdit(current ?? {}, edit);
    if (!applied.ok) { repair = applied.error; continue; }
    const missing = missingStudioReferences(applied.files);
    if (missing.length) { repair = "index.html loads files that are not in the app: " + missing.join(", ") + ". Include them or inline the code."; continue; }
    const remote = remoteStudioReferences(applied.files);
    if (remote.length) { repair = "The app loads remote resources the sandbox blocks: " + remote.slice(0, 3).join(", ") + ". Write that code yourself instead."; continue; }
    const warnings: string[] = [];
    if (mode === "create" && /\b(camera|mirror|selfie)\b/i.test(prompt) && !Object.values(applied.files).some((content) => content.includes("sophia.camera"))) {
      repair = "The user asked for a camera app but the code never calls sophia.camera.start. Use the live camera.";
      continue;
    }
    return {
      ok: true,
      mode,
      name: text(record.name, 60) || text(input.name, 60) || "My app",
      emoji: text(record.emoji, 8) || "🧩",
      description: text(record.description, 200),
      reply: text(record.reply, 600) || (mode === "edit" ? "Done. I updated the app." : "Your app is ready."),
      edit,
      bytes: applied.bytes,
      warnings,
      source: "model",
      notice: null,
    };
  }
  return fallback("fallback", "Sophia couldn't finish a custom app this time, so here is a ready-made one to start from.");
}
