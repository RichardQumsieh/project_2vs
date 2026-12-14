/**
 * Page transitions for the app shell (tabs and settings sub-screens).
 *
 * Settings used to slide in with a spring, which overshoots and settles back: the "wiggle".
 * These are plain timing animations with an iOS-like ease-out curve: no spring, no overshoot.
 * Pure data (no React Native imports) so the choices are unit-tested.
 */

export type PushDirection = "forward" | "back" | "tab";

/** Length of a push or pop, in ms. */
export const PUSH_MS = 300;
/** Length of the parallax move of the screen underneath, in ms (same as the push, so both settle together). */
export const POP_MS = 300;
/** Tab switches and reduced motion: a plain cross-fade. */
export const TAB_FADE_MS = 220;
export const REDUCED_FADE_MS = 160;
/** How far (fraction of the width) the screen underneath drifts while another is pushed over it. */
export const PARALLAX = 0.3;
/** iOS navigation curve: fast start, long gentle settle, never past the end. */
export const EASE_OUT_CURVE: readonly [number, number, number, number] = [0.32, 0.72, 0, 1];

export type TransitionSpec =
  | { kind: "fade"; duration: number }
  | { kind: "slide"; from: "left" | "right"; distance: number | "full"; fadeFrom: number; duration: number; easing: readonly [number, number, number, number] };

export type PageTransition = { entering: TransitionSpec; exiting: TransitionSpec | null };

/**
 * forward: the new screen slides in from the right edge while the old one drifts left a little and dims.
 * back:    the current screen slides out to the right while the one underneath drifts back from the left.
 * tab:     cross-fade.
 */
export function pageTransition(direction: PushDirection, reduceMotion: boolean): PageTransition {
  if (reduceMotion) return { entering: { kind: "fade", duration: REDUCED_FADE_MS }, exiting: { kind: "fade", duration: REDUCED_FADE_MS } };
  if (direction === "forward") {
    return {
      entering: { kind: "slide", from: "right", distance: "full", fadeFrom: 0.92, duration: PUSH_MS, easing: EASE_OUT_CURVE },
      exiting: { kind: "slide", from: "left", distance: PARALLAX, fadeFrom: 0.7, duration: PUSH_MS, easing: EASE_OUT_CURVE },
    };
  }
  if (direction === "back") {
    return {
      entering: { kind: "slide", from: "left", distance: PARALLAX, fadeFrom: 0.7, duration: POP_MS, easing: EASE_OUT_CURVE },
      exiting: { kind: "slide", from: "right", distance: "full", fadeFrom: 0.92, duration: POP_MS, easing: EASE_OUT_CURVE },
    };
  }
  return { entering: { kind: "fade", duration: TAB_FADE_MS }, exiting: { kind: "fade", duration: 140 } };
}
