/**
 * Link previews carried inside an end-to-end encrypted message.
 *
 * Only the sender's app asks the server for a preview (title, description, site name, a small
 * thumbnail). It travels inside the encrypted text, so recipients never contact the server
 * about the URL and the server never learns who received it.
 *
 * Wire format (readable by older apps): the message text comes first, unchanged, followed by a
 * space and the preview as invisible Unicode tag characters:
 *
 *   <text> U+0020 U+E0001 <base64url(JSON) mapped to U+E0020–U+E007E> U+E007F
 *
 * Tag characters are default-ignorable, so apps from build 50 and earlier (which show any text
 * as-is) render only the message and its URL; the space keeps their link detection from
 * running into the hidden part. New apps strip it and draw a card.
 */
export type LinkPreview = {
  url: string;
  title?: string;
  description?: string;
  siteName?: string;
  /** A small JPEG/PNG/WebP thumbnail as a data: URI, embedded so nothing is fetched on view. */
  image?: string;
  youtubeId?: string;
};

const START = 0xe0001;
const END = 0xe007f;
const TAG_BASE = 0xe0000;
export const MAX_PREVIEW_IMAGE_CHARS = 24_000;
const TRAILER = /\u0020?\u{E0001}([\u{E0020}-\u{E007E}]{1,60000})\u{E007F}$/u;

function utf8ToB64Url(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlToUtf8(value: string) {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function clip(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : undefined;
}

export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** The video id of a YouTube watch, short, embed or Shorts link. */
export function youtubeId(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, "");
    let id: string | null = null;
    if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0] ?? null;
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else {
        const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
        id = match?.[1] ?? null;
      }
    }
    return id && YOUTUBE_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Validates a preview from the wire or the server; drops anything unsafe. */
export function cleanLinkPreview(value: unknown): LinkPreview | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const url = safeHttpUrl(raw.url);
  if (!url) return null;
  const preview: LinkPreview = { url };
  const title = clip(raw.title, 200);
  const description = clip(raw.description, 300);
  const siteName = clip(raw.siteName, 80);
  if (title) preview.title = title;
  if (description) preview.description = description;
  if (siteName) preview.siteName = siteName;
  if (typeof raw.image === "string" && raw.image.length <= MAX_PREVIEW_IMAGE_CHARS && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw.image)) preview.image = raw.image;
  const yt = typeof raw.youtubeId === "string" && YOUTUBE_ID.test(raw.youtubeId) ? raw.youtubeId : youtubeId(url);
  if (yt) preview.youtubeId = yt;
  if (!preview.title && !preview.image && !preview.youtubeId) return null;
  return preview;
}

/**
 * Appends the hidden trailer (see the wire format above). It carries a link preview, a
 * "forwarded" flag, or both; with neither the text is returned unchanged.
 */
export function attachTrailer(text: string, extras: { preview?: LinkPreview | null; forwarded?: boolean }): string {
  const clean = extras.preview ? cleanLinkPreview(extras.preview) : null;
  if (!clean && !extras.forwarded) return text;
  const body: Record<string, unknown> = clean ? { ...clean } : {};
  if (extras.forwarded) body.fwd = 1;
  const encoded = utf8ToB64Url(JSON.stringify(body));
  let hidden = String.fromCodePoint(START);
  for (const char of encoded) hidden += String.fromCodePoint(TAG_BASE + char.charCodeAt(0));
  return text + " " + hidden + String.fromCodePoint(END);
}

/** Appends the preview to the message text (see the wire format above). */
export function attachLinkPreview(text: string, preview: LinkPreview): string {
  return cleanLinkPreview(preview) ? attachTrailer(text, { preview }) : text;
}

/** Splits a received text into what people see, the preview and the forwarded flag. */
export function splitLinkPreview(plaintext: string): { text: string; preview: LinkPreview | null; forwarded: boolean } {
  if (!plaintext.includes(String.fromCodePoint(START))) return { text: plaintext, preview: null, forwarded: false };
  const match = TRAILER.exec(plaintext);
  if (!match) return { text: plaintext, preview: null, forwarded: false };
  const text = plaintext.slice(0, match.index);
  try {
    let encoded = "";
    for (const char of match[1]!) encoded += String.fromCharCode(char.codePointAt(0)! - TAG_BASE);
    const body = JSON.parse(b64UrlToUtf8(encoded)) as Record<string, unknown> | null;
    return { text, preview: cleanLinkPreview(body), forwarded: Boolean(body && body.fwd === 1) };
  } catch {
    return { text, preview: null, forwarded: false };
  }
}

const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"']+/i;

/** The first web link in a message, as an absolute http(s) URL. */
export function firstLink(text: string): string | null {
  const match = LINK.exec(text);
  if (!match) return null;
  let raw = match[0].replace(/[.,!?;:'"\u2019\u201D)\]]+$/, "");
  if (/^www\./i.test(raw)) raw = "https://" + raw;
  return safeHttpUrl(raw);
}
