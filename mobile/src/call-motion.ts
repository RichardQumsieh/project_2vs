/**
 * Motion for the call screens (incoming ring, voice call, video call).
 *
 * The call screen used to slide up with a spring, which overshoots and settles back: the
 * "wobbly" entrance. The portrait ring pulsed outward and snapped back to the start on every
 * loop. Both are replaced with plain timing: a short fade with a slight scale on entry, and a
 * gentle breathing glow that eases in and out and never jumps.
 *
 * Pure data and math (no React Native imports) so the choices are unit-tested.
 */

/** Call screen entrance: fade in while settling from slightly larger to natural size. */
export const CALL_ENTER_MS = 260;
export const CALL_ENTER_SCALE = 1.04;
/** Call screen exit: a shorter fade. */
export const CALL_EXIT_MS = 200;
export const CALL_REDUCED_MS = 140;

/** One half of the breathing cycle (grow, then the reverse shrinks), in ms. */
export const BREATH_HALF_MS = 1600;
/** How much the glow ring grows at the top of a breath. */
export const BREATH_SCALE = 0.06;
export const BREATH_OPACITY_MIN = 0.22;
export const BREATH_OPACITY_MAX = 0.6;

export function callEnterSpec(reduceMotion: boolean) {
  return reduceMotion
    ? { duration: CALL_REDUCED_MS, fromScale: 1 }
    : { duration: CALL_ENTER_MS, fromScale: CALL_ENTER_SCALE };
}

export function callExitSpec(reduceMotion: boolean) {
  return { duration: reduceMotion ? CALL_REDUCED_MS : CALL_EXIT_MS };
}

/**
 * Glow ring look for a breath phase `b` in 0..1 (0 = rest, 1 = fullest). The animation itself
 * runs with an in-out sine easing and reverses, so `b` moves smoothly both ways.
 */
export function breathRing(b: number): { scale: number; opacity: number } {
  "worklet";
  const x = Math.min(1, Math.max(0, b));
  return {
    scale: 1 + BREATH_SCALE * x,
    opacity: BREATH_OPACITY_MIN + (BREATH_OPACITY_MAX - BREATH_OPACITY_MIN) * x,
  };
}

/** The breathing loop runs only while the call screen is on screen and the app is in front. */
export function breathRuns(input: { reduceMotion: boolean; appActive: boolean; visible: boolean }): boolean {
  return !input.reduceMotion && input.appActive && input.visible;
}
