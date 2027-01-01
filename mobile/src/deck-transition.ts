/**
 * Transition between Sophia's 3D studio page and the chats shell.
 *
 * This replaces the "book page" turn (a full-screen rotateY with perspective, paper shading and
 * a gradient underlay). Rotating a full-screen layer in 3D forces expensive re-rasterising on
 * mid-range Android phones, which is why opening the studio felt laggy. The replacement is a
 * short cross-fade with a slight scale ("fade through"), driven by one shared value on the UI
 * thread with plain timing and a clean ease-out. No spring, no overshoot.
 *
 * Pure data and math (no React Native imports) so the choices are unit-tested.
 */

/** Length of the studio <-> chats cross-fade, in ms. */
export const DECK_MS = 250;
/** Reduced motion: a plain, shorter fade. */
export const DECK_REDUCED_MS = 160;
/** How far the outgoing layer grows and the incoming layer starts shrunk (fraction). */
export const DECK_SCALE = 0.03;
/** Small shared-axis drift, in px, along the reading direction. */
export const DECK_DRIFT_PX = 14;

export function deckDuration(reduceMotion: boolean): number {
  return reduceMotion ? DECK_REDUCED_MS : DECK_MS;
}

/** Smoothstep: eases the cross-fade so a finger drag and a timed run look the same. */
export function smooth(p: number): number {
  "worklet";
  const x = Math.min(1, Math.max(0, p));
  return x * x * (3 - 2 * x);
}

export type LayerStyle = { opacity: number; scale: number; translateX: number };

/**
 * Sophia's page. `turn` is 0 when Sophia is showing and 1 when chats are showing.
 * Leaving, Sophia fades out while growing slightly and drifting toward the end edge.
 */
export function homeLayer(turn: number, rtl: boolean, reduceMotion: boolean): LayerStyle {
  "worklet";
  const p = smooth(turn);
  if (reduceMotion) return { opacity: 1 - p, scale: 1, translateX: 0 };
  return { opacity: 1 - p, scale: 1 + DECK_SCALE * p, translateX: (rtl ? -1 : 1) * DECK_DRIFT_PX * p };
}

/** The chats shell underneath. Arriving, it fades in from a slightly smaller size. */
export function appLayer(turn: number, rtl: boolean, reduceMotion: boolean): LayerStyle {
  "worklet";
  const p = smooth(turn);
  if (reduceMotion) return { opacity: 1, scale: 1, translateX: 0 };
  return { opacity: p, scale: 1 - DECK_SCALE * (1 - p), translateX: -(rtl ? -1 : 1) * DECK_DRIFT_PX * (1 - p) };
}

/**
 * Whether the heavy 3D stage may be mounted. It mounts only once Sophia's page has settled,
 * so the GL context and model upload never compete with the transition frames. Once mounted it
 * stays mounted (the deck lets it sleep later), so going back and forth never reloads it.
 */
export function stageMayMount(input: { mounted: boolean; homeSettled: boolean; side: "home" | "app" }): boolean {
  if (input.mounted) return true;
  return input.homeSettled && input.side === "home";
}
