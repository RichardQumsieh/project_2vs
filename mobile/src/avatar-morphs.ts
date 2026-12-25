/**
 * Smooth facial morph-target driver for rigs with blendshapes (such as Sophia's
 * Girl Performance Rig v7: blink, jawOpen, smile, cheekRaise, blinkL, blinkR,
 * eyeSquint, browUp, browDown).
 *
 * Uses smooth exponential easing and smoothstep blink curves — zero springs,
 * zero jitter. Completely pure and testable outside React Native.
 */
import { Mesh, type Group } from "three";

export type MorphValues = {
  blink: number;
  jawOpen: number;
  smile: number;
  cheekRaise: number;
  eyeSquint?: number;
  browUp?: number;
  browDown?: number;
};

export type MorphInput = {
  /** Seconds since last frame (clamped to <= 0.05). */
  dt: number;
  /** Monotonic clock in milliseconds. */
  nowMs: number;
  /** Live speech / mouth open target 0..1 (from MotionFrame.jaw / SpeechDrive). */
  jaw: number;
  /** True while the character is actively speaking. */
  speaking: boolean;
  /** Active directive emotion (happy, excited, warm, sad, angry, neutral, ...). */
  emotion: string;
  /** Active behaviour context (greet, idle, listen, talk, dance, react, ...). */
  context?: string | null;
  /** Active clip name (used to boost smile/cheekRaise on laugh clips). */
  clipName?: string;
  /** Optional external blink override (0..1) from MotionFrame. */
  externalBlink?: number;
  /** Optional vertical gaze pitch in radians (negative = looking down, positive = looking up). */
  gazePitch?: number;
};

const MIN_BLINK_INTERVAL_MS = 3000;
const MAX_BLINK_INTERVAL_MS = 6000;
const BLINK_DURATION_MS = 170;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Exponential ease toward target (no springs, no overshoot). */
function damp(current: number, target: number, rate: number, dt: number): number {
  if (dt <= 0) return current;
  const factor = 1 - Math.exp(-rate * dt);
  return current + (target - current) * factor;
}

export class AvatarMorphDriver {
  private seed: number;
  private nextBlinkAtMs = -1;
  private blinkStartMs = -Infinity;
  readonly values: Required<MorphValues> = {
    blink: 0,
    jawOpen: 0,
    smile: 0,
    cheekRaise: 0,
    eyeSquint: 0,
    browUp: 0,
    browDown: 0,
  };

  constructor(seed = 0x50fa1a) {
    this.seed = seed >>> 0;
  }

  private random(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private scheduleNextBlink(nowMs: number): number {
    return nowMs + MIN_BLINK_INTERVAL_MS + this.random() * (MAX_BLINK_INTERVAL_MS - MIN_BLINK_INTERVAL_MS);
  }

  step(input: MorphInput): Required<MorphValues> {
    const dt = Math.max(0, Math.min(input.dt, 0.05));
    const now = input.nowMs;

    // 1. Blink + subtle vertical gaze eyelid follow: natural random interval 3-6s, smooth bell curve.
    if (this.nextBlinkAtMs < 0) {
      this.nextBlinkAtMs = this.scheduleNextBlink(now);
    }
    if (now >= this.nextBlinkAtMs) {
      this.blinkStartMs = now;
      this.nextBlinkAtMs = this.scheduleNextBlink(now + BLINK_DURATION_MS);
    }
    let blinkTarget = 0;
    const elapsed = now - this.blinkStartMs;
    if (elapsed >= 0 && elapsed < BLINK_DURATION_MS) {
      const half = BLINK_DURATION_MS * 0.45;
      blinkTarget = elapsed <= half
        ? smoothstep(elapsed / half)
        : smoothstep(1 - (elapsed - half) / (BLINK_DURATION_MS - half));
    }
    // Looking downward naturally drapes the upper lid slightly (~0..0.18).
    const gazeDownFollow = input.gazePitch !== undefined && input.gazePitch < 0
      ? clamp01((-input.gazePitch) / 0.65) * 0.18
      : 0;
    const combinedBlink = Math.max(blinkTarget, clamp01(input.externalBlink ?? 0), gazeDownFollow);
    this.values.blink = damp(this.values.blink, combinedBlink, 32, dt);

    // 2. JawOpen: smooth lip-flap synced to speech amplitude or active talking state.
    const rawJaw = clamp01(input.jaw);
    const speechPulse = input.speaking && rawJaw < 0.05
      ? 0.22 + 0.16 * Math.sin(now * 0.017) * Math.sin(now * 0.017)
      : rawJaw;
    const jawTarget = input.speaking || rawJaw > 0.01 ? clamp01(speechPulse * 0.85) : 0;
    const jawRate = jawTarget > this.values.jawOpen ? 18 : 11;
    this.values.jawOpen = damp(this.values.jawOpen, jawTarget, jawRate, dt);

    // 3. Smile, cheekRaise, eyeSquint & brows: warm and natural, zero springs.
    const emotion = (input.emotion || "neutral").toLowerCase();
    const clip = (input.clipName || "").toLowerCase();
    const laughing = /laugh|chuckle|cheer|celebrate/.test(clip);
    const happy = emotion === "happy" || emotion === "excited" || emotion === "warm" || emotion === "playful";
    const surprised = emotion === "surprised" || emotion === "curious" || emotion === "amazed";
    const sadOrAngry = emotion === "sad" || emotion === "angry" || emotion === "frustrated";
    const angry = emotion === "angry" || emotion === "frustrated";
    const greeting = input.context === "greet" || input.context === "dance";

    let smileTarget = 0.1;
    let cheekTarget = 0.04;
    let squintTarget = 0.03;
    let browUpTarget = 0;
    let browDownTarget = 0;

    if (laughing) {
      smileTarget = 0.88;
      cheekTarget = 0.78;
      squintTarget = 0.55;
      browUpTarget = 0.12;
    } else if (happy) {
      smileTarget = 0.68;
      cheekTarget = 0.52;
      squintTarget = 0.36;
      browUpTarget = emotion === "excited" ? 0.24 : 0.1;
    } else if (greeting) {
      smileTarget = 0.48;
      cheekTarget = 0.34;
      squintTarget = 0.22;
      browUpTarget = 0.18;
    } else if (surprised) {
      smileTarget = 0.12;
      cheekTarget = 0.05;
      squintTarget = 0;
      browUpTarget = 0.55;
    } else if (sadOrAngry) {
      smileTarget = 0;
      cheekTarget = 0;
      squintTarget = angry ? 0.22 : 0;
      browDownTarget = angry ? 0.55 : 0.22;
    } else if (input.speaking) {
      // Gentle warmth while speaking so the jaw doesn't fight a wide grin.
      smileTarget = 0.2;
      cheekTarget = 0.12;
      squintTarget = 0.08;
      browUpTarget = 0.08;
    }

    // Looking upward gently raises the brows slightly.
    if (input.gazePitch !== undefined && input.gazePitch > 0.08) {
      browUpTarget = Math.max(browUpTarget, clamp01((input.gazePitch - 0.08) / 0.5) * 0.28);
    }

    this.values.smile = damp(this.values.smile, smileTarget, 4.5, dt);
    this.values.cheekRaise = damp(this.values.cheekRaise, cheekTarget, 4.5, dt);
    this.values.eyeSquint = damp(this.values.eyeSquint, squintTarget, 4.5, dt);
    this.values.browUp = damp(this.values.browUp, browUpTarget, 4.5, dt);
    this.values.browDown = damp(this.values.browDown, browDownTarget, 4.5, dt);

    return { ...this.values };
  }
}

/** Apply computed morph weights to every skinned mesh on a character model. */
export function applyMorphValues(model: Group, values: MorphValues): boolean {
  let applied = false;
  model.traverse((object) => {
    if (!(object instanceof Mesh) || !object.morphTargetDictionary || !object.morphTargetInfluences) return;
    const dict = object.morphTargetDictionary;
    const influences = object.morphTargetInfluences;
    const hasCombinedBlink = Object.keys(dict).some((n) => /^(blink|eyeclose)$/i.test(n));
    for (const [name, index] of Object.entries(dict)) {
      if (/^(blink|eyeclose)$/i.test(name)) {
        influences[index] = values.blink;
        applied = true;
      } else if (/^blink[lr]$/i.test(name)) {
        // Avoid double-closing when a combined "blink" target is already driven.
        influences[index] = hasCombinedBlink ? 0 : values.blink;
        applied = true;
      } else if (/blink/i.test(name)) {
        influences[index] = values.blink;
        applied = true;
      } else if (/^(jawopen|mouthopen)$/i.test(name) || /viseme|jaw/i.test(name)) {
        influences[index] = values.jawOpen;
        applied = true;
      } else if (/smile/i.test(name)) {
        influences[index] = values.smile;
        applied = true;
      } else if (/cheek/i.test(name)) {
        influences[index] = values.cheekRaise;
        applied = true;
      } else if (/squint/i.test(name)) {
        influences[index] = values.eyeSquint ?? 0;
        applied = true;
      } else if (/browup/i.test(name)) {
        influences[index] = values.browUp ?? 0;
        applied = true;
      } else if (/browdown/i.test(name)) {
        influences[index] = values.browDown ?? 0;
        applied = true;
      }
    }
  });
  return applied;
}
