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

export function avatarChromeFrame(input: {
  screenHeight: number;
  keyboardHeight: number;
  insetTop: number;
  insetBottom: number;
}) {
  const faceBottom = input.screenHeight * FACE_CLEAR_RATIO;
  const restingBottom = Math.max(input.insetBottom, 8);
  const keyboardBottom = input.keyboardHeight > 0 ? input.keyboardHeight + 6 : restingBottom;
  const available = input.screenHeight - faceBottom - keyboardBottom;
  const bottom = available >= 72 ? keyboardBottom : Math.max(restingBottom, input.screenHeight - faceBottom - 72);
  return {
    top: faceBottom,
    bottom,
    backTop: Math.max(input.insetTop, 8),
    coversFace: faceBottom > input.screenHeight * FACE_CLEAR_RATIO + 0.5,
    inputAboveKeyboard: bottom + 1 >= keyboardBottom,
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
