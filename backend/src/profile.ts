import { z } from "zod";

/**
 * Profile: status line (Slack/WhatsApp style), bio and profile/cover photos.
 * Pure helpers, so the rules can be tested without a database.
 */

export const STATUS_TEXT_MAX = 80;
export const STATUS_EMOJI_MAX = 16;
export const BIO_MAX = 160;
export const DISPLAY_NAME_MAX = 80;
/** A status can be set to clear at most a little over a week ahead ("this week" + clock skew). */
export const STATUS_MAX_LIFETIME_MS = 8 * 24 * 60 * 60 * 1000;
const STATUS_MIN_LIFETIME_MS = 30 * 1000;

export const STATUS_PRIVACY = ["everyone", "contacts", "nobody"] as const;
export type StatusPrivacy = (typeof STATUS_PRIVACY)[number];
/** How the viewer relates to the profile owner. Contacts share at least one conversation. */
export type ProfileRelation = "self" | "contact" | "stranger";

const CONTROL = /[\u0000-\u001F\u007F\u2028\u2029]/;
const LETTER = /[\p{L}]/u;

const statusText = z.string().trim().max(STATUS_TEXT_MAX).refine((value) => !CONTROL.test(value), "Status cannot contain line breaks");
// One emoji (flags, skin tones and ZWJ sequences included). Letters are not an emoji.
const statusEmoji = z.string().trim().min(1).max(STATUS_EMOJI_MAX).refine(
  (value) => !CONTROL.test(value) && !LETTER.test(value) && !/\s/.test(value),
  "Pick a single emoji",
);

export const setStatusSchema = z.object({
  text: statusText.optional().default(""),
  emoji: statusEmoji.nullable().optional(),
  // ISO time the status clears at. null/absent = never.
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  privacy: z.enum(STATUS_PRIVACY).optional(),
}).strict().refine((value) => value.text.length > 0 || Boolean(value.emoji), "Write a status or pick an emoji");

export const updateAboutSchema = z.object({
  displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX).refine((value) => !CONTROL.test(value), "Invalid name").optional(),
  bio: z.string().trim().max(BIO_MAX).refine((value) => !/[\u0000-\u0009\u000B-\u001F\u007F]/.test(value), "Invalid bio").nullable().optional(),
  statusPrivacy: z.enum(STATUS_PRIVACY).optional(),
}).strict().refine((value) => Object.values(value).some((entry) => entry !== undefined), "Nothing to update");

/** Checks a requested expiry against the server clock. Returns the Date, null for "never", or an error. */
export function resolveStatusExpiry(expiresAt: string | null | undefined, now: Date): Date | null | { error: string } {
  if (expiresAt == null) return null;
  const at = new Date(expiresAt);
  if (Number.isNaN(at.getTime())) return { error: "Invalid expiry" };
  const delta = at.getTime() - now.getTime();
  if (delta < STATUS_MIN_LIFETIME_MS) return { error: "That time has already passed" };
  if (delta > STATUS_MAX_LIFETIME_MS) return { error: "A status can clear at most a week ahead" };
  return at;
}

export type StatusFields = {
  statusText?: string | null;
  statusEmoji?: string | null;
  statusExpiresAt?: Date | string | null;
  statusPrivacy?: string | null;
};

export type PublicStatus = { text: string; emoji: string | null; expiresAt: string | null };

export function normalizePrivacy(value: unknown): StatusPrivacy {
  return STATUS_PRIVACY.includes(value as StatusPrivacy) ? value as StatusPrivacy : "everyone";
}

/** The status if it is set and has not expired yet. */
export function activeStatus(user: StatusFields, now: Date): PublicStatus | null {
  const text = typeof user.statusText === "string" ? user.statusText.trim().slice(0, STATUS_TEXT_MAX) : "";
  const emoji = typeof user.statusEmoji === "string" && user.statusEmoji.trim() ? user.statusEmoji.trim() : null;
  if (!text && !emoji) return null;
  let expiresAt: string | null = null;
  if (user.statusExpiresAt) {
    const at = new Date(user.statusExpiresAt);
    if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return null;
    expiresAt = at.toISOString();
  }
  return { text, emoji, expiresAt };
}

export function canSeeStatus(privacy: unknown, relation: ProfileRelation) {
  if (relation === "self") return true;
  const level = normalizePrivacy(privacy);
  if (level === "everyone") return true;
  if (level === "contacts") return relation === "contact";
  return false;
}

/** What a viewer may see of someone's status line. */
export function statusFor(user: StatusFields, relation: ProfileRelation, now: Date): PublicStatus | null {
  return canSeeStatus(user.statusPrivacy, relation) ? activeStatus(user, now) : null;
}

export function cleanBio(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const bio = value.trim();
  return bio && bio.length <= BIO_MAX ? bio : null;
}

// ---------------------------------------------------------------------------
// Profile and cover photos
// ---------------------------------------------------------------------------

export const PROFILE_IMAGE_KINDS = ["avatar", "cover"] as const;
export type ProfileImageKind = (typeof PROFILE_IMAGE_KINDS)[number];
export const PROFILE_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
export type ProfileImageMime = (typeof PROFILE_IMAGE_MIME)[number];

export const PROFILE_IMAGE_LIMITS: Record<ProfileImageKind, { maxBytes: number; minSide: number; maxSide: number; minRatio: number; maxRatio: number }> = {
  // The app sends a 512px square JPEG (~60 KB). Leave room for other clients.
  avatar: { maxBytes: 1024 * 1024, minSide: 64, maxSide: 2048, minRatio: 0.9, maxRatio: 1.1 },
  // The app sends a 1500x500 (3:1) JPEG (~150 KB).
  cover: { maxBytes: 2 * 1024 * 1024, minSide: 200, maxSide: 4096, minRatio: 1.5, maxRatio: 4.5 },
};

export const uploadProfileImageSchema = z.object({
  kind: z.enum(PROFILE_IMAGE_KINDS),
  mime: z.enum(PROFILE_IMAGE_MIME),
  // base64 of the already-compressed image. 2 MB of bytes is ~2.7 MB of base64.
  data: z.string().min(16).max(Math.ceil((PROFILE_IMAGE_LIMITS.cover.maxBytes * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

export type SniffedImage = { mime: ProfileImageMime; width: number; height: number };

/** Reads the real type and pixel size from the file header; never trusts the declared type. */
export function sniffImage(bytes: Uint8Array): SniffedImage | null {
  if (bytes.length < 24) return null;
  // PNG: signature, then IHDR width/height (big-endian).
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { mime: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  }
  // JPEG: walk the markers to the first start-of-frame.
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      if (marker === 0xff) { offset += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (length < 2) return null;
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return { mime: "image/jpeg", width, height };
      }
      if (marker === 0xda || marker === 0xd9) return null;
      offset += 2 + length;
    }
    return null;
  }
  // WebP: RIFF....WEBP then a VP8 / VP8L / VP8X chunk.
  if (String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP" && bytes.length >= 30) {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16));
    if (chunk === "VP8 ") {
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
      return { mime: "image/webp", width: (bytes[26] | (bytes[27] << 8)) & 0x3fff, height: (bytes[28] | (bytes[29] << 8)) & 0x3fff };
    }
    if (chunk === "VP8L") {
      if (bytes[20] !== 0x2f) return null;
      const b = bytes.subarray(21, 25);
      const width = 1 + (((b[1] & 0x3f) << 8) | b[0]);
      const height = 1 + (((b[3] & 0x0f) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6));
      return { mime: "image/webp", width, height };
    }
    if (chunk === "VP8X") {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { mime: "image/webp", width, height };
    }
  }
  return null;
}

/** Validates decoded upload bytes for a kind. Returns the sniffed image or a user-facing error. */
export function checkProfileImage(kind: ProfileImageKind, declaredMime: ProfileImageMime, bytes: Uint8Array): SniffedImage | { error: string } {
  const limits = PROFILE_IMAGE_LIMITS[kind];
  if (bytes.length === 0) return { error: "The image is empty" };
  if (bytes.length > limits.maxBytes) return { error: kind === "avatar" ? "Profile photos can be up to 1 MB" : "Cover photos can be up to 2 MB" };
  const sniffed = sniffImage(bytes);
  if (!sniffed) return { error: "Use a JPEG, PNG or WebP image" };
  if (sniffed.mime !== declaredMime) return { error: "The file is not the image type it claims to be" };
  const { width, height } = sniffed;
  if (Math.min(width, height) < limits.minSide) return { error: "That image is too small" };
  if (Math.max(width, height) > limits.maxSide) return { error: "That image is too large" };
  const ratio = width / height;
  if (ratio < limits.minRatio || ratio > limits.maxRatio) return { error: kind === "avatar" ? "Profile photos must be square" : "Cover photos must be wide" };
  return sniffed;
}

export function profileImagePath(id: string) {
  return "/profile-images/" + id;
}

/** Absolute public URL for a stored profile image. */
export function profileImageUrl(origin: string, id: string) {
  return origin.replace(/\/$/, "") + profileImagePath(id);
}
