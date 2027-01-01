/**
 * Pure voice-conversation state helpers:
 *  - Hands-free Voice Activity Detection (VAD) for automatic turn-taking
 */

export type VoiceModeState =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking";

export type VadConfig = {
  /** Normalized level 0..1 above which speech is considered active. */
  speechThreshold: number;
  /** Milliseconds of silence after speech before auto-committing the utterance. */
  silenceCommitMs: number;
  /** Maximum utterance length in ms before forcing commit. */
  maxUtteranceMs: number;
  /** If no speech is heard for this long in hands-free mode, restart silently. */
  idleTimeoutMs: number;
};

export const DEFAULT_VAD_CONFIG: VadConfig = {
  speechThreshold: 0.16,
  silenceCommitMs: 1350,
  maxUtteranceMs: 45_000,
  idleTimeoutMs: 10_000,
};

export type VadTracker = {
  startedAt: number;
  heardSpeech: boolean;
  lastSpeechAt: number;
  /** Recent levels, used to recognise steady background noise. */
  recent?: number[];
  noiseFloor?: number;
};

export type VadDecision = "continue" | "commit" | "restart_silent";

export function createVadTracker(now: number): VadTracker {
  return { startedAt: now, heardSpeech: false, lastSpeechAt: now };
}

/**
 * Feed a normalized audio level (0..1) and current timestamp into the VAD tracker.
 * Returns whether to keep recording, commit the utterance to STT, or restart silently.
 */
export function stepVad(
  tracker: VadTracker,
  level: number,
  now: number,
  config: VadConfig = DEFAULT_VAD_CONFIG,
): VadDecision {
  // Steady background noise above the fixed threshold must not keep the turn open forever.
  const recent = tracker.recent ?? (tracker.recent = []);
  recent.push(level);
  if (recent.length > 40) recent.shift();
  if (recent.length >= 20) {
    const sorted = [...recent].sort((a, b) => a - b);
    const low = sorted[Math.floor(sorted.length * 0.2)];
    const high = sorted[Math.floor(sorted.length * 0.8)];
    if (low >= config.speechThreshold && high - low <= 0.1) {
      tracker.noiseFloor = low;
    } else if (low < config.speechThreshold) {
      tracker.noiseFloor = 0;
    }
  }
  const floor = tracker.noiseFloor ?? 0;
  const threshold = floor >= config.speechThreshold ? floor + 0.12 : config.speechThreshold;
  if (level >= threshold) {
    tracker.heardSpeech = true;
    tracker.lastSpeechAt = now;
  }
  const elapsed = now - tracker.startedAt;
  if (tracker.heardSpeech) {
    if (elapsed >= config.maxUtteranceMs) return "commit";
    if (now - tracker.lastSpeechAt >= config.silenceCommitMs) return "commit";
    return "continue";
  }
  if (elapsed >= config.idleTimeoutMs) return "restart_silent";
  return "continue";
}
