/**
 * Pure math for text stickers on the photo editor: drag with one finger, pinch to scale and twist
 * to rotate. Positions are offsets of the caption's center from the photo's center, in points,
 * and are clamped so a caption can never be dragged completely off the photo.
 */

export type CaptionTransform = { x: number; y: number; scale: number; rotation: number };
export type Frame = { width: number; height: number };

export const CAPTION_MIN_SCALE = 0.4;
export const CAPTION_MAX_SCALE = 5;

export const CAPTION_START: CaptionTransform = { x: 0, y: 0, scale: 1, rotation: 0 };

export function clampCaptionCenter(x: number, y: number, frame: Frame) {
  const halfW = Math.max(0, frame.width / 2 - 12);
  const halfH = Math.max(0, frame.height / 2 - 12);
  return { x: Math.min(halfW, Math.max(-halfW, x)), y: Math.min(halfH, Math.max(-halfH, y)) };
}

export function panCaption(start: CaptionTransform, dx: number, dy: number, frame: Frame): CaptionTransform {
  const center = clampCaptionCenter(start.x + (dx || 0), start.y + (dy || 0), frame);
  return { ...start, ...center };
}

export function pinchCaption(start: CaptionTransform, factor: number): CaptionTransform {
  const scale = Number.isFinite(factor) && factor > 0 ? start.scale * factor : start.scale;
  return { ...start, scale: Math.min(CAPTION_MAX_SCALE, Math.max(CAPTION_MIN_SCALE, scale)) };
}

/** Rotation in radians, normalised to -π..π. */
export function rotateCaption(start: CaptionTransform, radians: number): CaptionTransform {
  let rotation = start.rotation + (Number.isFinite(radians) ? radians : 0);
  while (rotation > Math.PI) rotation -= 2 * Math.PI;
  while (rotation < -Math.PI) rotation += 2 * Math.PI;
  return { ...start, rotation };
}

/** Starting spot for a new caption: lower third, like before captions could move. */
export function initialCaption(frame: Frame): CaptionTransform {
  return { ...CAPTION_START, y: Math.max(0, frame.height / 2 - 48) };
}

export function captionTransformStyle(t: CaptionTransform) {
  return [{ translateX: t.x }, { translateY: t.y }, { rotate: t.rotation + "rad" }, { scale: t.scale }];
}
