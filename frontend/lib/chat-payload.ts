import { splitLinkPreview, type LinkPreview } from "./link-preview";
import { z } from "zod";
import { chatPreviewPromise, parsePromisePayload } from "./agents/promises";
import { chatPreviewSealed, parseSealedPayload } from "./agents/sealed-bid";
import { extrasAssistantText, extrasPreviewText } from "./chat-extras";

export const imagePayloadPrefix = "PM1IMG:";
export const videoPayloadPrefix = "PM1VID:";
export const voicePayloadPrefix = "PM1AUD:";
export const maxEncryptedVoiceNoteBytes = 6_500_000;
export const filePayloadPrefix = "PM1FIL:";
export const locationPayloadPrefix = "PM1LOC:";
export const albumPayloadPrefix = "PM1ALB:";
export const replyPayloadPrefix = "PM1RPL:";
export const callPayloadPrefix = "PM1CALL:";
export const systemPayloadPrefix = "PM1SYS:";
export const waitingPayloadPrefix = "PM1WAIT:";
export const musicPayloadPrefix = "PM1MUS:";
export const maxAlbumPhotos = 20;
export const maxReplyRefs = 8;
export const maxFileAttachmentBytes = 450_000_000;
export const maxEncryptedFileAttachmentBytes = maxFileAttachmentBytes + 16;
export const allowedFileAttachmentTypes = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
  "application/rtf",
  "application/json",
  "text/markdown",
  "text/plain",
  "text/csv",
  "text/tab-separated-values",
] as const;
export type AllowedFileAttachmentMime = (typeof allowedFileAttachmentTypes)[number];

const plainText = "text/plain" as const;
/**
 * The ONLY file extensions that can be sent, and the MIME type each one must carry. The viewer shows
 * every one of them as inert content (text, or text pulled out of a document); nothing here is ever run.
 * Executables, installers, scripts for a shell, HTML/SVG, archives and secrets files (.env) are not listed on purpose.
 * Both the sender checks and the payload schema read this one table, and mobile imports it from here.
 */
export const fileAttachmentMimeByExtension: Readonly<Record<string, AllowedFileAttachmentMime>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  rtf: "application/rtf",
  json: "application/json",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  ...Object.fromEntries(
    ["txt", "log", "xml", "ini", "cfg", "conf", "yml", "yaml", "toml", "sql", "tex", "srt", "vtt",
      "css", "scss", "js", "ts", "tsx", "jsx", "py", "rb", "go", "rs", "java", "kt", "swift", "dart", "lua", "c", "h", "cpp", "cs"]
      .map((extension) => [extension, plainText]),
  ),
};
/** Extensions that carry plain text (UTF-8, no NUL bytes). */
export const textFileAttachmentExtensions: ReadonlySet<string> = new Set(
  Object.entries(fileAttachmentMimeByExtension)
    .filter(([, mime]) => mime.startsWith("text/") || mime === "application/json")
    .map(([extension]) => extension),
);
/** Value for an <input type="file" accept=...>, derived from the table above. */
export const fileAttachmentAccept = Object.keys(fileAttachmentMimeByExtension).map((extension) => "." + extension).join(",");
export function fileAttachmentExtension(name: string): string {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(name.trim());
  return match ? match[1]!.toLowerCase() : "";
}

const safeAttachmentNamePattern = /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,250}\.[a-zA-Z0-9]{1,10}$/u;
const imagePayloadSchema = z.object({
  id: z.string().uuid(),
  k: z.string().length(44),
  n: z.string().length(16),
  mime: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif"]),
  w: z.number().int().positive().max(12_000).optional(),
  h: z.number().int().positive().max(12_000).optional(),
  bytes: z.number().int().min(17).max(6_500_000),
  caption: z.string().max(4000).optional(),
});

const videoPayloadSchema = z.object({
  id: z.string().uuid(),
  k: z.string().length(44),
  n: z.string().length(16),
  mime: z.enum(["video/webm", "video/mp4"]),
  duration: z.number().positive().max(75),
  bytes: z.number().int().min(17).max(6_500_000),
  caption: z.string().max(4000).optional(),
});

const voicePayloadSchema = z.object({
  id: z.string().uuid(),
  k: z.string().length(44),
  n: z.string().length(16),
  mime: z.enum(["audio/webm", "audio/ogg", "audio/mp4"]),
  duration: z.number().positive(),
  bytes: z.number().int().min(17).max(maxEncryptedVoiceNoteBytes),
  wave: z.array(z.number().min(0).max(1)).max(48).optional(),
  caption: z.string().max(4000).optional(),
});

const filePayloadSchema = z.object({
  id: z.string().uuid(),
  k: z.string().length(44),
  n: z.string().length(16),
  name: z.string().min(1).max(255).regex(safeAttachmentNamePattern),
  mime: z.enum(allowedFileAttachmentTypes),
  bytes: z.number().int().min(17).max(maxEncryptedFileAttachmentBytes),
  containsExternalLinks: z.boolean(),
  caption: z.string().max(4000).optional(),
}).refine(
  ({ name, mime }) => fileAttachmentMimeByExtension[fileAttachmentExtension(name)] === mime,
  "Attachment name and type do not match.",
);

const locationPayloadSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().positive().max(100_000).optional(),
  altitude: z.number().finite().min(-12_000).max(100_000).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  caption: z.string().max(4000).optional(),
  sharedAt: z.string().datetime({ offset: true }).max(64),
});

const albumItemSchema = imagePayloadSchema.omit({ caption: true });

const albumPayloadSchema = z.object({
  items: z.array(albumItemSchema).min(1).max(maxAlbumPhotos),
  caption: z.string().max(4000).optional(),
});

const replyRefSchema = z.object({
  id: z.string().min(1).max(120),
  preview: z.string().min(1).max(280),
  fromMe: z.boolean(),
  sender: z.string().min(1).max(80).optional(),
  photo: albumItemSchema.optional(),
});

const replyPayloadSchema = z.object({
  refs: z.array(replyRefSchema).min(1).max(maxReplyRefs),
  body: z.string().min(1).max(4000),
});

const systemPayloadSchema = z.object({
  event: z.enum(["created", "added", "removed", "left", "renamed", "photo_changed", "photo_removed", "description_changed", "promoted", "demoted"]),
  actor: z.string().min(1).max(80).optional(),
  actorId: z.string().min(1).max(80).optional(),
  target: z.string().min(1).max(80).optional(),
  targetId: z.string().min(1).max(80).optional(),
  title: z.string().min(1).max(80).optional(),
});

const youtubeVideoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const safeHttpUrlSchema = z.string().url().max(600).refine(
  (value) => value.startsWith("https://") || value.startsWith("http://"),
  "Artwork URL must use http or https.",
);

const musicPayloadBaseSchema = z.object({
  title: z.string().trim().min(1).max(160),
  artist: z.string().trim().min(1).max(120),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
  artworkUrl: safeHttpUrlSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});

const musicPayloadSchema = z.discriminatedUnion("kind", [
  musicPayloadBaseSchema.extend({
    kind: z.literal("generated"),
    trackId: z.string().uuid(),
    genre: z.string().trim().max(40).optional(),
    bpm: z.number().int().min(30).max(260).optional(),
    key: z.string().trim().max(24).optional(),
  }),
  musicPayloadBaseSchema.extend({
    kind: z.literal("youtube"),
    videoId: z.string().regex(youtubeVideoIdPattern, "Invalid YouTube video ID"),
    channel: z.string().trim().max(120).optional(),
  }),
]);

const waitingPayloadSchema = z.object({
  id: z.string().min(1).max(80),
});

const callPayloadSchema = z.object({
  callId: z.string().uuid(),
  mode: z.enum(["audio", "video"]),
  outcome: z.enum(["completed", "missed", "declined", "cancelled"]),
  durationSeconds: z.number().min(0).max(24 * 60 * 60),
  at: z.string().datetime({ offset: true }).max(64),
});

export type ImageChatPayload = z.infer<typeof imagePayloadSchema> & {
  type: "image";
};

export type VideoChatPayload = z.infer<typeof videoPayloadSchema> & {
  type: "video";
};

export type VoiceChatPayload = z.infer<typeof voicePayloadSchema> & {
  type: "voice";
};

export type FileChatPayload = z.infer<typeof filePayloadSchema> & {
  type: "file";
};

export type LocationChatPayload = z.infer<typeof locationPayloadSchema> & {
  type: "location";
};

export type AlbumChatPayload = z.infer<typeof albumPayloadSchema> & {
  type: "album";
};

export type ReplyChatPayload = z.infer<typeof replyPayloadSchema> & {
  type: "reply";
};

export type CallChatPayload = z.infer<typeof callPayloadSchema> & {
  type: "call";
};

export type SystemChatPayload = z.infer<typeof systemPayloadSchema> & {
  type: "system";
};

export type WaitingChatPayload = z.infer<typeof waitingPayloadSchema> & {
  type: "waiting";
};

export type MusicChatPayload = z.infer<typeof musicPayloadSchema> & {
  type: "music";
};

export type ChatPayload =
  | { type: "text"; text: string; preview?: LinkPreview }
  | ImageChatPayload
  | VideoChatPayload
  | VoiceChatPayload
  | FileChatPayload
  | LocationChatPayload
  | AlbumChatPayload
  | ReplyChatPayload
  | CallChatPayload
  | SystemChatPayload
  | WaitingChatPayload
  | MusicChatPayload;

export function callLogLabel(payload: Omit<CallChatPayload, "type" | "callId" | "at">) {
  const kind = payload.mode === "video" ? "video call" : "voice call";
  if (payload.outcome === "missed") return `Missed ${kind}`;
  if (payload.outcome === "declined") return `Declined ${kind}`;
  if (payload.outcome === "cancelled") return `Cancelled ${kind}`;
  const total = Math.max(0, Math.round(payload.durationSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const title = payload.mode === "video" ? "Video call" : "Voice call";
  return `${title} · ${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function encodeImagePayload(
  payload: Omit<ImageChatPayload, "type">,
) {
  return `${imagePayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeVideoPayload(
  payload: Omit<VideoChatPayload, "type">,
) {
  return `${videoPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeVoicePayload(
  payload: Omit<VoiceChatPayload, "type">,
) {
  return `${voicePayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeFilePayload(
  payload: Omit<FileChatPayload, "type">,
) {
  return `${filePayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeLocationPayload(
  payload: Omit<LocationChatPayload, "type">,
) {
  return `${locationPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeAlbumPayload(
  payload: Omit<AlbumChatPayload, "type">,
) {
  return `${albumPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeReplyPayload(
  payload: Omit<ReplyChatPayload, "type">,
) {
  return `${replyPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeCallPayload(
  payload: Omit<CallChatPayload, "type">,
) {
  return `${callPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeSystemPayload(
  payload: Omit<SystemChatPayload, "type">,
) {
  return `${systemPayloadPrefix}${JSON.stringify(payload)}`;
}

export type MusicChatPayloadInput = z.infer<typeof musicPayloadSchema>;

export function encodeMusicPayload(
  payload: MusicChatPayloadInput,
) {
  const validated = musicPayloadSchema.parse(payload);
  return `${musicPayloadPrefix}${JSON.stringify(validated)}`;
}

export function encodeWaitingPayload(
  payload: Omit<WaitingChatPayload, "type">,
) {
  return `${waitingPayloadPrefix}${JSON.stringify(payload)}`;
}

export function isSystemPlaintext(plaintext: string) {
  return plaintext.startsWith(systemPayloadPrefix);
}

export function isWaitingPlaintext(plaintext: string) {
  return plaintext.startsWith(waitingPayloadPrefix);
}

export function systemMessageText(payload: Omit<SystemChatPayload, "type">) {
  const actor = payload.actor?.trim() || "Someone";
  const target = payload.target?.trim() || "a member";
  if (payload.event === "created") return `${actor} created this group`;
  if (payload.event === "added") return `${actor} added ${target}`;
  if (payload.event === "removed") return `${actor} removed ${target}`;
  if (payload.event === "left") return `${actor} left`;
  if (payload.event === "photo_changed") return actor + " changed the group photo";
  if (payload.event === "photo_removed") return actor + " removed the group photo";
  if (payload.event === "description_changed") return actor + " changed the group description";
  if (payload.event === "promoted") return actor + " made " + target + " an admin";
  if (payload.event === "demoted") return actor + " removed " + target + " as admin";
  const title = payload.title?.trim();
  return title ? `${actor} named the group “${title}”` : `${actor} changed the group name`;
}

export function parseChatPayload(plaintext: string): ChatPayload {
  // A text message may carry an invisible link preview after its text (see link-preview.ts).
  if (plaintext.includes("\u{E0001}")) {
    const split = splitLinkPreview(plaintext);
    if (split.text !== plaintext) return split.preview ? { type: "text", text: split.text, preview: split.preview } : { type: "text", text: split.text };
  }
  if (
    !plaintext.startsWith(imagePayloadPrefix) &&
    !plaintext.startsWith(videoPayloadPrefix) &&
    !plaintext.startsWith(voicePayloadPrefix) &&
    !plaintext.startsWith(filePayloadPrefix) &&
    !plaintext.startsWith(locationPayloadPrefix) &&
    !plaintext.startsWith(albumPayloadPrefix) &&
    !plaintext.startsWith(replyPayloadPrefix) &&
    !plaintext.startsWith(callPayloadPrefix) &&
    !plaintext.startsWith(systemPayloadPrefix) &&
    !plaintext.startsWith(waitingPayloadPrefix) &&
    !plaintext.startsWith(musicPayloadPrefix)
  ) {
    return { type: "text", text: plaintext };
  }

  try {
    if (plaintext.startsWith(imagePayloadPrefix)) {
      const parsed = imagePayloadSchema.parse(
        JSON.parse(plaintext.slice(imagePayloadPrefix.length)),
      );
      return { type: "image", ...parsed };
    }

    if (plaintext.startsWith(videoPayloadPrefix)) {
      const parsed = videoPayloadSchema.parse(
        JSON.parse(plaintext.slice(videoPayloadPrefix.length)),
      );
      return { type: "video", ...parsed };
    }

    if (plaintext.startsWith(voicePayloadPrefix)) {
      const parsed = voicePayloadSchema.parse(
        JSON.parse(plaintext.slice(voicePayloadPrefix.length)),
      );
      return { type: "voice", ...parsed };
    }

    if (plaintext.startsWith(locationPayloadPrefix)) {
      const parsed = locationPayloadSchema.parse(
        JSON.parse(plaintext.slice(locationPayloadPrefix.length)),
      );
      return { type: "location", ...parsed };
    }

    if (plaintext.startsWith(albumPayloadPrefix)) {
      const parsed = albumPayloadSchema.parse(
        JSON.parse(plaintext.slice(albumPayloadPrefix.length)),
      );
      return { type: "album", ...parsed };
    }

    if (plaintext.startsWith(replyPayloadPrefix)) {
      const parsed = replyPayloadSchema.parse(
        JSON.parse(plaintext.slice(replyPayloadPrefix.length)),
      );
      return { type: "reply", ...parsed };
    }

    if (plaintext.startsWith(callPayloadPrefix)) {
      const parsed = callPayloadSchema.parse(
        JSON.parse(plaintext.slice(callPayloadPrefix.length)),
      );
      return { type: "call", ...parsed };
    }

    if (plaintext.startsWith(systemPayloadPrefix)) {
      const parsed = systemPayloadSchema.parse(
        JSON.parse(plaintext.slice(systemPayloadPrefix.length)),
      );
      return { type: "system", ...parsed };
    }

    if (plaintext.startsWith(waitingPayloadPrefix)) {
      const parsed = waitingPayloadSchema.parse(
        JSON.parse(plaintext.slice(waitingPayloadPrefix.length)),
      );
      return { type: "waiting", ...parsed };
    }

    if (plaintext.startsWith(musicPayloadPrefix)) {
      const parsed = musicPayloadSchema.parse(
        JSON.parse(plaintext.slice(musicPayloadPrefix.length)),
      );
      return { type: "music", ...parsed };
    }

    const parsed = filePayloadSchema.parse(
      JSON.parse(plaintext.slice(filePayloadPrefix.length)),
    );
    return { type: "file", ...parsed };
  } catch {
    return { type: "text", text: "" };
  }
}

function livingPreview(plaintext: string): string | null {
  if (plaintext.startsWith("PM1PL:")) {
    try {
      const value = JSON.parse(plaintext.slice(6)) as { name?: unknown; trackCount?: unknown };
      const name = typeof value.name === "string" && value.name.trim() ? value.name.trim().slice(0, 80) : "Shared playlist";
      const count = typeof value.trackCount === "number" && value.trackCount >= 0 ? ` (${value.trackCount})` : "";
      return `🎶 ${name}${count}`;
    } catch {
      return "🎶 Shared playlist";
    }
  }
  if (plaintext.startsWith("PM1TOG:")) {
    try {
      const value = JSON.parse(plaintext.slice(7)) as { kind?: unknown; title?: unknown; hostName?: unknown };
      const prefix = value.kind === "youtube" ? "🎬" : "🎧";
      const title = typeof value.title === "string" && value.title.trim() ? value.title.trim().slice(0, 120) : "Watch & listen together";
      const who = typeof value.hostName === "string" && value.hostName.trim() ? value.hostName.trim().slice(0, 40) + ": " : "";
      return prefix + " " + who + title;
    } catch {
      return "🎧 Watch & listen together";
    }
  }
  if (plaintext.startsWith("PM1APP:") || plaintext.startsWith("PM1APPF:")) {
    try {
      const value = JSON.parse(plaintext.slice(plaintext.indexOf(":") + 1)) as { name?: unknown; emoji?: unknown };
      const name = typeof value.name === "string" ? value.name.trim().slice(0, 40) : "";
      return (typeof value.emoji === "string" ? value.emoji.slice(0, 8) + " " : "") + (name ? "Mini-app: " + name : "Mini-app");
    } catch {
      return "Mini-app";
    }
  }
  if (plaintext.startsWith("PM1STU:")) {
    try {
      const value = JSON.parse(plaintext.slice(7)) as { name?: unknown; emoji?: unknown };
      const name = typeof value.name === "string" ? value.name.trim().slice(0, 40) : "";
      return (typeof value.emoji === "string" ? value.emoji.slice(0, 8) + " " : "") + (name ? "Studio app: " + name : "Studio app");
    } catch {
      return "Studio app";
    }
  }
  if (plaintext.startsWith("PM1ROOM:")) {
    try {
      const value = JSON.parse(plaintext.slice(8)) as { kind?: unknown; agentName?: unknown; open?: { goal?: unknown }; findings?: unknown[] };
      const who = typeof value.agentName === "string" ? value.agentName.slice(0, 40) : "An agent";
      if (value.kind === "open" && typeof value.open?.goal === "string") return "🔎 Deal room: " + value.open.goal.slice(0, 100);
      if (value.kind === "findings" && Array.isArray(value.findings)) return "🔎 Deal room: " + who + " added " + value.findings.length + " finding" + (value.findings.length === 1 ? "" : "s");
      return "🔎 Deal room update from " + who;
    } catch {
      return "🔎 Deal room";
    }
  }
  if (plaintext.startsWith("PM1GRP:")) {
    try {
      const value = JSON.parse(plaintext.slice(7)) as { kind?: unknown; fromName?: unknown; spec?: { title?: unknown }; vote?: { approve?: unknown } };
      const who = typeof value.fromName === "string" ? value.fromName.slice(0, 40) : "Someone";
      if (value.kind === "open" && typeof value.spec?.title === "string") return "🗓️ Group plan: " + value.spec.title.slice(0, 100);
      if (value.kind === "proposal") return "🗓️ The agents proposed a plan";
      if (value.kind === "vote") return "🗓️ " + who + (value.vote?.approve ? " approved the plan" : " declined the plan");
      if (value.kind === "ballot") return "🗓️ " + who + "'s agent scored the options";
      return "🗓️ Group plan update";
    } catch {
      return "🗓️ Group plan";
    }
  }
  if (plaintext.startsWith("PM1SBD:")) {
    const sealed = parseSealedPayload(plaintext);
    return sealed ? chatPreviewSealed(sealed) : "🔒 Sealed bids";
  }
  if (plaintext.startsWith("PM1PRM:")) {
    const promise = parsePromisePayload(plaintext);
    return promise ? chatPreviewPromise(promise) : "🧾 Promise receipt";
  }
  if (plaintext.startsWith("PM1NEG:")) {
    try {
      const value = JSON.parse(plaintext.slice(7)) as { summary?: unknown };
      return "🤝 " + (typeof value.summary === "string" && value.summary.trim() ? value.summary.trim().slice(0, 120) : "Agent negotiation");
    } catch {
      return "🤝 Agent negotiation";
    }
  }
  return null;
}

export function messagePreviewText(plaintext: string) {
  const extra = extrasPreviewText(plaintext);
  if (extra !== null) return extra;
  const living = livingPreview(plaintext);
  if (living) return living;
  const payload = parseChatPayload(plaintext);
  switch (payload.type) {
    case "text":
      return payload.text.trim().slice(0, 280) || "Message";
    case "reply":
      return payload.body.trim().slice(0, 280) || "Reply";
    case "image":
      return payload.caption?.trim() || "Photo";
    case "album":
      return (
        payload.caption?.trim() ||
        `${payload.items.length} photo${payload.items.length === 1 ? "" : "s"}`
      );
    case "video":
      return payload.caption?.trim() || "Video";
    case "voice":
      return payload.caption?.trim() || "Voice note";
    case "location":
      return payload.name?.trim() || "Shared location";
    case "file":
      return payload.caption?.trim() || payload.name || "File attachment";
    case "call":
      return callLogLabel(payload);
    case "system":
      return systemMessageText(payload);
    case "waiting":
      return "Waiting for this message";
    case "music":
      return `🎵 ${payload.title} — ${payload.artist}`.slice(0, 280);
  }
}

export function assistantVisibleText(plaintext: string) {
  const extra = extrasAssistantText(plaintext);
  if (extra !== null) return extra;
  const living = livingPreview(plaintext);
  if (living) return living;
  const payload = parseChatPayload(plaintext);
  if (payload.type === "reply") {
    return payload.body;
  }
  if (payload.type === "call") {
    return callLogLabel(payload);
  }
  if (payload.type === "system") {
    return systemMessageText(payload);
  }
  if (payload.type === "music") return `🎵 ${payload.title} — ${payload.artist}`;
  if (payload.type === "waiting") {
    return "";
  }
  if (
    payload.type === "image" ||
    payload.type === "album" ||
    payload.type === "video" ||
    payload.type === "voice" ||
    payload.type === "file" ||
    payload.type === "location"
  ) {
    const caption =
      payload.type === "album" ||
      payload.type === "image" ||
      payload.type === "video" ||
      payload.type === "voice" ||
      payload.type === "file" ||
      payload.type === "location"
        ? payload.caption?.trim()
        : undefined;
    if (caption) return caption;
    if (payload.type === "image") return "Photo";
    if (payload.type === "album") {
      return `${payload.items.length} photos`;
    }
    if (payload.type === "video") return "Video";
    if (payload.type === "voice") return "Voice note";
    if (payload.type === "location") {
      return payload.name?.trim() || "Shared location";
    }
    return "File attachment";
  }
  if (
    plaintext.startsWith(imagePayloadPrefix) ||
    plaintext.startsWith(videoPayloadPrefix) ||
    plaintext.startsWith(voicePayloadPrefix) ||
    plaintext.startsWith(filePayloadPrefix) ||
    plaintext.startsWith(locationPayloadPrefix) ||
    plaintext.startsWith(albumPayloadPrefix) ||
    plaintext.startsWith(replyPayloadPrefix) ||
    plaintext.startsWith(callPayloadPrefix) ||
    plaintext.startsWith(systemPayloadPrefix) ||
    plaintext.startsWith(waitingPayloadPrefix)
  ) {
    return "";
  }
  return plaintext;
}

export function localMessageForAssistant<T extends { plaintext: string }>(
  message: T,
): T {
  return {
    ...message,
    plaintext: assistantVisibleText(message.plaintext),
  };
}
