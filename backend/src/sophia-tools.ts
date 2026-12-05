/**
 * Sophia's native tools (OpenAI-compatible function calling).
 *
 * Server tools run on the API (themes, studio scene, memory, media generation).
 * Client tools run on the person's phone, because only the device can read and
 * encrypt end-to-end encrypted chats (open, read, draft, send, send media).
 * The model sees one list; the loop routes each call by `where`.
 */

import { z } from "zod";
import { SCENE_MOODS, SCENE_PRESET_IDS, SCENE_WEATHER } from "./studio-scene.js";
import type { ChatTool } from "./sophia-model.js";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a #RRGGBB hex colour");
const chatRef = z.string().trim().min(1).max(80).describe("A chat or contact name, @username, or chat id from list_chats.");
const ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;

export const TOOL_SPECS = {
  // ---- server tools -------------------------------------------------------
  apply_theme: {
    where: "server",
    description: "Generate a complete app theme from a description and apply it across the app right now (saved to the account). Use for any request to change the app's look, colours or vibe.",
    schema: z.object({
      prompt: z.string().trim().min(2).max(180).describe("What the theme should feel like, e.g. 'rainy night, deep blue glass with soft neon'."),
    }).strict(),
  },
  modify_theme: {
    where: "server",
    description: "Tweak the theme that is currently applied (e.g. 'darker', 'more neon', 'warmer', 'less purple') and apply the result.",
    schema: z.object({
      tweak: z.string().trim().min(2).max(120),
    }).strict(),
  },
  set_studio_scene: {
    where: "server",
    description: "Change the Avatar Studio's live 3D background around Sophia. Pick a preset, or compose a custom scene from params (any field can be omitted). Weather is animated particles (rain with splashes, snow, fireflies, stars, dust); lightning flashes per minute; wetness makes the floor reflective.",
    schema: z.object({
      preset: z.enum(SCENE_PRESET_IDS as [string, ...string[]]).optional(),
      label: z.string().max(40).optional().describe("Short name for a custom scene, e.g. 'Cosy rainy loft'."),
      skyTop: hexColor.optional(),
      skyHorizon: hexColor.optional(),
      fogColor: hexColor.optional(),
      fogDensity: z.number().min(0).max(1).optional(),
      mood: z.enum(SCENE_MOODS).optional(),
      lightColor: hexColor.optional(),
      lightIntensity: z.number().min(0.2).max(2).optional(),
      groundColor: hexColor.optional(),
      wetness: z.number().min(0).max(1).optional(),
      weather: z.enum(SCENE_WEATHER).optional(),
      intensity: z.number().min(0).max(1).optional(),
      wind: z.number().min(-1).max(1).optional(),
      clouds: z.number().min(0).max(1).optional(),
      lightning: z.number().int().min(0).max(12).optional(),
      accent: hexColor.optional(),
    }).strict(),
  },
  remember: {
    where: "server",
    description: "Save a durable fact about the person (name they like, preferences, interests, people in their life). Never store secrets, passwords or card numbers.",
    schema: z.object({
      kind: z.enum(["fact", "preference", "tone", "interest"]),
      text: z.string().trim().min(2).max(80),
    }).strict(),
  },
  generate_image: {
    where: "server",
    description: "Generate an image from a prompt. Returns a media_id once the image is ready; the person sees a preview card in the studio.",
    schema: z.object({
      prompt: z.string().trim().min(3).max(900),
      aspect_ratio: z.enum(ASPECTS).optional(),
    }).strict(),
  },
  generate_video: {
    where: "server",
    description: "Start generating a short video (async). Returns a media_id with status 'pending'. Call wait_for_media before sending or describing the finished video. Optionally animate an image you generated earlier (from_media_id).",
    schema: z.object({
      prompt: z.string().trim().min(3).max(900),
      duration_seconds: z.number().int().min(2).max(10).optional().describe("Default 6. Short clips fit chat attachment limits."),
      aspect_ratio: z.enum(ASPECTS).optional(),
      from_media_id: z.string().uuid().optional(),
    }).strict(),
  },
  check_media: {
    where: "server",
    description: "Look up the current status of a generated image or video without waiting.",
    schema: z.object({ media_id: z.string().uuid() }).strict(),
  },

  // ---- client tools (run on the phone) -----------------------------------
  list_chats: {
    where: "client",
    description: "List the person's chats on this device, optionally filtered by a name. Use it to resolve who 'Ada' is before opening or sending.",
    schema: z.object({ query: z.string().trim().max(80).optional() }).strict(),
  },
  open_chat: {
    where: "client",
    description: "Open a chat in a mini window floating over the studio (Sophia stays live). The person can drag, resize, minimise or close it.",
    schema: z.object({ chat: chatRef }).strict(),
  },
  close_chat: {
    where: "client",
    description: "Close the mini chat window.",
    schema: z.object({}).strict(),
  },
  read_chat: {
    where: "client",
    description: "Read the latest decrypted messages of a chat on the device. Only when the person asks you to read, summarise or reply to that chat.",
    schema: z.object({ chat: chatRef.optional(), limit: z.number().int().min(1).max(30).optional() }).strict(),
  },
  draft_message: {
    where: "client",
    description: "Put a message into the chat's composer as a draft without sending it.",
    schema: z.object({ chat: chatRef.optional(), text: z.string().trim().min(1).max(4000) }).strict(),
  },
  send_message: {
    where: "client",
    description: "Send a text message in a chat through the end-to-end encrypted path. The phone shows a one-tap confirm unless the person allowed auto-send. The result says whether it was sent, cancelled, queued or failed.",
    schema: z.object({ chat: chatRef.optional(), text: z.string().trim().min(1).max(4000) }).strict(),
  },
  send_media: {
    where: "client",
    description: "Send a generated image or finished video (media_id) as an end-to-end encrypted attachment in a chat, with an optional caption. Same confirm rules as send_message.",
    schema: z.object({ media_id: z.string().uuid(), chat: chatRef.optional(), caption: z.string().trim().max(500).optional() }).strict(),
  },
  wait_for_media: {
    where: "client",
    description: "Wait (showing progress to the person) until a generated video or image is ready or has failed. Returns the final status.",
    schema: z.object({ media_id: z.string().uuid() }).strict(),
  },
  change_setting: {
    where: "client",
    description: "Change a studio setting: avatarAutomatic (Sophia moves on her own) or voiceMuted (her spoken voice).",
    schema: z.object({ key: z.enum(["avatarAutomatic", "voiceMuted"]), value: z.boolean() }).strict(),
  },
  start_call: {
    where: "client",
    description: "Start an audio or video call with a chat. The person confirms on the phone first.",
    schema: z.object({ chat: chatRef, mode: z.enum(["audio", "video"]).optional() }).strict(),
  },
} as const;

export type ToolName = keyof typeof TOOL_SPECS;
export const TOOL_NAMES = Object.keys(TOOL_SPECS) as ToolName[];
export const CLIENT_TOOL_NAMES = TOOL_NAMES.filter((name) => TOOL_SPECS[name].where === "client");
export const SERVER_TOOL_NAMES = TOOL_NAMES.filter((name) => TOOL_SPECS[name].where === "server");

export function isToolName(name: string): name is ToolName {
  return Object.prototype.hasOwnProperty.call(TOOL_SPECS, name);
}

export function isClientTool(name: string) {
  return isToolName(name) && TOOL_SPECS[name].where === "client";
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

/** The OpenAI-compatible `tools` array sent with every turn. */
export function sophiaTools(options: { media?: boolean } = {}): ChatTool[] {
  return TOOL_NAMES
    .filter((name) => options.media !== false || !["generate_image", "generate_video", "check_media", "send_media", "wait_for_media"].includes(name))
    .map((name) => ({
      type: "function" as const,
      function: { name, description: TOOL_SPECS[name].description, parameters: jsonSchema(TOOL_SPECS[name].schema) },
    }));
}

export type ParsedToolArgs =
  | { ok: true; name: ToolName; args: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Parse and validate one tool call's raw JSON arguments.
 * The error text is fed back to the model so it can fix the call.
 */
export function parseToolArguments(name: string, raw: string): ParsedToolArgs {
  if (!isToolName(name)) return { ok: false, error: `Unknown tool "${name}". Available tools: ${TOOL_NAMES.join(", ")}.` };
  let value: unknown;
  try {
    value = raw && raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return { ok: false, error: `The arguments for ${name} were not valid JSON. Send a JSON object.` };
  }
  const parsed = TOOL_SPECS[name].schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
    return { ok: false, error: `Invalid arguments for ${name}: ${issues}. Fix them and call the tool again.` };
  }
  return { ok: true, name, args: parsed.data as Record<string, unknown> };
}
