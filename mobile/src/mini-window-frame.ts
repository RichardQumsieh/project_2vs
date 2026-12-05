/** Geometry for the Avatar Studio's floating mini chat window. Pure, unit-tested. */

export type WindowFrame = { x: number; y: number; width: number; height: number };
/** The usable area: full width, and the band between the top bar and the screen bottom. */
export type WindowBounds = { width: number; height: number; top: number; bottom: number };

export const MIN_WINDOW = { width: 240, height: 260 };
const MARGIN = 8;

export function clampFrame(frame: WindowFrame, bounds: WindowBounds): WindowFrame {
  const maxWidth = Math.max(MIN_WINDOW.width, bounds.width - MARGIN * 2);
  const maxHeight = Math.max(MIN_WINDOW.height, bounds.bottom - bounds.top - MARGIN);
  const width = Math.min(maxWidth, Math.max(MIN_WINDOW.width, frame.width));
  const height = Math.min(maxHeight, Math.max(MIN_WINDOW.height, frame.height));
  const x = Math.min(bounds.width - width - MARGIN, Math.max(MARGIN, frame.x));
  const y = Math.min(bounds.bottom - height, Math.max(bounds.top, frame.y));
  return { x, y, width, height };
}

/** First open: most of the width, the upper part of the screen so her face stays in view below. */
export function defaultFrame(bounds: WindowBounds): WindowFrame {
  const width = Math.min(420, bounds.width - 24);
  const height = Math.round(Math.min(520, (bounds.bottom - bounds.top) * 0.55));
  return clampFrame({ x: (bounds.width - width) / 2, y: bounds.top + 4, width, height }, bounds);
}

/**
 * With the keyboard up, lift the window so its composer sits just above the
 * keyboard, shrinking it if it cannot fit. Returns the frame to draw; the
 * stored frame is untouched so it drops back when the keyboard closes.
 */
export function avoidKeyboard(frame: WindowFrame, bounds: WindowBounds, keyboardHeight: number): WindowFrame {
  if (keyboardHeight <= 0) return frame;
  const floor = bounds.height - keyboardHeight - MARGIN;
  if (frame.y + frame.height <= floor) return frame;
  const height = Math.max(Math.min(MIN_WINDOW.height, floor - bounds.top), Math.min(frame.height, floor - bounds.top));
  return { ...frame, y: Math.max(bounds.top, floor - height), height };
}

/** Which edge the minimised pill docks to (the nearer side of the window's centre). */
export function dockSide(frame: WindowFrame, bounds: WindowBounds): "left" | "right" {
  return frame.x + frame.width / 2 < bounds.width / 2 ? "left" : "right";
}
