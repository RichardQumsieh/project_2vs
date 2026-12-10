import type { FastifyBaseLogger } from "fastify";
import { SandboxError, SandboxInstance } from "./living-sandbox.js";
import { validateMiniAppDefinition, validateUiScreen, type MiniAppDefinition, type UiScreen } from "./living-ui-spec.js";
import { resolveModelMode, type ModelClientConfig } from "./model-provider.js";
import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { callSophiaModel, type SophiaLogger } from "./sophia-model.js";
import { screenThemeText } from "./theme-content.js";
import { generateThemeForUser, parseModelJson } from "./theme-generate.js";
import type { GeneratedTheme } from "./theme-tokens.js";

/**
 * "App with no fixed screens": Sophia (the cloud model) writes a UI screen, a theme or a sandboxed
 * mini-app as JSON. Everything is validated here with the same spec and sandbox the phone uses,
 * and the phone validates again before rendering or running anything.
 */

export const LIVING_KINDS = ["screen", "miniapp", "theme"] as const;
export type LivingKind = (typeof LIVING_KINDS)[number];
export const LIVING_LIMIT = 24;
export const LIVING_WINDOW_MS = 60 * 60 * 1000;

export type LivingResult =
  | { ok: true; kind: "screen"; screen: UiScreen; warnings: string[]; source: "model" | "mock" | "fallback"; notice: string | null }
  | { ok: true; kind: "miniapp"; app: MiniAppDefinition; warnings: string[]; source: "model" | "mock" | "fallback"; notice: string | null }
  | { ok: true; kind: "theme"; theme: GeneratedTheme; warnings: string[]; source: "model" | "mock" | "fallback"; notice: string | null }
  | { ok: false; status: number; error: string };

export type LivingCompletion = (input: { system: string; user: string; repair?: string }) => Promise<string>;

const THEME_WORDS = /\b(theme|colou?rs?|palette|vibe|feel|mood|wallpaper|look like|aesthetic|dark mode|light mode|neon|pastel)\b/i;
const APP_WORDS = /\b(app|apps|game|games|tracker|calculator|counter|poll|polls|vot\w*|split\w*|timer|quiz|todo|to-do|checklist|planner|budget|score\w*|dice|habit\w*|countdown|tool)\b/i;

export function guessLivingKind(prompt: string): LivingKind {
  if (APP_WORDS.test(prompt)) return "miniapp";
  if (THEME_WORDS.test(prompt)) return "theme";
  return "screen";
}

const SPEC_DOC = [
  "UI spec (JSON). A screen is { \"v\": 1, \"title\": string, \"root\": node }.",
  "Nodes: stack {children, gap, padding, align}; row {children, gap, justify: start|center|end|between, wrap}; grid {columns 1-4, children};",
  "card {title, subtitle, emoji, glow, action, children}; tabs {tabs: [{label, children}]}; sheet {label, title, icon, children};",
  "text {value, variant: display|title|body|caption|mono, tone: default|muted|accent|success|warning|danger, align};",
  "button {label, icon (Ionicons name), variant: primary|secondary|ghost|danger, action, disabled}; input {id, label, placeholder, kind: text|number, value, submit};",
  "toggle {id, label, value, action}; list {items: [{title, subtitle, trailing, emoji, icon, action}]}; progress {value 0..1, label, tone};",
  "chart {kind: bar|line|ring, data: [{label, value}], max, label}; image {uri https only, alt}; emoji {value, size}; badge {label, tone}; divider; spacer {size}.",
  "Actions: {type:'event', name, value} (mini-apps only), {type:'navigate', to: inbox|today|plan|you|themes|avatar|living|library|agent|negotiations|notifications},",
  "{type:'send', text} (posts to the open chat only after the user approves), {type:'command', name: haptic|sound|copy|toast|openLibrary|askSophia|reset, arg}.",
].join(" ");

const SCREEN_SYSTEM = [
  "You are Sophia, an AI that designs native app screens on the fly for a private messenger.",
  "Return ONE JSON object: a screen in the UI spec below. No markdown, no code, no HTML.",
  "Make it useful, beautiful and specific to the request: real labels, sensible sections, cards, charts or lists where they help.",
  "Never invent personal data about the user; use clearly example values or empty inputs.",
  SPEC_DOC,
].join(" ");

const MINIAPP_SYSTEM = [
  "You are Sophia, an AI that writes tiny interactive mini-apps for a private messenger.",
  "Return ONE JSON object: {\"id\": kebab-case id, \"name\": short name, \"emoji\": one emoji, \"description\": one sentence, \"source\": JavaScript code, \"seed\": optional starting data}.",
  "The code runs in a locked interpreter that supports: const/let/var, function declarations, arrow functions, if/else, for, for...of, while, break/continue,",
  "objects, arrays, spread, destructuring, template strings, ?. and ??, Math, JSON, Object.keys/values/entries, Number, String, and array/string methods.",
  "NOT available: classes, new, this, try/catch, switch, regex, async, network, timers, DOM, imports.",
  "The code must define render(state) that returns a UI spec node, and may define init(seed) returning the first state and on(event, state, value, inputs) returning the next state.",
  "inputs maps input ids to their current text. Capabilities: sophia.get(key, fallback), sophia.set(key, value) (private storage), sophia.send(text) (asks the user before posting to the chat), sophia.toast(text), sophia.now().",
  "Keep the code under 8000 characters, deterministic, and free of infinite loops.",
  SPEC_DOC,
].join(" ");

export function livingSystemPrompt(kind: "screen" | "miniapp") {
  return kind === "screen" ? SCREEN_SYSTEM : MINIAPP_SYSTEM;
}

/** Run a mini-app once in the sandbox: it must start, render and pass the UI spec. */
export function checkMiniApp(app: MiniAppDefinition): { ok: true; warnings: string[] } | { ok: false; error: string } {
  try {
    const box = new SandboxInstance(app.source, {
      maxSteps: 150_000,
      host: { sophia: { get: (_key, fallback) => fallback ?? null, set: () => true, send: () => "pending-approval", toast: () => null, now: () => Date.now(), name: app.name } },
    });
    if (!box.has("render")) return { ok: false, error: "The mini-app has no render(state) function." };
    const state = box.has("init") ? box.call("init", [app.seed ?? null]) ?? {} : app.seed ?? {};
    const checked = validateUiScreen(box.call("render", [state]));
    if (!checked.ok) return { ok: false, error: checked.errors[0] ?? "render(state) returned an invalid screen." };
    return { ok: true, warnings: checked.warnings };
  } catch (error) {
    return { ok: false, error: error instanceof SandboxError ? error.message : "The mini-app crashed while starting." };
  }
}

function slug(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "mini-app";
}

/** Offline screen when the model is not configured or fails: still a real, useful layout. */
export function fallbackScreen(prompt: string): UiScreen {
  const title = prompt.trim().replace(/\s+/g, " ").slice(0, 60) || "Your screen";
  const checked = validateUiScreen({
    v: 1,
    title,
    root: { type: "stack", gap: 12, children: [
      { type: "card", glow: true, emoji: "✨", title, subtitle: "Sophia sketched this screen for you. Ask again when she is online for a richer version.", children: [] },
      { type: "row", gap: 8, wrap: true, children: [
        { type: "button", label: "Chats", icon: "chatbubbles-outline", variant: "secondary", action: { type: "navigate", to: "inbox" } },
        { type: "button", label: "Mini-apps", icon: "apps-outline", variant: "secondary", action: { type: "navigate", to: "library" } },
        { type: "button", label: "Ask Sophia", icon: "sparkles-outline", action: { type: "command", name: "askSophia", arg: prompt.slice(0, 200) } },
      ] },
    ] },
  });
  if (!checked.ok) throw new Error("fallback screen invalid");
  return checked.screen;
}

/** Offline mini-app: a checklist named after the request. */
export function fallbackMiniApp(prompt: string): MiniAppDefinition {
  const name = prompt.trim().replace(/\s+/g, " ").slice(0, 40) || "Checklist";
  const source = [
    "function init() { return { items: [] }; }",
    "function on(event, state, value, inputs) {",
    "  if (event === 'add') { const text = (inputs.item || '').trim(); if (!text) return state; return { items: [...state.items, { text, done: false }].slice(-50) }; }",
    "  if (event === 'toggle') return { items: state.items.map((it, i) => i === value ? { text: it.text, done: !it.done } : it) };",
    "  if (event === 'clear') return { items: state.items.filter(it => !it.done) };",
    "  return state;",
    "}",
    "function render(state) {",
    "  const done = state.items.filter(it => it.done).length;",
    "  return { type: 'stack', gap: 10, children: [",
    "    { type: 'progress', value: state.items.length ? done / state.items.length : 0, label: done + ' of ' + state.items.length + ' done', tone: 'accent' },",
    "    { type: 'list', items: state.items.map((it, i) => ({ title: it.text, emoji: it.done ? '✅' : '⬜️', action: { type: 'event', name: 'toggle', value: i } })) },",
    "    { type: 'row', gap: 8, children: [ { type: 'input', id: 'item', placeholder: 'Add an item', submit: { type: 'event', name: 'add' } }, { type: 'button', label: 'Add', icon: 'add', action: { type: 'event', name: 'add' } } ] },",
    "    { type: 'button', label: 'Clear done', variant: 'ghost', action: { type: 'event', name: 'clear' } }",
    "  ] };",
    "}",
  ].join("\n");
  return { v: 1, id: "sophia-" + slug(name), name, emoji: "📝", description: "A checklist Sophia made for: " + name, source, author: "sophia" };
}

function modelCompletion(config: ModelClientConfig, log?: SophiaLogger): LivingCompletion {
  return async ({ system, user, repair }) => {
    const result = await callSophiaModel({
      purpose: "living",
      config,
      log,
      temperature: repair ? 0.2 : 0.6,
      maxTokens: 4_000,
      responseFormat: { type: "json_object" },
      messages: [
        { role: "system", content: repair ? system + " Your previous reply was rejected: " + repair + " Fix it and return one JSON object only." : system },
        { role: "user", content: user },
      ],
    });
    return result.text;
  };
}

export async function generateLiving(input: {
  userId: string;
  prompt: string;
  kind?: LivingKind | "auto";
  now: number;
  buckets: Map<string, RateBucket>;
  config?: ModelClientConfig;
  log?: SophiaLogger | FastifyBaseLogger;
  complete?: LivingCompletion;
}): Promise<LivingResult> {
  const screened = screenThemeText(input.prompt, 400);
  if (!screened.ok) return { ok: false, status: 400, error: screened.error };
  const prompt = screened.text;
  const kind: LivingKind = !input.kind || input.kind === "auto" ? guessLivingKind(prompt) : input.kind;
  const log = input.log as SophiaLogger | undefined;

  if (kind === "theme") {
    const theme = await generateThemeForUser({ userId: input.userId, prompt: prompt.slice(0, 180), now: input.now, buckets: input.buckets, config: input.config, log });
    if (!theme.ok) return theme;
    return { ok: true, kind: "theme", theme: theme.theme, warnings: [], source: theme.source, notice: theme.notice };
  }

  pruneRateLimits(input.buckets, LIVING_WINDOW_MS, input.now);
  const rate = consumeRateLimit(input.buckets, "living:" + input.userId, LIVING_LIMIT, LIVING_WINDOW_MS, input.now);
  if (!rate.ok) return { ok: false, status: 429, error: "Sophia has built a lot this hour. Try again later." };

  const config = input.config ?? {};
  const complete = input.complete ?? (resolveModelMode(config) === "real" ? modelCompletion(config, log) : null);
  if (!complete) {
    return kind === "screen"
      ? { ok: true, kind, screen: fallbackScreen(prompt), warnings: [], source: "mock", notice: null }
      : { ok: true, kind, app: fallbackMiniApp(prompt), warnings: [], source: "mock", notice: null };
  }

  const system = livingSystemPrompt(kind);
  let repair: string | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let text: string;
    try {
      text = await complete({ system, user: JSON.stringify({ request: prompt }), repair });
    } catch (error) {
      log?.warn?.({ reason: error instanceof Error ? error.message.slice(0, 200) : "model failed" }, "living generate model failed");
      break;
    }
    if (text.length > 60_000) { repair = "The reply was too long."; continue; }
    let parsed: unknown;
    try { parsed = parseModelJson(text); } catch { repair = "The reply was not valid JSON."; continue; }
    if (kind === "screen") {
      const checked = validateUiScreen(parsed);
      if (checked.ok) return { ok: true, kind, screen: checked.screen, warnings: checked.warnings, source: "model", notice: null };
      repair = checked.errors.join(" ").slice(0, 300);
      continue;
    }
    const candidate = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ...(parsed as Record<string, unknown>), v: 1, author: "sophia", id: "sophia-" + slug(String((parsed as Record<string, unknown>).id ?? (parsed as Record<string, unknown>).name ?? prompt)) }
      : parsed;
    const app = validateMiniAppDefinition(candidate);
    if (!app.ok) { repair = app.error; continue; }
    const run = checkMiniApp(app.app);
    if (!run.ok) { repair = run.error; continue; }
    return { ok: true, kind, app: app.app, warnings: run.warnings, source: "model", notice: null };
  }
  return kind === "screen"
    ? { ok: true, kind, screen: fallbackScreen(prompt), warnings: [], source: "fallback", notice: "Sophia could not finish a custom screen, so here is a simple one." }
    : { ok: true, kind, app: fallbackMiniApp(prompt), warnings: [], source: "fallback", notice: "Sophia could not finish that mini-app, so here is a checklist you can use." };
}
