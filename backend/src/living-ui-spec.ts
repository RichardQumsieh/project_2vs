/**
 * Sophia's "living app" UI language: a safe, declarative JSON spec that Sophia (or a sandboxed
 * mini-app) writes, and the native renderer turns into polished neon components.
 *
 * Shared, dependency-free file. The canonical copy lives in backend/src/living-ui-spec.ts and an
 * identical copy in frontend/lib/living/ui-spec.ts (used by the mobile app). A backend test fails
 * if the two drift apart. Both the server (model output) and the phone (anything received or run)
 * validate with the same function.
 */

export const UI_SPEC_VERSION = 1;

export const UI_LIMITS = {
  nodes: 400,
  depth: 14,
  text: 2_000,
  label: 80,
  children: 60,
  listItems: 120,
  chartPoints: 48,
  tabs: 6,
} as const;

export const NAV_TARGETS = ["inbox", "today", "plan", "you", "themes", "avatar", "living", "library", "agent", "negotiations", "notifications"] as const;
export const UI_COMMANDS = ["haptic", "sound", "copy", "toast", "openLibrary", "askSophia", "reset"] as const;
export const TEXT_VARIANTS = ["display", "title", "body", "caption", "mono"] as const;
export const TONES = ["default", "muted", "accent", "success", "warning", "danger"] as const;
export const BUTTON_VARIANTS = ["primary", "secondary", "ghost", "danger"] as const;
export const CHART_KINDS = ["bar", "line", "ring"] as const;

export type NavTarget = (typeof NAV_TARGETS)[number];
export type UiCommand = (typeof UI_COMMANDS)[number];
export type Tone = (typeof TONES)[number];
export type UiJson = null | boolean | number | string | UiJson[] | { [key: string]: UiJson };

export type UiAction =
  | { type: "event"; name: string; value?: UiJson }
  | { type: "navigate"; to: NavTarget }
  | { type: "send"; text: string }
  | { type: "command"; name: UiCommand; arg?: string }
  | { type: "miniapp"; id: string };

export type UiListItem = { id?: string; title: string; subtitle?: string; trailing?: string; icon?: string; emoji?: string; action?: UiAction };
export type UiChartPoint = { label: string; value: number };

export type UiNode =
  | { type: "stack"; gap?: number; padding?: number; align?: "start" | "center" | "end" | "stretch"; children: UiNode[] }
  | { type: "row"; gap?: number; justify?: "start" | "center" | "end" | "between"; align?: "start" | "center" | "end"; wrap?: boolean; children: UiNode[] }
  | { type: "grid"; columns: number; gap?: number; children: UiNode[] }
  | { type: "card"; title?: string; subtitle?: string; emoji?: string; glow?: boolean; action?: UiAction; children: UiNode[] }
  | { type: "tabs"; tabs: { label: string; children: UiNode[] }[] }
  | { type: "sheet"; label: string; title?: string; icon?: string; children: UiNode[] }
  | { type: "text"; value: string; variant?: (typeof TEXT_VARIANTS)[number]; tone?: Tone; align?: "start" | "center" | "end" }
  | { type: "button"; label: string; icon?: string; variant?: (typeof BUTTON_VARIANTS)[number]; action: UiAction; disabled?: boolean }
  | { type: "input"; id: string; label?: string; placeholder?: string; kind?: "text" | "number"; value?: string; submit?: UiAction }
  | { type: "toggle"; id: string; label: string; value: boolean; action?: UiAction }
  | { type: "list"; items: UiListItem[] }
  | { type: "progress"; value: number; label?: string; tone?: Tone }
  | { type: "chart"; kind: (typeof CHART_KINDS)[number]; data: UiChartPoint[]; max?: number; label?: string }
  | { type: "image"; uri: string; alt: string; aspect?: number }
  | { type: "emoji"; value: string; size?: number }
  | { type: "badge"; label: string; tone?: Tone }
  | { type: "divider" }
  | { type: "spacer"; size?: number };

export type UiScreen = { v: 1; title?: string; root: UiNode };

export type UiValidation = { ok: true; screen: UiScreen; warnings: string[] } | { ok: false; errors: string[] };

type Ctx = { nodes: number; warnings: string[] };

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Plain, visible text only: no control characters, no markup, capped length. */
export function cleanText(value: unknown, max: number = UI_LIMITS.text): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, max);
  return text;
}

function clampNum(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(min, Math.min(max, value));
}

function oneOf<T extends string>(value: unknown, list: readonly T[]): T | undefined {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? value as T : undefined;
}

const ICON = /^[a-z0-9-]{1,40}$/;
const EVENT_NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function cleanJson(value: unknown, depth = 0): UiJson | undefined {
  if (depth > 6) return undefined;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return value.slice(0, UI_LIMITS.text);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => cleanJson(item, depth + 1) ?? null);
  if (isObj(value)) {
    const out: { [key: string]: UiJson } = {};
    for (const key of Object.keys(value).slice(0, 40)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      const item = cleanJson(value[key], depth + 1);
      if (item !== undefined) out[key] = item;
    }
    return out;
  }
  return undefined;
}

export function validateAction(value: unknown): UiAction | null {
  if (!isObj(value)) return null;
  switch (value.type) {
    case "event": {
      if (typeof value.name !== "string" || !EVENT_NAME.test(value.name)) return null;
      const payload = cleanJson(value.value);
      return payload === undefined ? { type: "event", name: value.name } : { type: "event", name: value.name, value: payload };
    }
    case "navigate": { const to = oneOf(value.to, NAV_TARGETS); return to ? { type: "navigate", to } : null; }
    case "send": { const text = cleanText(value.text, 1_000); return text && text.trim() ? { type: "send", text: text.trim() } : null; }
    case "command": {
      const name = oneOf(value.name, UI_COMMANDS);
      if (!name) return null;
      const arg = cleanText(value.arg, 200);
      return arg ? { type: "command", name, arg } : { type: "command", name };
    }
    case "miniapp": return typeof value.id === "string" && ID.test(value.id) ? { type: "miniapp", id: value.id } : null;
    default: return null;
  }
}

function children(value: unknown, depth: number, ctx: Ctx, max: number = UI_LIMITS.children): UiNode[] {
  if (!Array.isArray(value)) return [];
  if (value.length > max) ctx.warnings.push("Too many children; extra items were dropped.");
  const out: UiNode[] = [];
  for (const item of value.slice(0, max)) {
    const node = validateNode(item, depth + 1, ctx);
    if (node) out.push(node);
  }
  return out;
}

function validateNode(value: unknown, depth: number, ctx: Ctx): UiNode | null {
  if (depth > UI_LIMITS.depth) { ctx.warnings.push("The layout is nested too deeply; inner parts were dropped."); return null; }
  if (typeof value === "string") value = { type: "text", value };
  if (!isObj(value)) { ctx.warnings.push("Dropped a part that is not an object."); return null; }
  ctx.nodes += 1;
  if (ctx.nodes > UI_LIMITS.nodes) { if (ctx.nodes === UI_LIMITS.nodes + 1) ctx.warnings.push("The screen has too many parts; the rest were dropped."); return null; }
  const label = (key: string, max: number = UI_LIMITS.label) => cleanText(value[key], max) ?? undefined;
  const icon = typeof value.icon === "string" && ICON.test(value.icon) ? value.icon : undefined;
  const gap = clampNum(value.gap, 0, 32);
  switch (value.type) {
    case "stack": {
      const align = oneOf(value.align, ["start", "center", "end", "stretch"] as const);
      return strip({ type: "stack" as const, gap, padding: clampNum(value.padding, 0, 32), align, children: children(value.children, depth, ctx) });
    }
    case "row": {
      return strip({ type: "row" as const, gap, justify: oneOf(value.justify, ["start", "center", "end", "between"] as const), align: oneOf(value.align, ["start", "center", "end"] as const), wrap: typeof value.wrap === "boolean" ? value.wrap : undefined, children: children(value.children, depth, ctx) });
    }
    case "grid": return strip({ type: "grid" as const, columns: Math.round(clampNum(value.columns, 1, 4) ?? 2), gap, children: children(value.children, depth, ctx) });
    case "card": {
      const action = value.action === undefined ? undefined : validateAction(value.action) ?? undefined;
      return strip({ type: "card" as const, title: label("title"), subtitle: label("subtitle", 200), emoji: label("emoji", 8), glow: typeof value.glow === "boolean" ? value.glow : undefined, action, children: children(value.children, depth, ctx) });
    }
    case "tabs": {
      if (!Array.isArray(value.tabs)) return null;
      const tabs = value.tabs.slice(0, UI_LIMITS.tabs).flatMap((tab) => {
        if (!isObj(tab)) return [];
        const name = cleanText(tab.label, 24);
        return name ? [{ label: name, children: children(tab.children, depth, ctx) }] : [];
      });
      return tabs.length ? { type: "tabs", tabs } : null;
    }
    case "sheet": {
      const name = label("label");
      return name ? strip({ type: "sheet" as const, label: name, title: label("title"), icon, children: children(value.children, depth, ctx) }) : null;
    }
    case "text": {
      const text = cleanText(value.value);
      if (text === null) return null;
      return strip({ type: "text" as const, value: text, variant: oneOf(value.variant, TEXT_VARIANTS), tone: oneOf(value.tone, TONES), align: oneOf(value.align, ["start", "center", "end"] as const) });
    }
    case "button": {
      const name = label("label");
      const action = validateAction(value.action);
      if (!name || !action) { ctx.warnings.push("Dropped a button without a label or a valid action."); return null; }
      return strip({ type: "button" as const, label: name, icon, variant: oneOf(value.variant, BUTTON_VARIANTS), action, disabled: value.disabled === true ? true : undefined });
    }
    case "input": {
      if (typeof value.id !== "string" || !ID.test(value.id)) return null;
      const submit = value.submit === undefined ? undefined : validateAction(value.submit) ?? undefined;
      return strip({ type: "input" as const, id: value.id, label: label("label"), placeholder: label("placeholder", 120), kind: oneOf(value.kind, ["text", "number"] as const), value: cleanText(value.value, 500) ?? undefined, submit });
    }
    case "toggle": {
      const name = label("label");
      if (typeof value.id !== "string" || !ID.test(value.id) || !name) return null;
      const action = value.action === undefined ? undefined : validateAction(value.action) ?? undefined;
      return strip({ type: "toggle" as const, id: value.id, label: name, value: value.value === true, action });
    }
    case "list": {
      if (!Array.isArray(value.items)) return null;
      const items = value.items.slice(0, UI_LIMITS.listItems).flatMap((item): UiListItem[] => {
        if (typeof item === "string") item = { title: item };
        if (!isObj(item)) return [];
        const title = cleanText(item.title, 160);
        if (!title) return [];
        const action = item.action === undefined ? undefined : validateAction(item.action) ?? undefined;
        return [strip({
          id: typeof item.id === "string" && ID.test(item.id) ? item.id : undefined,
          title,
          subtitle: cleanText(item.subtitle, 240) ?? undefined,
          trailing: cleanText(item.trailing, 40) ?? undefined,
          icon: typeof item.icon === "string" && ICON.test(item.icon) ? item.icon : undefined,
          emoji: cleanText(item.emoji, 8) ?? undefined,
          action,
        })];
      });
      return { type: "list", items };
    }
    case "progress": {
      const amount = clampNum(value.value, 0, 1);
      if (amount === undefined) return null;
      return strip({ type: "progress" as const, value: amount, label: label("label"), tone: oneOf(value.tone, TONES) });
    }
    case "chart": {
      if (!Array.isArray(value.data)) return null;
      const data = value.data.slice(0, UI_LIMITS.chartPoints).flatMap((point) => {
        if (!isObj(point)) return [];
        const name = cleanText(point.label, 24);
        const amount = clampNum(point.value, -1e9, 1e9);
        return name !== null && amount !== undefined ? [{ label: name, value: amount }] : [];
      });
      if (!data.length) return null;
      return strip({ type: "chart" as const, kind: oneOf(value.kind, CHART_KINDS) ?? "bar", data, max: clampNum(value.max, 0, 1e9), label: label("label") });
    }
    case "image": {
      const uri = typeof value.uri === "string" ? value.uri.trim() : "";
      if (!/^https:\/\/[^\s"'<>]{4,900}$/.test(uri)) { ctx.warnings.push("Dropped an image that is not a secure https link."); return null; }
      return strip({ type: "image" as const, uri, alt: label("alt", 200) ?? "Image", aspect: clampNum(value.aspect, 0.3, 3) });
    }
    case "emoji": {
      const emoji = cleanText(value.value, 16);
      return emoji ? strip({ type: "emoji" as const, value: emoji, size: clampNum(value.size, 12, 120) }) : null;
    }
    case "badge": {
      const name = label("label", 40);
      return name ? strip({ type: "badge" as const, label: name, tone: oneOf(value.tone, TONES) }) : null;
    }
    case "divider": return { type: "divider" };
    case "spacer": return strip({ type: "spacer" as const, size: clampNum(value.size, 2, 64) });
    default:
      ctx.warnings.push("Dropped an unknown part type " + String(value.type).slice(0, 20) + ".");
      return null;
  }
}

function strip<T extends object>(value: T): T {
  for (const key of Object.keys(value) as (keyof T)[]) if (value[key] === undefined) delete value[key];
  return value;
}

/**
 * Validate and sanitize a screen. Accepts { v, title, root } or a bare node (wrapped automatically).
 * Unknown or unsafe parts are dropped with a warning; a screen with no usable root is rejected.
 */
export function validateUiScreen(value: unknown): UiValidation {
  if (!isObj(value)) return { ok: false, errors: ["The screen must be a JSON object."] };
  const ctx: Ctx = { nodes: 0, warnings: [] };
  const rootSource = "root" in value ? value.root : value;
  const root = validateNode(rootSource, 0, ctx);
  if (!root) return { ok: false, errors: ["The screen has no valid root part.", ...ctx.warnings] };
  const title = cleanText(value.title, UI_LIMITS.label) ?? undefined;
  return { ok: true, screen: title ? { v: 1, title, root } : { v: 1, root }, warnings: ctx.warnings };
}

/** Collect every input id in a screen, so the host can keep their current values. */
export function inputIds(node: UiNode): string[] {
  const out: string[] = [];
  const walk = (item: UiNode) => {
    if (item.type === "input" || item.type === "toggle") out.push(item.id);
    if ("children" in item) item.children.forEach(walk);
    if (item.type === "tabs") item.tabs.forEach((tab) => tab.children.forEach(walk));
  };
  walk(node);
  return out;
}

// ---------------------------------------------------------------- mini-apps

/**
 * source: the most code a mini-app may have (the sandbox parses up to the same size).
 * inline: the largest PM1APP: chat payload. Bigger apps travel as an encrypted file
 * attachment (PM1APPF:) through the normal E2EE media pipeline instead.
 */
export const MINI_APP_LIMITS = { source: 32_000, inline: 12_000, name: 40, description: 200, state: 6_000 } as const;
export const MINI_APP_PREFIX = "PM1APP:";

export type MiniAppDefinition = {
  v: 1;
  /** Stable id: storage, the library and shares all key on it. */
  id: string;
  name: string;
  emoji: string;
  description?: string;
  /** Mini-app JavaScript (the safe subset). Defines render(state) and optionally init() and on(event, state, value, inputs). */
  source: string;
  /** Optional starting state shared with the card (for example a poll's question). */
  seed?: UiJson;
  /** Who made it: a built-in, Sophia, or a person. */
  author?: "builtin" | "sophia" | "person";
};

export type MiniAppValidation = { ok: true; app: MiniAppDefinition } | { ok: false; error: string };

export function validateMiniAppDefinition(value: unknown): MiniAppValidation {
  if (!isObj(value)) return { ok: false, error: "A mini-app must be a JSON object." };
  if (typeof value.id !== "string" || !ID.test(value.id)) return { ok: false, error: "A mini-app needs a short id (letters, numbers, - or _)." };
  const name = cleanText(value.name, MINI_APP_LIMITS.name)?.trim();
  if (!name) return { ok: false, error: "A mini-app needs a name." };
  if (typeof value.source !== "string" || !value.source.trim()) return { ok: false, error: "A mini-app needs code." };
  if (value.source.length > MINI_APP_LIMITS.source) return { ok: false, error: "The mini-app code is too long." };
  const emoji = cleanText(value.emoji, 8)?.trim() || "✨";
  const description = cleanText(value.description, MINI_APP_LIMITS.description)?.trim() || undefined;
  const seed = value.seed === undefined ? undefined : cleanJson(value.seed);
  if (seed !== undefined && JSON.stringify(seed).length > MINI_APP_LIMITS.state) return { ok: false, error: "The mini-app starting data is too large." };
  const author = oneOf(value.author, ["builtin", "sophia", "person"] as const);
  return { ok: true, app: strip({ v: 1, id: value.id, name, emoji, description, source: value.source, seed, author }) };
}

export function encodeMiniAppPayload(app: MiniAppDefinition): string {
  return MINI_APP_PREFIX + JSON.stringify(app);
}

/** True when the app is too big to send inline and must go as an encrypted attachment. */
export function miniAppNeedsAttachment(app: MiniAppDefinition) {
  return encodeMiniAppPayload(app).length > MINI_APP_LIMITS.inline;
}

export function parseMiniAppPayload(plaintext: string): MiniAppDefinition | null {
  if (typeof plaintext !== "string" || !plaintext.startsWith(MINI_APP_PREFIX)) return null;
  try {
    const result = validateMiniAppDefinition(JSON.parse(plaintext.slice(MINI_APP_PREFIX.length)));
    return result.ok ? result.app : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- mini-apps sent as attachments

export const MINI_APP_FILE_PREFIX = "PM1APPF:";
/** Encrypted JSON of a whole MiniAppDefinition: far below the file pipeline's limits. */
export const MINI_APP_FILE_MAX_BYTES = 256_000;

/** A card for a mini-app whose code is in an encrypted attachment (key and nonce stay inside the E2EE message). */
export type MiniAppFileRef = {
  v: 1;
  id: string;
  name: string;
  emoji: string;
  description?: string;
  author?: "builtin" | "sophia" | "person";
  file: { id: string; k: string; n: string; bytes: number };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function validateMiniAppFileRef(value: unknown): MiniAppFileRef | null {
  if (!isObj(value) || value.v !== 1) return null;
  if (typeof value.id !== "string" || !ID.test(value.id)) return null;
  const name = cleanText(value.name, MINI_APP_LIMITS.name)?.trim();
  if (!name) return null;
  const file = value.file;
  if (!isObj(file)) return null;
  if (typeof file.id !== "string" || !UUID.test(file.id)) return null;
  if (typeof file.k !== "string" || file.k.length !== 44 || !B64.test(file.k)) return null;
  if (typeof file.n !== "string" || file.n.length !== 16 || !B64.test(file.n)) return null;
  if (typeof file.bytes !== "number" || !Number.isInteger(file.bytes) || file.bytes < 17 || file.bytes > MINI_APP_FILE_MAX_BYTES + 16) return null;
  const emoji = cleanText(value.emoji, 8)?.trim() || "✨";
  const description = cleanText(value.description, MINI_APP_LIMITS.description)?.trim() || undefined;
  const author = oneOf(value.author, ["builtin", "sophia", "person"] as const);
  return strip({ v: 1 as const, id: value.id, name, emoji, description, author, file: { id: file.id, k: file.k, n: file.n, bytes: file.bytes } });
}

export function encodeMiniAppFileRef(ref: MiniAppFileRef): string {
  return MINI_APP_FILE_PREFIX + JSON.stringify(ref);
}

export function parseMiniAppFileRef(plaintext: string): MiniAppFileRef | null {
  if (typeof plaintext !== "string" || !plaintext.startsWith(MINI_APP_FILE_PREFIX)) return null;
  try {
    return validateMiniAppFileRef(JSON.parse(plaintext.slice(MINI_APP_FILE_PREFIX.length)));
  } catch {
    return null;
  }
}

/** The attachment's plaintext bytes are this JSON; parse it back and check it belongs to the card. */
export function miniAppFromAttachmentText(text: string, ref: Pick<MiniAppFileRef, "id">): MiniAppValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "The mini-app attachment is not valid JSON." };
  }
  const result = validateMiniAppDefinition(parsed);
  if (result.ok && result.app.id !== ref.id) return { ok: false, error: "The mini-app attachment does not match its card." };
  return result;
}
