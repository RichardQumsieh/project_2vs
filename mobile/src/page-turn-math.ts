/**
 * Pure maths for the book page turn between Sophia (home) and chats.
 *
 * `turn` runs from 0 (Sophia's page lies flat on top) to 1 (the page has turned away
 * and chats are showing). `spine` is the screen edge the page hinges on: +1 for the
 * right edge, -1 for the left. A finger travelling right lifts the page's left edge
 * and swings it over a right-hand spine, exactly like turning a paper page.
 */
export const PAGE_MAX_ANGLE = 96;
export const PAGE_PERSPECTIVE = 1500;
export const COMMIT_DISTANCE = 0.34;
export const COMMIT_VELOCITY = 520;

export function clamp01(value: number) {
  "worklet";
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Which spine a drag hinges on. Opening: the spine is where the finger is heading. Closing: the opposite. */
export function spineFor(translationX: number, opening: boolean, fallback: 1 | -1 = -1): 1 | -1 {
  "worklet";
  if (translationX === 0) return fallback;
  const heading: 1 | -1 = translationX > 0 ? 1 : -1;
  return opening ? heading : (heading === 1 ? -1 : 1);
}

/** Turn progress for a drag that started at `start` and has travelled `translationX` across a page `width` wide. */
export function dragTurn(start: number, translationX: number, width: number, spine: 1 | -1) {
  "worklet";
  if (width <= 0) return start;
  // Travel toward the spine turns the page away (opens chats); travel away from it brings Sophia back.
  return clamp01(start + (translationX * spine) / width);
}

/** Where a released drag should settle: 1 (chats) or 0 (Sophia). Fast flicks win over distance. */
export function settleTarget(start: number, turn: number, velocityX: number, spine: 1 | -1): 0 | 1 {
  "worklet";
  const opening = start < 0.5;
  // Velocity along the opening direction: toward the spine opens the page, away closes it.
  const along = velocityX * spine * (opening ? 1 : -1);
  if (along > COMMIT_VELOCITY) return opening ? 1 : 0;
  if (along < -COMMIT_VELOCITY) return opening ? 0 : 1;
  const moved = Math.abs(turn - start);
  if (moved >= COMMIT_DISTANCE) return opening ? 1 : 0;
  return opening ? 0 : 1;
}

/** Rotation in degrees for the turning page, signed for the spine. */
export function pageAngle(turn: number, spine: 1 | -1) {
  "worklet";
  return spine * clamp01(turn) * PAGE_MAX_ANGLE;
}

/** Light on the turning page: it darkens as it lifts away from the reader. */
export function pageShade(turn: number) {
  "worklet";
  const t = clamp01(turn);
  return 0.62 * t * t + 0.08 * t;
}

/** The page underneath rises out of the turning page's shadow. */
export function underScale(turn: number) {
  "worklet";
  return 0.93 + 0.07 * clamp01(turn);
}

export function underShadow(turn: number) {
  "worklet";
  return 0.55 * (1 - clamp01(turn));
}

/** Width (px) of the screen-edge strip that may start an app -> studio swipe. */
export const PAGE_EDGE_ZONE_PX = 24;

/** True when a touch starts inside the narrow edge zone on the spine side. */
export function isInAppTurnEdgeZone(absoluteX: number, width: number, rtl: boolean, edgePx = 24): boolean {
  "worklet";
  if (!Number.isFinite(absoluteX) || !Number.isFinite(width) || width <= 0) return false;
  return rtl ? absoluteX >= width - edgePx : absoluteX <= edgePx;
}

/** True when an app-side horizontal drag is allowed to turn back to the 3D studio. */
export function canStartAppPageTurn(input: {
  canTurnFromApp: boolean;
  absoluteX: number;
  width: number;
  rtl: boolean;
  edgePx?: number;
}): boolean {
  "worklet";
  if (!input.canTurnFromApp) return false;
  return isInAppTurnEdgeZone(input.absoluteX, input.width, input.rtl, input.edgePx ?? PAGE_EDGE_ZONE_PX);
}
