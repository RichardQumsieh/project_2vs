import { FACE_CLEAR_RATIO, parseSophiaActions, type SophiaActionDirective } from "./avatar-motion";

export const AVATAR_TOOL_NAMES = [
  "generate_theme",
  "open_chat",
  "start_call",
  "change_settings",
  "edit_avatar",
  "search_messages",
] as const;

export type AvatarToolName = (typeof AVATAR_TOOL_NAMES)[number];

export type AvatarToolCall = {
  name: AvatarToolName;
  arguments: Record<string, string | number | boolean | null>;
  confirm: boolean;
};

export type LocalSophiaLine = {
  id: string;
  text: string;
  source: "sophia";
};

const CONFIRM_NAMES = new Set(["start_call"]);

export function parseAvatarTools(value: unknown): AvatarToolCall[] {
  if (!Array.isArray(value)) return [];
  const tools: AvatarToolCall[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== "string" || !(AVATAR_TOOL_NAMES as readonly string[]).includes(name)) continue;
    const args = sanitizeArgs((entry as { arguments?: unknown }).arguments);
    if (!toolArgumentsValid(name as AvatarToolName, args)) continue;
    tools.push({
      name: name as AvatarToolName,
      arguments: args,
      confirm: toolNeedsConfirmation(name, args),
    });
    if (tools.length >= 4) break;
  }
  return tools;
}

export function toolNeedsConfirmation(name: string, args: Record<string, string | number | boolean | null>) {
  if (CONFIRM_NAMES.has(name)) return true;
  if (/send|delete|remove/i.test(name)) return true;
  if (name === "change_settings" && /delete|wipe|erase/i.test(String(args.key ?? ""))) return true;
  return false;
}

export function confirmationCopy(tool: AvatarToolCall) {
  if (tool.name === "start_call") {
    const who = typeof tool.arguments.query === "string" ? tool.arguments.query : "this person";
    const mode = tool.arguments.mode === "video" ? "video" : "voice";
    return `Call ${who} with a ${mode} call? Nothing starts until you confirm.`;
  }
  return `Allow Sophia to ${tool.name.split("_").join(" ")}?`;
}

/**
 * Search only the lines the caller already has. The avatar page passes the
 * Sophia conversation on this device, never decrypted friend chats.
 */
export function searchLocalLines(query: string, lines: readonly LocalSophiaLine[]) {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  return lines.filter((line) => line.source === "sophia" && line.text.toLowerCase().includes(needle)).slice(0, 8);
}

export function directiveFromAvatarTool(tool: AvatarToolCall): SophiaActionDirective | null {
  if (tool.name !== "edit_avatar") return null;
  const [directive] = parseSophiaActions(tool.arguments);
  return directive ?? null;
}

/** Height of the Avatar Room top bar (back, title, Auto). */
export const AVATAR_TOP_BAR = 48;
/** The glass panel never takes more than this share of the screen. */
export const AVATAR_PANEL_MAX_RATIO = 1 - FACE_CLEAR_RATIO - 0.08;

export function avatarChromeFrame(input: {
  screenHeight: number;
  keyboardHeight: number;
  insetTop: number;
  insetBottom: number;
}) {
  const topBarTop = Math.max(input.insetTop, 8) + 8;
  const topBarBottom = topBarTop + AVATAR_TOP_BAR;
  const restingBottom = Math.max(input.insetBottom, 8) + 8;
  const bottom = input.keyboardHeight > 0 ? input.keyboardHeight + 8 : restingBottom;
  // Content-hugging panel: capped at 46% of the screen, and never under the top bar.
  const roomAboveKeyboard = input.screenHeight - bottom - topBarBottom - 16;
  const maxHeight = Math.max(120, Math.min(input.screenHeight * AVATAR_PANEL_MAX_RATIO, roomAboveKeyboard));
  return {
    topBarTop,
    topBarBottom,
    bottom,
    maxHeight,
    coversFace: input.keyboardHeight === 0 && bottom + maxHeight > input.screenHeight * (1 - FACE_CLEAR_RATIO) + 0.5,
    inputAboveKeyboard: bottom >= input.keyboardHeight,
  };
}

function toolArgumentsValid(name: AvatarToolName, args: Record<string, string | number | boolean | null>) {
  if (name === "generate_theme") return typeof args.prompt === "string" && args.prompt.trim().length > 0;
  if (name === "open_chat" || name === "search_messages") return typeof args.query === "string" && args.query.trim().length > 1;
  if (name === "start_call") return typeof args.query === "string" && args.query.trim().length > 1;
  if (name === "edit_avatar") return true;
  if (name === "change_settings") {
    if (args.key === "avatarAutomatic") return typeof args.value === "boolean";
    if (args.key === "lockDelayMs") return args.value === 0 || args.value === 30_000 || args.value === 60_000;
    return false;
  }
  return false;
}

function sanitizeArgs(value: unknown): Record<string, string | number | boolean | null> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const args: Record<string, string | number | boolean | null> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,24}$/.test(key)) continue;
    if (typeof entry === "string") args[key] = entry.slice(0, 180);
    else if (typeof entry === "number" && Number.isFinite(entry)) args[key] = entry;
    else if (typeof entry === "boolean" || entry === null) args[key] = entry;
  }
  return args;
}
