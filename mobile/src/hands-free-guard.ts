/**
 * Guards for the hands-free conversation, kept pure so they can be unit tested.
 *
 * Build 80 report: hands-free "starts recording for 0 seconds and stops instantly".
 * These helpers make every plausible way that could happen harmless:
 *  - only a real `background` AppState ends the session (permission dialogs and alerts make Android `inactive`),
 *    and never within a short grace period after starting;
 *  - the tap that starts hands-free cannot also press Stop (grace period + debounce);
 *  - the recorder must really be recording before levels are judged;
 *  - warm-up metering (-160 dB, undefined) is ignored instead of being read as silence.
 */

export type HandsFreeStopReason =
  | "user_toggle"
  | "stop_button"
  | "background"
  | "unmount"
  | "notice_declined"
  | "permission_denied"
  | "microphone_failed"
  | "recorder_not_started"
  | "metering_unavailable"
  | "save_failed"
  | "consent_required"
  | "transcription_failed";

/** App went to background this soon after hands-free started: treat it as a dialog/transition, not leaving. */
export const BACKGROUND_GRACE_MS = 1_500;
/** Stop presses this soon after hands-free started are ignored (the starting tap landing on the new bar). */
export const STOP_GRACE_MS = 600;
/** Repeated taps closer than this are one tap. */
export const TAP_DEBOUNCE_MS = 350;
/** How long to wait for the native recorder to report that it is recording. */
export const RECORDER_START_TIMEOUT_MS = 1_500;
/** Metering at or below this is "no reading yet" on Android (expo-audio reports -160 for amplitude 0). */
export const NO_READING_DB = -150;

export function shouldEndOnAppState(state: string, startedAt: number | null, now: number): boolean {
  if (state !== "background") return false;
  if (startedAt !== null && now - startedAt < BACKGROUND_GRACE_MS) return false;
  return true;
}

export function shouldIgnoreStopPress(startedAt: number | null, now: number): boolean {
  return startedAt !== null && now - startedAt < STOP_GRACE_MS;
}

export function isDebouncedTap(lastTapAt: number | null, now: number): boolean {
  return lastTapAt !== null && now - lastTapAt < TAP_DEBOUNCE_MS;
}

export type MeteringReading =
  | { kind: "level"; db: number }
  | { kind: "none" };

/** Classify a recorder metering value: a real dB reading, or no reading (undefined, NaN, or the -160 warm-up value). */
export function classifyMetering(metering: unknown): MeteringReading {
  if (typeof metering !== "number" || !Number.isFinite(metering)) return { kind: "none" };
  if (metering <= NO_READING_DB) return { kind: "none" };
  return { kind: "level", db: metering };
}

let lastStop: { reason: HandsFreeStopReason; at: number } | null = null;

function isDev(): boolean {
  return typeof __DEV__ !== "undefined" && Boolean(__DEV__);
}

/** Records why hands-free ended. Logged only in development builds. */
export function noteHandsFreeStop(reason: HandsFreeStopReason): void {
  lastStop = { reason, at: Date.now() };
  if (isDev()) console.log(`[hands-free] stopped: ${reason}`);
}

export function lastHandsFreeStop(): { reason: HandsFreeStopReason; at: number } | null {
  return lastStop;
}

/** True for the server's "turn on Cloud AI" refusal of speech-to-text. */
export function isConsentRequiredError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: unknown; code?: unknown };
  return e.status === 403 && e.code === "cloud_sophia_consent_required";
}
