/**
 * Glows layout and text helpers, pure so they are unit tested and (where marked) run as
 * Reanimated worklets on the UI thread: free caption transforms with centre snapping and a
 * trash zone, link and @mention detection, vector drawing strokes, and the Moments grid rows.
 */
import type { GlowBackgroundId, GlowDesign, GlowFeed, GlowKind, GlowMention, GlowPerson, GlowPersonRow, GlowPosition, GlowStroke, GlowTransform } from "./glows-model";

export type Size = { width: number; height: number };

export const TRANSFORM_LIMITS = { minScale: 0.35, maxScale: 4, minXY: 0.03, maxXY: 0.97 } as const;
/** Within this many pixels of the centre lines the text snaps to them. */
export const SNAP_PX = 10;
/** Within this many degrees of level the rotation snaps to 0. */
export const ROTATE_SNAP_DEG = 4;
/** Trash target: a circle near the bottom centre of the canvas. */
export const TRASH_RADIUS = 56;
export const TRASH_OFFSET = 56;

export function normalizeAngle(degrees: number) {
  "worklet";
  let value = degrees % 360;
  if (value > 180) value -= 360;
  if (value <= -180) value += 360;
  return Math.abs(value) < 1e-9 ? 0 : value;
}

export function clampTransform(value: GlowTransform): GlowTransform {
  "worklet";
  const finite = (n: number, fallback: number) => (Number.isFinite(n) ? n : fallback);
  return {
    x: Math.min(TRANSFORM_LIMITS.maxXY, Math.max(TRANSFORM_LIMITS.minXY, finite(value.x, 0.5))),
    y: Math.min(TRANSFORM_LIMITS.maxXY, Math.max(TRANSFORM_LIMITS.minXY, finite(value.y, 0.5))),
    scale: Math.min(TRANSFORM_LIMITS.maxScale, Math.max(TRANSFORM_LIMITS.minScale, finite(value.scale, 1))),
    rotate: normalizeAngle(finite(value.rotate, 0)),
  };
}

/**
 * The transform after a gesture: dx/dy are pixels moved, scale is the pinch factor and
 * rotation is the two-finger turn in radians (as Gesture Handler reports them).
 */
export function applyGesture(start: GlowTransform, delta: { dx: number; dy: number; scale: number; rotation: number }, canvas: Size): GlowTransform {
  "worklet";
  return clampTransform({
    x: start.x + (canvas.width ? delta.dx / canvas.width : 0),
    y: start.y + (canvas.height ? delta.dy / canvas.height : 0),
    scale: start.scale * (delta.scale || 1),
    rotate: start.rotate + (delta.rotation * 180) / Math.PI,
  });
}

/** Snaps to the vertical and horizontal centre lines and to level, and says which snapped. */
export function snapTransform(value: GlowTransform, canvas: Size, px?: number) {
  "worklet";
  const threshold = px === undefined ? SNAP_PX : px;
  const snapX = Math.abs(value.x - 0.5) * canvas.width <= threshold;
  const snapY = Math.abs(value.y - 0.5) * canvas.height <= threshold;
  const snapRotate = value.rotate !== 0 && Math.abs(value.rotate) <= ROTATE_SNAP_DEG;
  return {
    transform: { x: snapX ? 0.5 : value.x, y: snapY ? 0.5 : value.y, scale: value.scale, rotate: snapRotate || Math.abs(value.rotate) <= ROTATE_SNAP_DEG ? 0 : value.rotate },
    snapX,
    snapY,
    snapRotate,
  };
}

/** Whether a finger (absolute canvas pixels) is over the trash target. */
export function inTrashZone(point: { x: number; y: number }, canvas: Size) {
  "worklet";
  const cx = canvas.width / 2;
  const cy = canvas.height - TRASH_OFFSET;
  return Math.hypot(point.x - cx, point.y - cy) <= TRASH_RADIUS;
}

/**
 * Whether a dragged layer is armed to be removed on release. Judged by the layer centre in canvas
 * pixels (not the finger's screen position, which is offset by everything above the canvas), and
 * only once the layer has been outside the trash during this drag, so a caption that starts near
 * the bottom is never deleted just by moving it a little.
 */
export function trashArmed(centre: { x: number; y: number }, leftZone: boolean, canvas: Size) {
  "worklet";
  if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return false;
  return leftZone && inTrashZone({ x: centre.x * canvas.width, y: centre.y * canvas.height }, canvas);
}

/** Where the old fixed caption positions sit, so Glows from older builds render as before. */
export function legacyCaptionTransform(position: GlowPosition): GlowTransform {
  const y = position === "top" ? 0.165 : position === "center" ? 0.49 : 0.815;
  return { x: 0.5, y, scale: 1, rotate: 0 };
}

/** Starting place for new text: clear of the Vice City sun, otherwise a little above centre. */
export function defaultTextTransform(background: GlowBackgroundId): GlowTransform {
  return { x: 0.5, y: background === "vice-city" ? 0.24 : 0.44, scale: 1, rotate: 0 };
}

export function defaultCaptionTransform(): GlowTransform {
  return { x: 0.5, y: 0.78, scale: 1, rotate: 0 };
}

/** The transform a renderer should use. Old text Glows were centred; old captions used a fixed slot. */
export function resolveTextTransform(design: Pick<GlowDesign, "textTransform">): GlowTransform {
  return design.textTransform ? clampTransform(design.textTransform) : { x: 0.5, y: 0.5, scale: 1, rotate: 0 };
}

export function resolveCaptionTransform(design: Pick<GlowDesign, "captionTransform" | "captionPosition">): GlowTransform {
  return design.captionTransform ? clampTransform(design.captionTransform) : legacyCaptionTransform(design.captionPosition ?? "bottom");
}

/** Base font size for the main text by length, scaled to the canvas width so phones agree. */
export function textBaseSize(text: string, canvasWidth: number) {
  const base = text.length > 140 ? 24 : text.length > 60 ? 30 : 38;
  return Math.round(base * Math.min(1.25, Math.max(0.8, canvasWidth / 400)));
}

/**
 * The box a placed layer (text, caption, sticker) is centred in: a full-width band twice the
 * canvas height whose middle sits on the layer's y. It used to be a zero-height row, but Yoga
 * measures a column child of a fixed-height parent "at most" that height, so on Android release
 * builds the caption's Text was laid out 0 px tall and its rounded pill clipped it away; only
 * the "wave" motion (a row of letters, measured unconstrained) showed. A tall band keeps the
 * text measured at its natural size and still centred on the point.
 */
export function layerBand(y: number, canvas: Size) {
  "worklet";
  return { top: y * canvas.height - canvas.height, height: canvas.height * 2 };
}

/**
 * Where a layer moves while it is dragged: a translation of a fixed band (laid out once at the
 * canvas centre), so motion is transform-only. Changing top/height every frame made Yoga re-lay
 * out and re-measure the text on every touch move, and the caption's own onLayout handlers then
 * set state every frame, which froze the composer.
 */
export function layerOffset(x: number, y: number, canvas: Size) {
  "worklet";
  return { translateX: (x - 0.5) * canvas.width, translateY: (y - 0.5) * canvas.height };
}

/**
 * Two-finger pinch and turn applied to a layer from where it was when the fingers landed.
 * scale is the pinch factor and rotation the turn in radians (Gesture Handler units). Snaps to
 * level within ROTATE_SNAP_DEG.
 */
export function pinchLayer(base: { scale: number; rotate: number }, scale: number, rotation: number) {
  "worklet";
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const turn = Number.isFinite(rotation) ? (rotation * 180) / Math.PI : 0;
  const nextScale = Math.min(TRANSFORM_LIMITS.maxScale, Math.max(TRANSFORM_LIMITS.minScale, base.scale * factor));
  const nextRotate = normalizeAngle(base.rotate + turn);
  const level = Math.abs(nextRotate) <= ROTATE_SNAP_DEG;
  return { scale: nextScale, rotate: level ? 0 : nextRotate, level };
}


export type HitLayer = {
  id: number;
  x: number;
  y: number;
  scale: number;
  rotate: number;
  /** Unscaled half-width in pixels (0 if not yet measured). */
  halfW: number;
  /** Unscaled half-height in pixels (0 if not yet measured). */
  halfH: number;
};

/**
 * Picks the topmost layer touched by a point in canvas pixels. Layers are ordered bottom-to-top
 * (paint order), so the last matching layer wins. Uses each layer's inverse rotation and scale
 * with generous grab padding so small emojis and short captions are effortless to drag.
 */
export function hitTestLayer(
  point: { x: number; y: number },
  layers: readonly HitLayer[],
  canvas: Size,
  padPx = 28,
  minHalfPx = 44,
): number | null {
  "worklet";
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || canvas.width <= 0 || canvas.height <= 0) return null;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i]!;
    const cx = layer.x * canvas.width;
    const cy = layer.y * canvas.height;
    const dx = point.x - cx;
    const dy = point.y - cy;
    const rad = (-layer.rotate * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const localX = dx * cos - dy * sin;
    const localY = dx * sin + dy * cos;
    const scale = Math.max(TRANSFORM_LIMITS.minScale, layer.scale || 1);
    const hw = Math.max(minHalfPx, (layer.halfW > 0 ? layer.halfW : 40) * scale + padPx);
    const hh = Math.max(minHalfPx, (layer.halfH > 0 ? layer.halfH : 28) * scale + padPx);
    if (Math.abs(localX) <= hw && Math.abs(localY) <= hh) return layer.id;
  }
  return null;
}

export function captionBaseSize(canvasWidth: number) {
  return Math.round(20 * Math.min(1.25, Math.max(0.8, canvasWidth / 400)));
}

// ---------------------------------------------------------------------------------------------
// Links and @mentions inside the text

export type RichSegment =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "mention"; text: string; username: string };

const TLDS = "com|net|org|io|co|ai|app|dev|info|biz|edu|gov|jo|sa|ae|eg|qa|kw|bh|om|lb|ps|uk|us|ca|de|fr|es|nl|tv|ly|gg|xyz|news|store|shop|online|site|tech|blog|design|studio|cloud|fm|ch|se|tr|au";
const URL_SOURCE = "(?:https?:\\/\\/[^\\s<>\"']+|www\\.[^\\s<>\"']+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:" + TLDS + ")(?::\\d{2,5})?(?:[/?#][^\\s<>\"']*)?(?![a-z0-9-]))";
const MENTION_SOURCE = "@([A-Za-z0-9_]{3,24})(?![A-Za-z0-9_])";
const TRAILING = /[.,!?;:'"\u2019\u201D\u060C\u061B\u061F]+$/;

function trimUrl(raw: string) {
  let url = raw.replace(TRAILING, "");
  // Drop a closing bracket that has no opening partner inside the link.
  while (/[)\]}]$/.test(url)) {
    const close = url.slice(-1);
    const open = close === ")" ? "(" : close === "]" ? "[" : "{";
    if (url.split(open).length >= url.split(close).length) break;
    url = url.slice(0, -1).replace(TRAILING, "");
  }
  return url;
}

/** https:// form of a detected link, or null if it isn't a safe web link. */
export function linkHref(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) return null;
  const withScheme = /^https?:\/\//i.test(value) ? value.replace(/^http:/i, "https:") : "https://" + value;
  try {
    const url = new URL(withScheme);
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Splits text into plain runs, links (anything with https://, www. or a known domain ending
 * like .com) and @mentions. Emails are left alone: neither their @ nor their domain match.
 */
export function richSegments(text: string): RichSegment[] {
  const out: RichSegment[] = [];
  const pattern = new RegExp(URL_SOURCE + "|" + MENTION_SOURCE, "gi");
  let last = 0;
  let match: RegExpExecArray | null;
  const push = (segment: RichSegment) => {
    const previous = out[out.length - 1];
    if (segment.kind === "text" && previous?.kind === "text") previous.text += segment.text;
    else if (segment.text) out.push(segment);
  };
  while ((match = pattern.exec(text))) {
    const start = match.index;
    const before = start > 0 ? text[start - 1]! : "";
    const raw = match[0];
    if (raw.startsWith("@")) {
      if (before && /[A-Za-z0-9_.@-]/.test(before)) continue; // part of an email or a word
      push({ kind: "text", text: text.slice(last, start) });
      push({ kind: "mention", text: raw, username: match[1]! });
      last = start + raw.length;
      continue;
    }
    if (before && /[A-Za-z0-9_@.\/-]/.test(before)) continue; // inside an email or another token
    const url = trimUrl(raw);
    const href = linkHref(url);
    if (!href) continue;
    push({ kind: "text", text: text.slice(last, start) });
    push({ kind: "link", text: url, href });
    last = start + url.length;
    pattern.lastIndex = last;
  }
  push({ kind: "text", text: text.slice(last) });
  return out;
}

/**
 * Runs safe to render as nested Text: never starts with a styled span. On Android a nested Text
 * as the very first child of a Text gives its span style to the whole paragraph, so a caption
 * starting with "@name" turned entirely into the mention style (and with a glow or outline font
 * its colour covered the letters). A zero-width space as the first run keeps the base style.
 */
export function safeRichRuns(segments: RichSegment[]): RichSegment[] {
  if (!segments.length || segments[0]!.kind === "text") return segments;
  return [{ kind: "text", text: "\u200B" }, ...segments];
}

/** Unique links in one or more texts, in order. */
export function linksIn(...texts: string[]) {
  const seen = new Set<string>();
  const links: { text: string; href: string }[] = [];
  for (const text of texts) {
    for (const segment of richSegments(text)) {
      if (segment.kind === "link" && !seen.has(segment.href)) { seen.add(segment.href); links.push({ text: segment.text, href: segment.href }); }
    }
  }
  return links;
}

export function linkLabel(href: string) {
  try {
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, "");
    const path = url.pathname === "/" ? "" : url.pathname;
    const label = host + path;
    return label.length > 32 ? label.slice(0, 31) + "…" : label;
  } catch {
    return href;
  }
}

/** The @query being typed at the caret, or null. "Hi @sa|" → { start: 3, query: "sa" }. */
export function activeMentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const at = text.lastIndexOf("@", end - 1);
  if (at < 0) return null;
  const query = text.slice(at + 1, end);
  if (!/^[A-Za-z0-9_]{0,24}$/.test(query)) return null;
  const before = at > 0 ? text[at - 1]! : "";
  if (before && !/\s|[(\[{"'\u201C]/.test(before)) return null;
  return { start: at, query };
}

/** Replaces the @query at start..caret with "@username " and returns the new caret. */
export function insertMention(text: string, start: number, caret: number, username: string) {
  const after = text.slice(caret).replace(/^[A-Za-z0-9_]*/, "");
  const insert = "@" + username + (after.startsWith(" ") ? "" : " ");
  const next = text.slice(0, start) + insert + after;
  return { text: next, caret: start + insert.length };
}

/** Contacts that match what is typed after @, by username or name, best first. */
export function mentionMatches<T extends Pick<GlowPerson, "username" | "displayName">>(people: T[], query: string, limit = 8): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return people.slice(0, limit);
  const score = (person: T) => {
    const username = person.username.toLowerCase();
    const name = (person.displayName ?? "").toLowerCase();
    if (username.startsWith(q)) return 0;
    if (name.startsWith(q) || name.split(/\s+/).some((part) => part.startsWith(q))) return 1;
    if (username.includes(q) || name.includes(q)) return 2;
    return 9;
  };
  return people.map((person) => ({ person, rank: score(person) })).filter((item) => item.rank < 9)
    .sort((a, b) => a.rank - b.rank || a.person.username.localeCompare(b.person.username)).slice(0, limit).map((item) => item.person);
}

/** The contacts actually @mentioned in the texts (case-insensitive), at most 10. */
export function mentionsFromText(texts: string[], contacts: Pick<GlowPerson, "id" | "username">[]): GlowMention[] {
  const byName = new Map(contacts.map((person) => [person.username.toLowerCase(), person]));
  const out: GlowMention[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const segment of richSegments(text)) {
      if (segment.kind !== "mention") continue;
      const person = byName.get(segment.username.toLowerCase());
      if (person && !seen.has(person.id)) { seen.add(person.id); out.push({ userId: person.id, username: person.username }); }
    }
  }
  return out.slice(0, 10);
}

// ---------------------------------------------------------------------------------------------
// Drawing over a Glow

export const STROKE_GRID = 1000;
export const MAX_STROKES = 40;
/** Numbers (x and y) per stroke. */
export const MAX_STROKE_NUMBERS = 600;
export const MAX_TOTAL_STROKE_NUMBERS = 8000;

/** Pixel points → a compact stroke on the 0..1000 grid, dropping points closer than minStepPx. */
export function quantizeStroke(points: { x: number; y: number }[], canvas: Size, minStepPx = 3): number[] {
  if (!points.length || !canvas.width || !canvas.height) return [];
  const kept: { x: number; y: number }[] = [points[0]!];
  for (let i = 1; i < points.length; i += 1) {
    const point = points[i]!;
    const previous = kept[kept.length - 1]!;
    if (Math.hypot(point.x - previous.x, point.y - previous.y) >= minStepPx || i === points.length - 1) kept.push(point);
  }
  // Long strokes keep every nth point so they stay inside the limit.
  const maxPoints = MAX_STROKE_NUMBERS / 2;
  const step = kept.length > maxPoints ? Math.ceil(kept.length / maxPoints) : 1;
  const sampled = step === 1 ? kept : kept.filter((_, index) => index % step === 0 || index === kept.length - 1);
  const numbers: number[] = [];
  for (const point of sampled.slice(0, maxPoints)) {
    numbers.push(Math.round(Math.min(1, Math.max(0, point.x / canvas.width)) * STROKE_GRID), Math.round(Math.min(1, Math.max(0, point.y / canvas.height)) * STROKE_GRID));
  }
  if (numbers.length === 2) numbers.push(numbers[0]!, numbers[1]!);
  return numbers;
}

/** SVG path for a stroke drawn at the canvas size (smooth quadratic segments). */
export function strokePath(points: number[], canvas: Size) {
  const sx = canvas.width / STROKE_GRID;
  const sy = canvas.height / STROKE_GRID;
  const n = Math.floor(points.length / 2);
  if (!n) return "";
  const px = (i: number) => (points[i * 2]! * sx).toFixed(1);
  const py = (i: number) => (points[i * 2 + 1]! * sy).toFixed(1);
  if (n === 1) return "M" + px(0) + " " + py(0) + " L" + px(0) + " " + py(0);
  let d = "M" + px(0) + " " + py(0);
  for (let i = 1; i < n - 1; i += 1) {
    const mx = ((points[i * 2]! + points[(i + 1) * 2]!) / 2) * sx;
    const my = ((points[i * 2 + 1]! + points[(i + 1) * 2 + 1]!) / 2) * sy;
    d += " Q" + px(i) + " " + py(i) + " " + mx.toFixed(1) + " " + my.toFixed(1);
  }
  return d + " L" + px(n - 1) + " " + py(n - 1);
}

/** Brush width in pixels for a stroke at this canvas width. */
export function strokeWidthPx(stroke: Pick<GlowStroke, "width">, canvasWidth: number) {
  return Math.max(1, (stroke.width / STROKE_GRID) * canvasWidth);
}

/** Keeps the newest strokes within the count and size limits the server enforces. */
export function limitStrokes(strokes: GlowStroke[]): GlowStroke[] {
  const out: GlowStroke[] = [];
  let total = 0;
  for (const stroke of strokes.slice(-MAX_STROKES)) {
    if (stroke.points.length < 2) continue;
    const length = Math.min(MAX_STROKE_NUMBERS, stroke.points.length);
    const points = stroke.points.slice(0, length - (length % 2));
    if (total + points.length > MAX_TOTAL_STROKE_NUMBERS) break;
    total += points.length;
    out.push({ ...stroke, points });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Moments

/**
 * The cards for the Moments grid: your own Glow first (when you have one live), then your
 * contacts' Glows as the feed orders them (unseen first). The grid is empty only when both are.
 */
export function momentsGlowRows(feed: Pick<GlowFeed, "mine" | "people"> | null, me: GlowPerson): GlowPersonRow[] {
  if (!feed) return [];
  const rows: GlowPersonRow[] = [];
  if (feed.mine.length) {
    rows.push({ person: me, glows: feed.mine, allSeen: true, latestAt: feed.mine[feed.mine.length - 1]!.createdAt });
  }
  for (const row of feed.people) {
    if (row.person.id === me.id || !row.glows.length) continue;
    rows.push(row);
  }
  return rows;
}

/**
 * The viewer's state after deleting a Glow: the row loses it; if the row is now empty the
 * viewer closes, otherwise it stays on the same slot (or the new last one).
 */
export function afterGlowRemoved(rows: GlowPersonRow[], person: number, glowId: string, glowIndex: number) {
  const row = rows[person];
  if (!row) return { rows, glowIndex: 0, close: true };
  const remaining = row.glows.filter((glow) => glow.id !== glowId);
  if (!remaining.length) return { rows: rows.map((r, i) => (i === person ? { ...r, glows: remaining } : r)), glowIndex: 0, close: true };
  return {
    rows: rows.map((r, i) => (i === person ? { ...r, glows: remaining, latestAt: remaining[remaining.length - 1]!.createdAt } : r)),
    glowIndex: Math.min(glowIndex, remaining.length - 1),
    close: false,
  };
}

/** Composer modes. Sketch is no longer a mode: drawing is a tool inside every mode. */
export const COMPOSER_KINDS: Exclude<GlowKind, "sketch">[] = ["text", "photo", "video"];

/** All text strings in a Glow design (multi-text layers plus legacy text and caption). */
export function allDesignTexts(design: Pick<GlowDesign, "text" | "caption" | "textLayers">): string[] {
  const out: string[] = [];
  if (Array.isArray(design.textLayers)) {
    for (const layer of design.textLayers) {
      if (layer.text && layer.text.trim()) out.push(layer.text);
    }
  }
  if (design.text && design.text.trim()) out.push(design.text);
  if (design.caption && design.caption.trim()) out.push(design.caption);
  return out;
}
