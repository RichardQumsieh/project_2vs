/**
 * Pure rules for the in-app call ring, kept free of native modules so they can be tested.
 */

export type CallLoopKind = "ringback" | "ringtone";

/** Delays between attempts to start a ring that has not begun playing yet (sound still loading). */
export const RING_RETRY_DELAYS_MS: readonly number[] = [150, 300, 600, 1000, 1500];

export function ringRetryDelay(attempt: number): number | null {
  return attempt >= 0 && attempt < RING_RETRY_DELAYS_MS.length ? RING_RETRY_DELAYS_MS[attempt] : null;
}

/**
 * What to do with the wanted call loop when the app changes foreground state.
 * - Outgoing ringback keeps playing through any leave (the microphone permission prompt on the
 *   first call briefly backgrounds the app on Android).
 * - Incoming ringtone stops while away, because the native call service rings in the background.
 * - Coming back to the foreground restarts whichever loop the call still wants.
 */
export function ringAppStateAction(
  state: string,
  wanted: CallLoopKind | null,
  playing: boolean,
): "stop-playback" | "restart" | "none" {
  if (!wanted) return "none";
  if (state === "active") return playing ? "none" : "restart";
  if (wanted === "ringtone") return "stop-playback";
  return "none";
}
