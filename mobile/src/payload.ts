/**
 * Chat payload wire formats.
 *
 * These prefixes and field names must stay byte-identical with
 * `frontend/lib/chat-payload.ts` so mobile and web clients can read each
 * other's messages. Parsing is hand-written (no zod) to keep the native bundle
 * small; unknown or malformed payloads fall back to plain text.
 */

export const imagePayloadPrefix = "PM1IMG:";
export const videoPayloadPrefix = "PM1VID:";
export const voicePayloadPrefix = "PM1AUD:";
export const filePayloadPrefix = "PM1FIL:";
export const albumPayloadPrefix = "PM1ALB:";
export const replyPayloadPrefix = "PM1RPL:";

export const maxReplyRefs = 8;
export const maxAlbumPhotos = 10;
export const maxPayloadCaptionLength = 4000;
export const maxReplyPreviewLength = 280;

export const imageMimes = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const videoMimes = ["video/webm", "video/mp4"] as const;
export const voiceMimes = ["audio/webm", "audio/ogg", "audio/mp4"] as const;
export const fileMimes = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",
] as const;

export type ImageMime = (typeof imageMimes)[number];
export type VideoMime = (typeof videoMimes)[number];
export type VoiceMime = (typeof voiceMimes)[number];
export type FileMime = (typeof fileMimes)[number];

export type MediaRef = {
  id: string;
  k: string;
  n: string;
  bytes: number;
};

export type ImagePayload = MediaRef & {
  mime: ImageMime;
  w?: number;
  h?: number;
  caption?: string;
};

export type VideoPayload = MediaRef & {
  mime: VideoMime;
  duration: number;
  caption?: string;
};

export type VoicePayload = MediaRef & {
  mime: VoiceMime;
  duration: number;
  caption?: string;
};

export type FilePayload = MediaRef & {
  mime: FileMime;
  name: string;
  containsExternalLinks: boolean;
  caption?: string;
};

export type AlbumPayload = {
  items: ImagePayload[];
  caption?: string;
};

export type ReplyRef = {
  id: string;
  preview: string;
  fromMe: boolean;
};

export type ReplyPayload = {
  refs: ReplyRef[];
  body: string;
};

export type ChatPayload =
  | { type: "text"; text: string }
  | ({ type: "image" } & ImagePayload)
  | ({ type: "video" } & VideoPayload)
  | ({ type: "voice" } & VoicePayload)
  | ({ type: "file" } & FilePayload)
  | ({ type: "album" } & AlbumPayload)
  | ({ type: "reply" } & ReplyPayload);

export const maxVideoDurationSeconds = 75;
export const maxVoiceDurationSeconds = 300;
/** Server cap for photo/video/voice ciphertext (6.5 MB) minus the GCM tag. */
export const maxEncryptedMediaBytes = 6_500_000;
export const maxMediaBytes = maxEncryptedMediaBytes - 16;
/** Documents travel through the same media store; keep a sane native ceiling. */
export const maxDocumentBytes = 100_000_000;

export const documentMimeByExtension: Record<string, FileMime> = {
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readNumber(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readCaption(source: Record<string, unknown>): string | undefined {
  const value = readString(source, "caption");
  return value ? value.slice(0, maxPayloadCaptionLength) : undefined;
}

function readMediaRef(source: Record<string, unknown>): MediaRef | null {
  const id = readString(source, "id");
  const k = readString(source, "k");
  const n = readString(source, "n");
  const bytes = readNumber(source, "bytes");
  if (!id || !k || !n || bytes === undefined || bytes <= 0) return null;
  return { id, k, n, bytes };
}

function readMime<T extends string>(
  source: Record<string, unknown>,
  allowed: readonly T[],
): T | null {
  const value = readString(source, "mime");
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function decodeJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function parseImagePayload(plaintext: string): ImagePayload | null {
  if (!plaintext.startsWith(imagePayloadPrefix)) return null;
  const json = decodeJson(plaintext.slice(imagePayloadPrefix.length));
  if (!json) return null;
  const ref = readMediaRef(json);
  const mime = readMime(json, imageMimes);
  if (!ref || !mime) return null;
  return {
    ...ref,
    mime,
    w: readNumber(json, "w"),
    h: readNumber(json, "h"),
    caption: readCaption(json),
  };
}

export function parseVideoPayload(plaintext: string): VideoPayload | null {
  if (!plaintext.startsWith(videoPayloadPrefix)) return null;
  const json = decodeJson(plaintext.slice(videoPayloadPrefix.length));
  if (!json) return null;
  const ref = readMediaRef(json);
  const mime = readMime(json, videoMimes);
  const duration = readNumber(json, "duration");
  if (!ref || !mime || duration === undefined || duration <= 0) return null;
  return { ...ref, mime, duration, caption: readCaption(json) };
}

export function parseVoicePayload(plaintext: string): VoicePayload | null {
  if (!plaintext.startsWith(voicePayloadPrefix)) return null;
  const json = decodeJson(plaintext.slice(voicePayloadPrefix.length));
  if (!json) return null;
  const ref = readMediaRef(json);
  const mime = readMime(json, voiceMimes);
  const duration = readNumber(json, "duration");
  if (!ref || !mime || duration === undefined || duration <= 0) return null;
  return { ...ref, mime, duration, caption: readCaption(json) };
}

export function parseFilePayload(plaintext: string): FilePayload | null {
  if (!plaintext.startsWith(filePayloadPrefix)) return null;
  const json = decodeJson(plaintext.slice(filePayloadPrefix.length));
  if (!json) return null;
  const ref = readMediaRef(json);
  const mime = readMime(json, fileMimes);
  const name = readString(json, "name");
  if (!ref || !mime || !name) return null;
  return {
    ...ref,
    mime,
    name: name.slice(0, 255),
    containsExternalLinks: json.containsExternalLinks === true,
    caption: readCaption(json),
  };
}

export function parseAlbumPayload(plaintext: string): AlbumPayload | null {
  if (!plaintext.startsWith(albumPayloadPrefix)) return null;
  const json = decodeJson(plaintext.slice(albumPayloadPrefix.length));
  if (!json || !Array.isArray(json.items)) return null;
  const items: ImagePayload[] = [];
  for (const entry of json.items) {
    if (!isRecord(entry)) continue;
    const ref = readMediaRef(entry);
    const mime = readMime(entry, imageMimes);
    if (!ref || !mime) continue;
    items.push({
      ...ref,
      mime,
      w: readNumber(entry, "w"),
      h: readNumber(entry, "h"),
    });
    if (items.length >= maxAlbumPhotos) break;
  }
  if (!items.length) return null;
  return { items, caption: readCaption(json) };
}

export function parseReplyPayload(plaintext: string): ReplyPayload | null {
  if (!plaintext.startsWith(replyPayloadPrefix)) return null;
  const json = decodeJson(plaintext.slice(replyPayloadPrefix.length));
  if (!json || !Array.isArray(json.refs)) return null;
  const body = readString(json, "body");
  if (!body) return null;
  const refs: ReplyRef[] = [];
  for (const entry of json.refs) {
    if (!isRecord(entry)) continue;
    const id = readString(entry, "id");
    const preview = readString(entry, "preview");
    if (!id || !preview) continue;
    refs.push({
      id,
      preview: preview.slice(0, maxReplyPreviewLength),
      fromMe: entry.fromMe === true,
    });
    if (refs.length >= maxReplyRefs) break;
  }
  if (!refs.length) return null;
  return { refs, body: body.slice(0, maxPayloadCaptionLength) };
}

export function parseChatPayload(plaintext: string): ChatPayload {
  const image = parseImagePayload(plaintext);
  if (image) return { type: "image", ...image };
  const video = parseVideoPayload(plaintext);
  if (video) return { type: "video", ...video };
  const voice = parseVoicePayload(plaintext);
  if (voice) return { type: "voice", ...voice };
  const file = parseFilePayload(plaintext);
  if (file) return { type: "file", ...file };
  const album = parseAlbumPayload(plaintext);
  if (album) return { type: "album", ...album };
  const reply = parseReplyPayload(plaintext);
  if (reply) return { type: "reply", ...reply };
  return { type: "text", text: plaintext };
}

export function encodeImagePayload(payload: ImagePayload): string {
  return `${imagePayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeVideoPayload(payload: VideoPayload): string {
  return `${videoPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeVoicePayload(payload: VoicePayload): string {
  return `${voicePayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeFilePayload(payload: FilePayload): string {
  return `${filePayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeAlbumPayload(payload: AlbumPayload): string {
  return `${albumPayloadPrefix}${JSON.stringify(payload)}`;
}

export function encodeReplyPayload(payload: ReplyPayload): string {
  return `${replyPayloadPrefix}${JSON.stringify(payload)}`;
}

/** One-line summary used in conversation lists and reply quotes. */
export function payloadPreview(plaintext: string): string {
  const payload = parseChatPayload(plaintext);
  switch (payload.type) {
    case "text":
      return payload.text.trim().slice(0, maxReplyPreviewLength) || "Message";
    case "reply":
      return payload.body.trim().slice(0, maxReplyPreviewLength) || "Reply";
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
    case "file":
      return payload.caption?.trim() || payload.name || "Document";
  }
}

export function formatBytes(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0 B";
  if (count < 1024) return `${count} B`;
  if (count < 1024 * 1024) return `${(count / 1024).toFixed(0)} KB`;
  return `${(count / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}
