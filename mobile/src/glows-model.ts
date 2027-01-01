/**
 * Glows: Sophia's 24-hour daily status. Pure model shared by the composer, viewer and row:
 * writing styles, caption animations, background templates, palette extraction, timing,
 * navigation and the chunked upload plan. No React Native imports, so it is unit tested.
 */

export const GLOW_FONTS = ["neon", "typewriter", "poster", "handwritten", "outline", "retro", "classic", "mono"] as const;
export type GlowFont = (typeof GLOW_FONTS)[number];
export const GLOW_CAPTION_ANIMATIONS = ["none", "fade", "slide", "typewriter", "wave", "pulse", "marquee"] as const;
export type GlowCaptionAnimation = (typeof GLOW_CAPTION_ANIMATIONS)[number];
export const GLOW_BACKGROUND_IDS = ["vice-city", "aurora", "sunset", "ocean", "midnight", "pastel", "lava", "forest", "galaxy", "candy", "mono-noir", "citrus"] as const;
export type GlowBackgroundId = (typeof GLOW_BACKGROUND_IDS)[number];
export const GLOW_REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏", "✨", "🙌"] as const;
export const GLOW_STICKERS = ["✨", "🔥", "💜", "🌙", "☀️", "🎉", "😎", "🥳", "🌊", "🌴", "🎧", "📍", "☕", "🚀", "🌸", "💫", "🏀", "🎬", "📚", "🍕"] as const;
export const GLOW_TEXT_COLORS = ["#FFFFFF", "#FF2D95", "#22D3EE", "#A855F7", "#FDE047", "#34D399", "#FB923C", "#111827"] as const;
export const GLOW_TEXT_BOX_STYLES = ["none", "pill", "highlight", "outline"] as const;
export type GlowTextBoxStyle = (typeof GLOW_TEXT_BOX_STYLES)[number];
export const MAX_GLOW_TEXT_LAYERS = 10;

export type GlowKind = "text" | "photo" | "video" | "sketch";
export type GlowAudience = "contacts" | "close" | "custom";
export type GlowPosition = "top" | "center" | "bottom";

export type GlowSticker = { emoji: string; x: number; y: number; scale: number; rotate: number };
/** A free transform: x/y are the centre as fractions of the canvas, scale multiplies the base size, rotate is degrees. */
export type GlowTransform = { x: number; y: number; scale: number; rotate: number };
/** A drawn stroke: colour, width in thousandths of the canvas width, flattened x,y pairs on a 0..1000 grid. */
export type GlowStroke = { color: string; width: number; points: number[] };
export type GlowMention = { userId: string; username: string };
/** One independent Canva-style text layer with its own font, colour, alignment, box style, animation and transform. */
export type GlowTextItem = {
  id: string;
  text: string;
  font: GlowFont;
  color: string;
  align: "start" | "center" | "end";
  animation: GlowCaptionAnimation;
  style: GlowTextBoxStyle;
  x: number;
  y: number;
  scale: number;
  rotate: number;
};

export type GlowDesign = {
  text: string;
  font: GlowFont;
  textColor: string;
  align: "start" | "center" | "end";
  caption: string;
  captionAnimation: GlowCaptionAnimation;
  captionPosition: GlowPosition;
  captionColor: string;
  background: GlowBackgroundId;
  palette: string[];
  stickers: GlowSticker[];
  /** Legacy single mention (older Glows); new Glows mention people inline with @username. */
  mentionUserId: string | null;
  /** Legacy link chip (older Glows); new Glows detect links inside the text and caption. */
  link: string | null;
  /** Where the main text sits: normalized centre, pinch scale and rotation. null = legacy centre. */
  textTransform: GlowTransform | null;
  /** Where the caption sits. null = legacy captionPosition (top / middle / bottom). */
  captionTransform: GlowTransform | null;
  /** Motion for the main text of a text Glow (captions use captionAnimation). */
  textAnimation: GlowCaptionAnimation;
  /** Drawing over the Glow, as vector strokes in a 1000×1000 grid. */
  strokes: GlowStroke[];
  /** People mentioned inline with @username (filtered to contacts by the server). */
  mentions: GlowMention[];
  /** Independent text layers (Canva-style multi-text). Empty on older Glows (use text + caption). */
  textLayers: GlowTextItem[];
  /** Song attached to this Glow: a music Glow ("full") or a music sticker on a photo ("sticker"). */
  music?: GlowMusic | null;
};

export type GlowMusic = {
  source: "generated" | "youtube";
  trackId?: string;
  videoId?: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  durationMs?: number;
  clipStartMs: number;
  clipDurationMs: number;
  placement: "full" | "sticker";
  /** Normalized [0..1] sticker center on photo Glows. */
  x?: number;
  y?: number;
};

export const DEFAULT_MUSIC_STICKER_POS = { x: 0.5, y: 0.74 } as const;

export function clampMusicStickerPosition(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.round(Math.min(0.88, Math.max(0.12, Number.isFinite(x) ? x : DEFAULT_MUSIC_STICKER_POS.x)) * 1000) / 1000,
    y: Math.round(Math.min(0.84, Math.max(0.14, Number.isFinite(y) ? y : DEFAULT_MUSIC_STICKER_POS.y)) * 1000) / 1000,
  };
}

export function musicStickerLayout(
  music: Pick<GlowMusic, "x" | "y">,
  canvas: { width: number; height: number },
  stickerWidth: number,
  stickerHeight = 68,
): { left: number; top: number } {
  const pos = clampMusicStickerPosition(music.x ?? DEFAULT_MUSIC_STICKER_POS.x, music.y ?? DEFAULT_MUSIC_STICKER_POS.y);
  const padX = 12;
  const minTop = 76;
  const maxTop = Math.max(minTop, canvas.height - stickerHeight - 108);
  const left = Math.min(Math.max(padX, pos.x * canvas.width - stickerWidth / 2), Math.max(padX, canvas.width - stickerWidth - padX));
  const top = Math.min(Math.max(minTop, pos.y * canvas.height - stickerHeight / 2), maxTop);
  return { left, top };
}

export const DEFAULT_GLOW_DESIGN: GlowDesign = {
  text: "",
  font: "neon",
  textColor: "#FFFFFF",
  align: "center",
  caption: "",
  captionAnimation: "fade",
  captionPosition: "bottom",
  captionColor: "#FFFFFF",
  background: "vice-city",
  palette: [],
  stickers: [],
  mentionUserId: null,
  link: null,
  textTransform: null,
  captionTransform: null,
  textAnimation: "none",
  strokes: [],
  mentions: [],
  textLayers: [],
};

/**
 * Fills fields older Glows (and older app builds) don't carry, so every renderer can rely on
 * the full design shape. Unknown values fall back to the defaults.
 */
export function withDesignDefaults(design: Partial<GlowDesign> | null | undefined): GlowDesign {
  const value = design ?? {};
  return {
    ...DEFAULT_GLOW_DESIGN,
    ...value,
    palette: Array.isArray(value.palette) ? value.palette : [],
    stickers: Array.isArray(value.stickers) ? value.stickers : [],
    strokes: Array.isArray(value.strokes) ? value.strokes : [],
    mentions: Array.isArray(value.mentions) ? value.mentions : [],
    textLayers: Array.isArray(value.textLayers) ? value.textLayers : [],
    textTransform: value.textTransform ?? null,
    captionTransform: value.captionTransform ?? null,
    textAnimation: value.textAnimation ?? "none",
    mentionUserId: value.mentionUserId ?? null,
    link: value.link ?? null,
  };
}

/** Normalizes every Glow in a feed (old payloads, missing arrays). */
export function normalizeFeed(feed: GlowFeed): GlowFeed {
  const fix = (glow: GlowItem): GlowItem => ({ ...glow, design: withDesignDefaults(glow.design) });
  return { ...(feed.me ? { me: feed.me } : {}), mine: (feed.mine ?? []).map(fix), people: (feed.people ?? []).map((row) => ({ ...row, glows: row.glows.map(fix) })) };
}

export const GLOW_MUSIC_CLIP_MIN_MS = 15_000;
export const GLOW_MUSIC_CLIP_MAX_MS = 30_000;

export type GlowPerson = { id: string; username: string; displayName: string | null; avatarUrl: string | null };
export type GlowMedia = { mime: string; durationSec: number | null; width: number | null; height: number | null; bytes: number | null };
export type GlowItem = {
  id: string;
  authorUserId: string;
  kind: GlowKind;
  audience: GlowAudience;
  design: GlowDesign;
  status: string;
  media: GlowMedia | null;
  createdAt: string;
  expiresAt: string;
  seen?: boolean;
  myReaction?: string | null;
  viewCount?: number;
};
export type GlowPersonRow = { person: GlowPerson; glows: GlowItem[]; allSeen: boolean; latestAt: string | null };
export type GlowFeed = { mine: GlowItem[]; people: GlowPersonRow[]; me?: GlowPerson };

/** Resolve uploaded profile photos and support existing external avatar URLs. */
export function resolveGlowAvatarUrl(value: string | null | undefined, base: string): string | null {
  const url = typeof value === "string" ? value.trim() : "";
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//") && !url.includes("\\")) return base.replace(/\/$/, "") + url;
  if (/^https?:\/\/[^\s]+$/i.test(url)) {
    try {
      const parsed = new URL(url);
      return parsed.username || parsed.password ? null : url;
    } catch { return null; }
  }
  if (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)) return url;
  return null;
}

export function glowAvatarInitial(person: { displayName?: string | null; username?: string | null }): string {
  const name = (person.displayName || person.username || "").trim();
  return (Array.from(name)[0] ?? "?").toUpperCase();
}

/** Writing styles. Font families are picked per platform from what ships on every phone. */
export type GlowFontPreset = {
  id: GlowFont;
  android: string;
  ios: string;
  weight: "400" | "700" | "900";
  uppercase: boolean;
  letterSpacing: number;
  /** Glow radius for the text shadow (0 = none). */
  glow: number;
  /** Draw as an outline (stroke) instead of a fill. */
  outline: boolean;
  /** Hard offset shadow, like a retro poster. */
  offsetShadow: boolean;
  sizeScale: number;
};

export const GLOW_FONT_PRESETS: Record<GlowFont, GlowFontPreset> = {
  neon: { id: "neon", android: "sans-serif-light", ios: "AvenirNext-UltraLight", weight: "400", uppercase: false, letterSpacing: 1.5, glow: 18, outline: false, offsetShadow: false, sizeScale: 1.05 },
  typewriter: { id: "typewriter", android: "monospace", ios: "AmericanTypewriter", weight: "400", uppercase: false, letterSpacing: 0.5, glow: 0, outline: false, offsetShadow: false, sizeScale: 0.9 },
  poster: { id: "poster", android: "sans-serif-condensed", ios: "Futura-CondensedExtraBold", weight: "900", uppercase: true, letterSpacing: -0.5, glow: 0, outline: false, offsetShadow: false, sizeScale: 1.25 },
  handwritten: { id: "handwritten", android: "cursive", ios: "Noteworthy-Bold", weight: "400", uppercase: false, letterSpacing: 0, glow: 0, outline: false, offsetShadow: false, sizeScale: 1.1 },
  outline: { id: "outline", android: "sans-serif-black", ios: "AvenirNext-Heavy", weight: "900", uppercase: true, letterSpacing: 1, glow: 0, outline: true, offsetShadow: false, sizeScale: 1.15 },
  retro: { id: "retro", android: "serif", ios: "Didot-Bold", weight: "700", uppercase: true, letterSpacing: 3, glow: 0, outline: false, offsetShadow: true, sizeScale: 1 },
  classic: { id: "classic", android: "serif", ios: "Georgia-Italic", weight: "400", uppercase: false, letterSpacing: 0, glow: 0, outline: false, offsetShadow: false, sizeScale: 1 },
  mono: { id: "mono", android: "monospace", ios: "Menlo-Bold", weight: "700", uppercase: false, letterSpacing: 0, glow: 6, outline: false, offsetShadow: false, sizeScale: 0.85 },
};

export type GlowBackgroundTemplate = {
  id: GlowBackgroundId;
  /** Vertical gradient stops, top to bottom. */
  colors: string[];
  /** Colours for the drifting bubbles. */
  bubbles: string[];
  /** Extra scenery drawn over the gradient. */
  scene: "synthwave" | "aurora" | "stars" | "waves" | "none";
};

export const GLOW_BACKGROUNDS: Record<GlowBackgroundId, GlowBackgroundTemplate> = {
  "vice-city": { id: "vice-city", colors: ["#12002B", "#3B0A6B", "#B4167E", "#FF6B6B"], bubbles: ["#FF2D95", "#22D3EE", "#A855F7", "#FF9E3D"], scene: "synthwave" },
  aurora: { id: "aurora", colors: ["#020617", "#052E3A", "#064E3B", "#0B1026"], bubbles: ["#34D399", "#22D3EE", "#A78BFA", "#4ADE80"], scene: "aurora" },
  sunset: { id: "sunset", colors: ["#2A0845", "#C2185B", "#FF7043", "#FFC371"], bubbles: ["#FF7043", "#FFC371", "#F06292", "#FFD54F"], scene: "none" },
  ocean: { id: "ocean", colors: ["#00111F", "#003B5C", "#0077B6", "#48CAE4"], bubbles: ["#48CAE4", "#90E0EF", "#00B4D8", "#0096C7"], scene: "waves" },
  midnight: { id: "midnight", colors: ["#03001C", "#0B0B3B", "#1B1464", "#301E67"], bubbles: ["#5B8DEF", "#8B5CF6", "#38BDF8", "#C084FC"], scene: "stars" },
  pastel: { id: "pastel", colors: ["#FBC2EB", "#E0C3FC", "#A6C1EE", "#C2E9FB"], bubbles: ["#FFFFFF", "#F9A8D4", "#A5B4FC", "#99F6E4"], scene: "none" },
  lava: { id: "lava", colors: ["#1A0000", "#5C0A0A", "#C1121F", "#FF7B00"], bubbles: ["#FF4D00", "#FFB703", "#FB5607", "#E63946"], scene: "none" },
  forest: { id: "forest", colors: ["#03140C", "#0B3D2E", "#1B5E20", "#7CB342"], bubbles: ["#A3E635", "#4ADE80", "#FDE68A", "#2DD4BF"], scene: "none" },
  galaxy: { id: "galaxy", colors: ["#000000", "#1A0B2E", "#3A0CA3", "#7209B7"], bubbles: ["#F72585", "#4CC9F0", "#7209B7", "#B5179E"], scene: "stars" },
  candy: { id: "candy", colors: ["#FF5F9E", "#FF8FAB", "#FFC6FF", "#BDB2FF"], bubbles: ["#FFFFFF", "#FFD6E0", "#C77DFF", "#FFC8DD"], scene: "none" },
  "mono-noir": { id: "mono-noir", colors: ["#000000", "#111111", "#2B2B2B", "#4A4A4A"], bubbles: ["#FFFFFF", "#9CA3AF", "#D1D5DB", "#6B7280"], scene: "none" },
  citrus: { id: "citrus", colors: ["#FF9A00", "#FFC300", "#C6FF00", "#00E5A8"], bubbles: ["#FFFFFF", "#FFF176", "#69F0AE", "#FFAB40"], scene: "none" },
};

/**
 * Glow videos are short clips: 60 seconds, the length people actually watch in a daily status
 * (the camera stops there, iOS offers a trimmer, longer picks are refused with a clear message).
 */
export const MAX_GLOW_VIDEO_SECONDS = 60;
/** After 720p compression a minute is about 19 MB; 60 MB leaves room for phones that skip compression. */
export const MAX_GLOW_VIDEO_BYTES = 60_000_000;
export const MAX_GLOW_PHOTO_BYTES = 15_000_000;
export const GLOW_PHOTO_MS = 6000;
export const GLOW_LIFETIME_MS = 24 * 60 * 60 * 1000;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function hex(r: number, g: number, b: number) {
  return "#" + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function rgbToHsl(r: number, g: number, b: number) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  h /= 6;
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [conv(h + 1 / 3) * 255, conv(h) * 255, conv(h - 1 / 3) * 255];
}

/**
 * Dominant colours from RGBA pixels (a tiny thumbnail decoded on the phone). Pixels are
 * bucketed by hue and lightness, weighted toward colourful ones, and the winners are
 * nudged brighter and more saturated so the bubbles glow instead of looking muddy.
 */
export function extractPalette(rgba: ArrayLike<number>, count = 4): string[] {
  const buckets = new Map<string, { r: number; g: number; b: number; weight: number; h: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a < 128) continue;
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
    const { h, s, l } = rgbToHsl(r, g, b);
    const key = s < 0.12 ? "n" + Math.round(l * 4) : Math.round(h * 18) + ":" + Math.round(l * 3);
    const weight = 0.25 + s * 1.5 + (l > 0.12 && l < 0.9 ? 0.4 : 0);
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, weight: 0, h };
    bucket.r += r * weight; bucket.g += g * weight; bucket.b += b * weight; bucket.weight += weight;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.weight - a.weight);
  const picked: { r: number; g: number; b: number }[] = [];
  for (const bucket of ranked) {
    const color = { r: bucket.r / bucket.weight, g: bucket.g / bucket.weight, b: bucket.b / bucket.weight };
    const distinct = picked.every((other) => Math.abs(other.r - color.r) + Math.abs(other.g - color.g) + Math.abs(other.b - color.b) > 70);
    if (distinct) picked.push(color);
    if (picked.length >= count) break;
  }
  return picked.map(({ r, g, b }) => {
    const { h, s, l } = rgbToHsl(r, g, b);
    const [nr, ng, nb] = hslToRgb(h, clamp(s * 1.25 + 0.08, 0, 0.95), clamp(l, 0.38, 0.7));
    return hex(nr!, ng!, nb!);
  });
}

/** The colours bubbles drift in: the photo palette, padded from the template if it is short. */
export function bubbleColors(design: Pick<GlowDesign, "palette" | "background">, count = 5): string[] {
  const base = design.palette.length ? design.palette : GLOW_BACKGROUNDS[design.background]?.bubbles ?? GLOW_BACKGROUNDS["vice-city"].bubbles;
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) out.push(base[i % base.length]!);
  return out;
}

/** How long a Glow stays on screen before advancing. */
export function glowDurationMs(glow: Pick<GlowItem, "kind" | "media" | "design">) {
  const music = glow.design.music;
  if (glow.kind === "video" && glow.media?.durationSec) return Math.round(glow.media.durationSec * 1000);
  let base: number;
  if (glow.kind === "text") {
    const words = (glow.design.text + " " + glow.design.caption).trim().split(/\s+/).filter(Boolean).length;
    base = clamp(4500 + words * 280, 5000, 15000);
  } else {
    base = GLOW_PHOTO_MS + Math.min(4000, glow.design.caption.length * 30);
  }
  // Any non-video Glow with music stays up for the whole clip (never shorter than usual), up to 30 s.
  if (music && glow.kind !== "video") {
    const clip = Math.min(GLOW_MUSIC_CLIP_MAX_MS, music.clipDurationMs || 0);
    return Math.min(GLOW_MUSIC_CLIP_MAX_MS, Math.max(base, clip));
  }
  return base;
}

/** Fill (0..1) of the progress segment at index, while index current plays at progress. */
export function segmentFill(index: number, current: number, progress: number) {
  if (index < current) return 1;
  if (index > current) return 0;
  return clamp(progress, 0, 1);
}

export type GlowCursor = { person: number; glow: number };

/** Opens at the first Glow not seen yet, so returning viewers pick up where they left off. */
export function firstUnseen(row: GlowPersonRow) {
  const index = row.glows.findIndex((glow) => !glow.seen);
  return index < 0 ? 0 : index;
}

export function nextCursor(rows: { glows: unknown[] }[], at: GlowCursor): GlowCursor | null {
  const row = rows[at.person];
  if (row && at.glow + 1 < row.glows.length) return { person: at.person, glow: at.glow + 1 };
  if (at.person + 1 < rows.length) return { person: at.person + 1, glow: 0 };
  return null;
}

export function previousCursor(rows: { glows: unknown[] }[], at: GlowCursor): GlowCursor | null {
  if (at.glow > 0) return { person: at.person, glow: at.glow - 1 };
  if (at.person > 0) return { person: at.person - 1, glow: Math.max(0, (rows[at.person - 1]?.glows.length ?? 1) - 1) };
  return null;
}

/** The quote line that opens a reply sent into the encrypted chat. */
export function glowReplyText(glow: Pick<GlowItem, "kind" | "design">, reply: string, labels: { prefix: string; photo: string; video: string; sketch: string }) {
  const snippet = (glow.design.text || glow.design.caption).replace(/\s+/g, " ").trim();
  const what = snippet ? "“" + (snippet.length > 60 ? snippet.slice(0, 57) + "…" : snippet) + "”" : glow.kind === "video" ? labels.video : glow.kind === "sketch" ? labels.sketch : labels.photo;
  return "✨ " + labels.prefix + " · " + what + "\n" + reply.trim();
}

export type GlowPart = { partNumber: number; start: number; end: number };

/** Byte ranges for a multipart upload (end is exclusive). */
export function planParts(byteSize: number, partBytes: number): GlowPart[] {
  const parts: GlowPart[] = [];
  for (let start = 0, partNumber = 1; start < byteSize; start += partBytes, partNumber += 1) {
    parts.push({ partNumber, start, end: Math.min(byteSize, start + partBytes) });
  }
  return parts.length ? parts : [{ partNumber: 1, start: 0, end: 0 }];
}

/** Parts still to send after a resume, given the part numbers the bucket already has. */
export function remainingParts(plan: GlowPart[], done: Iterable<number>) {
  const have = new Set(done);
  return plan.filter((part) => !have.has(part.partNumber));
}

export type GlowVideoProblem = "videoTooLong" | "videoTooLarge" | "videoUnknownLength" | null;

export function videoProblem(durationSec: number | null | undefined, bytes: number): GlowVideoProblem {
  if (!durationSec || durationSec <= 0) return "videoUnknownLength";
  if (durationSec > MAX_GLOW_VIDEO_SECONDS + 1) return "videoTooLong";
  if (bytes > MAX_GLOW_VIDEO_BYTES) return "videoTooLarge";
  return null;
}

/** Picker durations come in ms on some platforms and seconds on others. */
export function pickerSeconds(duration: number | null | undefined) {
  const value = duration ?? 0;
  return value > 10_000 ? value / 1000 : value;
}

export function hoursLeft(expiresAt: string, now = Date.now()) {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 3_600_000));
}

/** Short relative age: { n, unit } where unit is "now" | "m" | "h". */
export function glowAge(createdAt: string, now = Date.now()): { n: number; unit: "now" | "m" | "h" } {
  const minutes = Math.floor((now - new Date(createdAt).getTime()) / 60_000);
  if (minutes < 1) return { n: 0, unit: "now" };
  if (minutes < 60) return { n: minutes, unit: "m" };
  return { n: Math.min(24, Math.floor(minutes / 60)), unit: "h" };
}

/** Marquee and typewriter need a string of characters; wave staggers per character. */
export function captionChars(caption: string, max = 140) {
  return Array.from(caption.slice(0, max));
}

export function normalizeLink(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  const withScheme = /^https?:\/\//i.test(value) ? value.replace(/^http:/i, "https:") : "https://" + value;
  try {
    const url = new URL(withScheme);
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Video links are paths on the API (its range-capable stream route); photos are absolute bucket or data: links. */
export function resolveGlowMediaUrl(url: string, base: string) {
  return url.startsWith("/") ? base.replace(/\/$/, "") + url : url;
}
