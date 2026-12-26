import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { isBlockedEmoji, isSingleEmoji, maxEmojiLength } from "./emoji-grapheme.js";

/**
 * Glows: a daily status that lasts 24 hours. Pure rules shared by the routes and tests:
 * limits, the audience check, design validation and the multipart upload plan.
 */

export const GLOW_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** Abandoned uploads are aborted after this long. */
export const GLOW_UPLOAD_GRACE_MS = 6 * 60 * 60 * 1000;
/** Glow videos are short clips: up to 60 seconds. */
export const MAX_GLOW_VIDEO_SECONDS = 60;
/**
 * 60 seconds of 720p H.264 is about 19 MB after the phone compresses it; 60 MB leaves room for
 * clips that could not be compressed. Anything bigger is refused after the upload completes too.
 */
export const MAX_GLOW_VIDEO_BYTES = 60_000_000;
/** Recorders round a 60 s clip up a little (60.4 s and so on), so one second of slack is allowed. */
export const GLOW_VIDEO_SLACK_SECONDS = 1;
export const MAX_GLOW_PHOTO_BYTES = 15_000_000;
/** Inline (database) storage is only for photos and sketches when no bucket is configured. */
export const MAX_GLOW_INLINE_BYTES = 8_000_000;
/** S3 parts must be at least 5 MiB except the last; 16 MiB means a 60 second video is at most 4 parts. */
export const GLOW_PART_BYTES = 16 * 1024 * 1024;
export const MAX_GLOW_PARTS = 200;
export const MAX_LIVE_GLOWS_PER_USER = 30;
export const MAX_CLOSE_FRIENDS = 300;
export const MAX_CUSTOM_AUDIENCE = 500;
export const GLOW_REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏", "✨", "🙌"] as const;

export const GLOW_FONTS = ["neon", "typewriter", "poster", "handwritten", "outline", "retro", "classic", "mono"] as const;
export const GLOW_CAPTION_ANIMATIONS = ["none", "fade", "slide", "typewriter", "wave", "pulse", "marquee"] as const;
export const GLOW_BACKGROUNDS = [
  "vice-city", "aurora", "sunset", "ocean", "midnight", "pastel", "lava", "forest", "galaxy", "candy", "mono-noir", "citrus",
] as const;
export const GLOW_KINDS = ["text", "photo", "video", "sketch"] as const;
export const GLOW_AUDIENCES = ["contacts", "close", "custom"] as const;

export type GlowKind = (typeof GLOW_KINDS)[number];
export type GlowAudience = (typeof GLOW_AUDIENCES)[number];

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const uuid = z.string().uuid();

export const glowStickerSchema = z.object({
  emoji: z.string().min(1).max(16),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  scale: z.number().min(0.3).max(4).default(1),
  rotate: z.number().min(-360).max(360).default(0),
});

/** A free placement: centre as canvas fractions, pinch scale and rotation in degrees. */
export const glowTransformSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  scale: z.number().min(0.2).max(5),
  rotate: z.number().min(-360).max(360),
}).strip();

export const MAX_GLOW_STROKES = 40;
export const MAX_GLOW_STROKE_NUMBERS = 600;
export const MAX_GLOW_TOTAL_STROKE_NUMBERS = 8000;
export const MAX_GLOW_MENTIONS = 10;
export const MAX_GLOW_TEXT_LAYERS = 10;
export const GLOW_TEXT_BOX_STYLES = ["none", "pill", "highlight", "outline"] as const;
export type GlowTextBoxStyle = (typeof GLOW_TEXT_BOX_STYLES)[number];

/** One independent Canva-style text layer: text, font, colour, alignment, box style, animation, and free transform. */
export const glowTextItemSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().max(400),
  font: z.enum(GLOW_FONTS).default("neon"),
  color: hexColor.default("#FFFFFF"),
  align: z.enum(["start", "center", "end"]).default("center"),
  animation: z.enum(GLOW_CAPTION_ANIMATIONS).default("none"),
  style: z.enum(GLOW_TEXT_BOX_STYLES).default("none"),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  scale: z.number().min(0.2).max(5).default(1),
  rotate: z.number().min(-360).max(360).default(0),
}).strip();

/** Drawing over a Glow: flattened x,y pairs on a 0..1000 grid, width in thousandths of the canvas width. */
export const glowStrokeSchema = z.object({
  color: hexColor,
  width: z.number().int().min(1).max(80),
  points: z.array(z.number().int().min(0).max(1000)).min(2).max(MAX_GLOW_STROKE_NUMBERS),
}).strip();

export const glowMentionSchema = z.object({ userId: uuid, username: z.string().min(1).max(40) }).strip();

const glowMusicUrl = z.string().url().max(600).refine((value) => value.startsWith("https://") || value.startsWith("http://"), "Artwork URL must use http or https.");

export const GLOW_MUSIC_CLIP_MIN_MS = 15_000;
export const GLOW_MUSIC_CLIP_MAX_MS = 30_000;

/**
 * A song attached to a Glow. Only references travel here: a shared generated track id, or a
 * YouTube video id that plays through the official embed. clipStartMs/clipDurationMs pick the
 * 15-30 s window that plays while the Glow is viewed. "sticker" places it on a photo Glow.
 */
export const glowMusicSchema = z.object({
  source: z.enum(["generated", "youtube"]),
  trackId: uuid.optional(),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
  title: z.string().trim().min(1).max(160),
  artist: z.string().trim().min(1).max(120),
  artworkUrl: glowMusicUrl.optional(),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
  clipStartMs: z.number().int().min(0).max(86_400_000).default(0),
  clipDurationMs: z.number().int().min(GLOW_MUSIC_CLIP_MIN_MS).max(GLOW_MUSIC_CLIP_MAX_MS).default(GLOW_MUSIC_CLIP_MIN_MS),
  placement: z.enum(["full", "sticker"]).default("full"),
  x: z.number().min(0.05).max(0.95).optional(),
  y: z.number().min(0.08).max(0.92).optional(),
}).strip().superRefine((value, ctx) => {
  if (value.source === "generated" && !value.trackId) ctx.addIssue({ code: "custom", message: "This song is missing its track" });
  if (value.source === "youtube" && !value.videoId) ctx.addIssue({ code: "custom", message: "This song is missing its YouTube video" });
  if (value.durationMs && value.durationMs >= GLOW_MUSIC_CLIP_MIN_MS && value.clipStartMs + GLOW_MUSIC_CLIP_MIN_MS > value.durationMs + 1000) {
    ctx.addIssue({ code: "custom", message: "The clip starts too late in the song" });
  }
});

export type GlowMusic = z.infer<typeof glowMusicSchema>;

/** Signed music links for a Glow: bound to the Glow, the viewer and an expiry no later than the Glow's. */
export function signGlowMusic(glowId: string, viewerId: string, expiresAtSec: number, secret: string) {
  return createHmac("sha256", secret).update("glow-music:" + glowId + ":" + viewerId + ":" + expiresAtSec).digest("base64url").slice(0, 40);
}

export function verifyGlowMusic(glowId: string, viewerId: string, expiresAtSec: number, signature: string, secret: string, nowMs = Date.now()) {
  if (!Number.isFinite(expiresAtSec) || expiresAtSec * 1000 <= nowMs) return false;
  const expected = Buffer.from(signGlowMusic(glowId, viewerId, expiresAtSec, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const glowDesignSchema = z.object({
  text: z.string().max(700).default(""),
  font: z.enum(GLOW_FONTS).default("neon"),
  textColor: hexColor.default("#FFFFFF"),
  align: z.enum(["start", "center", "end"]).default("center"),
  caption: z.string().max(280).default(""),
  captionAnimation: z.enum(GLOW_CAPTION_ANIMATIONS).default("fade"),
  captionPosition: z.enum(["top", "center", "bottom"]).default("bottom"),
  captionColor: hexColor.default("#FFFFFF"),
  background: z.enum(GLOW_BACKGROUNDS).default("vice-city"),
  /** Dominant colours of the photo or video frame, extracted on the phone. */
  palette: z.array(hexColor).max(6).default([]),
  stickers: z.array(glowStickerSchema).max(12).default([]),
  mentionUserId: uuid.nullable().default(null),
  link: z.string().max(500).nullable().default(null),
  textTransform: glowTransformSchema.nullable().default(null),
  captionTransform: glowTransformSchema.nullable().default(null),
  textAnimation: z.enum(GLOW_CAPTION_ANIMATIONS).default("none"),
  strokes: z.array(glowStrokeSchema).max(MAX_GLOW_STROKES).default([]),
  mentions: z.array(glowMentionSchema).max(MAX_GLOW_MENTIONS).default([]),
  textLayers: z.array(glowTextItemSchema).max(MAX_GLOW_TEXT_LAYERS).default([]),
  /** Song attached to this Glow (music Glow or music sticker on a photo). */
  music: glowMusicSchema.nullable().default(null),
  // Unknown fields from newer or older app builds are dropped instead of failing the whole Glow.
}).strip().superRefine((value, ctx) => {
  const total = value.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
  if (total > MAX_GLOW_TOTAL_STROKE_NUMBERS) ctx.addIssue({ code: "custom", message: "This drawing is too detailed" });
});

export type GlowDesign = z.infer<typeof glowDesignSchema>;

export const glowMediaSchema = z.object({
  mime: z.string().regex(/^(image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime|webm|3gpp))$/),
  byteSize: z.number().int().positive(),
  durationSec: z.number().min(0).max(MAX_GLOW_VIDEO_SECONDS + GLOW_VIDEO_SLACK_SECONDS).optional(),
  width: z.number().int().positive().max(10000).optional(),
  height: z.number().int().positive().max(10000).optional(),
});

export const createGlowSchema = z.object({
  kind: z.enum(GLOW_KINDS),
  audience: z.enum(GLOW_AUDIENCES).default("contacts"),
  customUserIds: z.array(uuid).max(MAX_CUSTOM_AUDIENCE).default([]),
  design: glowDesignSchema,
  media: glowMediaSchema.optional(),
}).superRefine((value, ctx) => {
  const issue = glowCreateProblem(value);
  if (issue) ctx.addIssue({ code: "custom", message: issue });
});

export type CreateGlowInput = z.infer<typeof createGlowSchema>;

/** Returns a reason the Glow can't be created, or null. */
export function glowCreateProblem(value: {
  kind: GlowKind;
  audience: GlowAudience;
  customUserIds: string[];
  design: { text: string; caption: string; link: string | null; textLayers?: { text: string }[]; music?: { placement: string } | null };
  media?: { mime: string; byteSize: number; durationSec?: number };
}): string | null {
  if (value.design.music?.placement === "sticker" && value.kind !== "photo" && value.kind !== "sketch") return "A music sticker goes on a photo Glow";
  if (value.kind === "text") {
    if (value.media) return "Text Glows have no media";

    const hasLayerText = value.design.textLayers?.some((layer) => layer.text.trim().length > 0) ?? false;
    const musicGlow = value.design.music?.placement === "full";
    if (!musicGlow && !value.design.text.trim() && !value.design.caption.trim() && !hasLayerText) return "Write something for a text Glow";
  } else {
    if (!value.media) return "This Glow needs its photo or video";
    const isVideo = value.media.mime.startsWith("video/");
    if (value.kind === "video" && !isVideo) return "Choose a video";
    if (value.kind !== "video" && isVideo) return "Choose a photo";
    if (isVideo) {
      if (value.media.durationSec === undefined) return "Video length is missing";
      if (value.media.durationSec > MAX_GLOW_VIDEO_SECONDS + GLOW_VIDEO_SLACK_SECONDS) return "Videos can be up to 60 seconds";
      if (value.media.byteSize > MAX_GLOW_VIDEO_BYTES) return "This video is too large";
    } else if (value.media.byteSize > MAX_GLOW_PHOTO_BYTES) {
      return "This photo is too large";
    }
  }
  if (value.audience === "custom" && value.customUserIds.length === 0) return "Pick at least one person";
  if (value.design.link && !isSafeGlowLink(value.design.link)) return "Links must start with https://";
  return null;
}

export function isSafeGlowLink(link: string) {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function glowPartCount(byteSize: number, partBytes = GLOW_PART_BYTES) {
  return Math.max(1, Math.ceil(byteSize / partBytes));
}

export type GlowAccessFacts = {
  viewerId: string;
  authorId: string;
  audience: GlowAudience | string;
  /** The viewer and author share a direct conversation. */
  isContact: boolean;
  /** The author put the viewer on their close friends list. */
  isCloseFriend: boolean;
  /** The viewer was picked for a custom audience. */
  isCustomPick: boolean;
};

/** Who may see a Glow. The owner always can; everyone else must be a contact and in the audience. */
export function canViewGlow(facts: GlowAccessFacts) {
  if (facts.viewerId === facts.authorId) return true;
  if (!facts.isContact) return false;
  if (facts.audience === "contacts") return true;
  if (facts.audience === "close") return facts.isCloseFriend;
  if (facts.audience === "custom") return facts.isCustomPick;
  return false;
}

export function isGlowExpired(expiresAt: Date, now = new Date()) {
  return expiresAt.getTime() <= now.getTime();
}

/** Signed media links: long enough to watch and rewatch a video Glow, short for photos. */
export function glowMediaUrlSeconds(mime: string | null | undefined, durationSec?: number | null) {
  if (mime?.startsWith("video/")) return Math.max(30 * 60, Math.ceil((durationSec ?? 0) * 3));
  return 10 * 60;
}

/**
 * Video Glows stream through the API (GET /glows/:id/stream) instead of a raw bucket link, so
 * the server controls Content-Type, Accept-Ranges and 206 range replies that Android's
 * ExoPlayer relies on (it seeks to the moov atom at the end of phone-encoded MP4s). The link
 * is signed (HMAC over id and expiry) because a video player can't send the session cookie.
 */
export function signGlowStream(id: string, expiresAtSec: number, secret: string) {
  return createHmac("sha256", secret).update("glow-stream:" + id + ":" + expiresAtSec).digest("base64url").slice(0, 32);
}

export function verifyGlowStream(id: string, expiresAtSec: number, signature: string, secret: string, nowMs = Date.now()) {
  if (!Number.isFinite(expiresAtSec) || expiresAtSec * 1000 <= nowMs) return false;
  const expected = Buffer.from(signGlowStream(id, expiresAtSec, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function glowStreamPath(id: string, expiresAtSec: number, secret: string) {
  return "/glows/" + id + "/stream?e=" + expiresAtSec + "&s=" + signGlowStream(id, expiresAtSec, secret);
}

/**
 * One byte range from a Range header ("bytes=a-b", "bytes=a-" or "bytes=-n") against a file of
 * `size` bytes. null means no (or an ignorable multi-range) header: send the whole file.
 * "invalid" means unsatisfiable (416).
 */
export function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, a, b] = match;
  if (!a && !b) return "invalid";
  let start: number;
  let end: number;
  if (!a) {
    const suffix = Number(b);
    if (!suffix) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b ? Math.min(Number(b), size - 1) : size - 1;
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

/** Media sizes the server accepts after the upload: within the declared size and the hard limit. */
export function glowUploadSizeOk(kind: GlowKind, declared: number, actual: number) {
  if (actual <= 0) return false;
  const hard = kind === "video" ? MAX_GLOW_VIDEO_BYTES : MAX_GLOW_PHOTO_BYTES;
  return actual <= hard && actual <= declared;
}

export const glowIdParamSchema = z.object({ id: uuid });
export const glowPartsSchema = z.object({ partNumbers: z.array(z.number().int().min(1).max(MAX_GLOW_PARTS)).min(1).max(24) });
export const glowCompleteSchema = z.object({
  parts: z.array(z.object({ partNumber: z.number().int().min(1).max(MAX_GLOW_PARTS), etag: z.string().min(1).max(200) })).min(1).max(MAX_GLOW_PARTS),
});
export const glowInlineSchema = z.object({ base64: z.string().min(4).max(Math.ceil(MAX_GLOW_INLINE_BYTES / 3) * 4 + 8) });
/** Any single emoji (flags, keycaps, skin tones and ZWJ families included); null removes the reaction. GLOW_REACTIONS is the quick row. */
export const glowReactionSchema = z.object({ emoji: z.string().max(maxEmojiLength).refine(isSingleEmoji, "Not a single emoji").refine((value) => !isBlockedEmoji(value), "That emoji isn't allowed").nullable() });
export const glowCloseFriendsSchema = z.object({ userIds: z.array(uuid).max(MAX_CLOSE_FRIENDS) });
