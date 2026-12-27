/**
 * Pure voice-conversation state helpers:
 *  - Hands-free Voice Activity Detection (VAD) for automatic turn-taking
 *  - Wake-word matching ("Sophia" / "Oscar" in English & Arabic)
 *  - Deep-link parsing for sophia://wake?character=sophia|oscar
 */

export type WakeCharacter = "sophia" | "oscar";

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
  if (level >= config.speechThreshold) {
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

const SOPHIA_PATTERNS = [
  /\bsophia\b/i,
  /\bsofia\b/i,
  /\bsofea\b/i,
  /\bsophie\b/i,
  /صوفيا/,
  /سوفيا/,
];

const OSCAR_PATTERNS = [
  /\boscar\b/i,
  /\boskar\b/i,
  /\bosker\b/i,
  /أوسكار/,
  /اوسكار/,
];

/** Match a wake word in a recognized phrase; returns the named character or null. */
export function matchWakeWord(transcript: string): WakeCharacter | null {
  const clean = transcript.trim();
  if (!clean) return null;
  for (const re of OSCAR_PATTERNS) {
    if (re.test(clean)) return "oscar";
  }
  for (const re of SOPHIA_PATTERNS) {
    if (re.test(clean)) return "sophia";
  }
  return null;
}

/** Parse a wake-word deep link like sophia://wake?character=oscar&listen=1 */
export function parseWakeDeepLink(url: string | null | undefined): { character: WakeCharacter; autoListen: boolean } | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!/^(?:sophia|com\.sophia\.messenger):\/\/wake(?:\?|#|$)/i.test(trimmed)) return null;
  const queryIndex = trimmed.indexOf("?");
  const params = new URLSearchParams(queryIndex >= 0 ? trimmed.slice(queryIndex + 1) : "");
  const rawChar = (params.get("character") ?? "sophia").toLowerCase();
  const character: WakeCharacter = rawChar === "oscar" ? "oscar" : "sophia";
  const autoListen = params.get("listen") !== "0";
  return { character, autoListen };
}
