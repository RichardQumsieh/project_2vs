export function voiceCancelArmed(translationX: number, rtl: boolean, threshold = 72) {
  return rtl ? translationX > threshold : translationX < -threshold;
}

export function voiceLockArmed(translationY: number, threshold = 72) {
  return translationY < -threshold;
}

export function meteringToLevel(db: number | null | undefined) {
  if (db == null || !Number.isFinite(db)) return 0.2;
  const clamped = Math.min(0, Math.max(-50, db));
  return (clamped + 50) / 50;
}

export function compactWave(levels: readonly number[], buckets = 32) {
  const usable = levels.filter((level) => Number.isFinite(level));
  if (!usable.length) return [];
  const size = Math.max(1, Math.ceil(usable.length / buckets));
  const wave: number[] = [];
  for (let index = 0; index < usable.length && wave.length < buckets; index += size) {
    const slice = usable.slice(index, index + size);
    const average = slice.reduce((sum, value) => sum + value, 0) / slice.length;
    wave.push(Math.min(1, Math.max(0, average)));
  }
  return wave;
}

export function formatDuration(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const remain = total % 60;
  return `${minutes}:${String(remain).padStart(2, "0")}`;
}

export type VoicePhase = "idle" | "holding" | "locked";
export type VoiceEvent = "start" | "lock" | "release" | "send" | "discard" | "cancel" | "error";

/**
 * The recorder's whole UI state. Every way out of a recording (send, trash,
 * slide-to-cancel, a failed start) lands on "idle", which is what brings back
 * the attachment, emoji and mic buttons. Only a release while locked stays put.
 */
export function nextVoicePhase(phase: VoicePhase, event: VoiceEvent): VoicePhase {
  if (event === "start") return phase === "idle" ? "holding" : phase;
  if (event === "lock") return phase === "holding" ? "locked" : phase;
  if (event === "release") return phase === "locked" ? "locked" : "idle";
  return "idle";
}

export const VOICE_CANCEL_DISTANCE = 96;
export const VOICE_LOCK_DISTANCE = 64;
/** A press shorter than this that never slid anywhere counts as a tap, which starts a locked recording. */
export const VOICE_TAP_MS = 280;

/** How far the finger has moved toward cancelling (0 or more), mirrored for right-to-left layouts. */
export function voiceCancelTravel(translationX: number, rtl: boolean) {
  const travel = rtl ? translationX : -translationX;
  return Math.max(0, travel);
}

/** 0 → 1 progress toward the slide-to-cancel threshold, for the hint that follows the finger. */
export function voiceCancelProgress(translationX: number, rtl: boolean, threshold = VOICE_CANCEL_DISTANCE) {
  return Math.min(1, voiceCancelTravel(translationX, rtl) / threshold);
}

/** 0 → 1 progress toward locking (sliding up). */
export function voiceLockProgress(translationY: number, threshold = VOICE_LOCK_DISTANCE) {
  return Math.min(1, Math.max(0, -translationY) / threshold);
}

export type VoiceRelease = "send" | "cancel" | "lock";

/**
 * What happens when the finger lifts after holding the mic:
 * locked recordings stay (the buttons decide), a slide to cancel discards,
 * a quick tap locks so the note keeps recording hands-free, anything else sends.
 */
export function voiceReleaseOutcome(input: {
  locked: boolean;
  cancelArmed: boolean;
  heldMs: number;
  moved: boolean;
  interrupted?: boolean;
}): VoiceRelease {
  if (input.locked) return "lock";
  if (input.cancelArmed) return "cancel";
  // The system took the touch away (a call, a notification shade): keep the note instead of losing it.
  if (input.interrupted) return "lock";
  if (!input.moved && input.heldMs < VOICE_TAP_MS) return "lock";
  return "send";
}
