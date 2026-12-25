/**
 * Context-aware behaviour for the Cream Knit companion: picks which of the
 * model's real clips plays, from what he is doing (appearing, idle, listening,
 * talking, reacting, dancing to music, walking).
 *
 * Rules that keep him natural:
 *  - Calm idle is Idle_9 (relaxed standing, arms down). Idle_15 is NOT an idle
 *    here: on this rig it raises a hand beside the head and waves it, which is
 *    the "waving like he's sweating" look. It stays resolvable by name.
 *  - Reactions, greetings and gestures are one-shots that play once and ease back.
 *  - Face / articulation "study" and "test" clips and travelling locomotion are
 *    never picked at random.
 *  - Variety is deterministic per appearance (seeded), never twitchy: a clip
 *    holds for its own length before the next choice.
 */
import { buildClipIndex, findClip, type ClipIndex } from "./clip-resolve";

export type BehaviorContext = "greet" | "idle" | "listen" | "talk" | "dance" | "react" | "move" | "perform";

export type BehaviorInput = {
  nowMs: number;
  /** Logical clip from the motion layer: Idle_9, Listening_Gesture, Talk_with_Hands_Open, Walking, ... */
  logicalClip: string;
  emotion: string;
  gesture: string;
  speaking: boolean;
  moving: boolean;
  musicPlaying: boolean;
  /** Gesture beats playing now (performance track). */
  beatGestures: readonly string[];
  /** Legacy page action (idle, listening, talking, dance, wave, ...). */
  legacyAction: string;
  /** Directive clip kind (idle, think, listen, talk, sad, ...), when known. */
  directiveClip?: string;
};

export type BehaviorChoice = {
  name: string;
  loop: boolean;
  fade: number;
  context: BehaviorContext;
  /** Optional playback speed multiplier (e.g. calmer idle on Sophia's listening clip). */
  speed?: number;
};

/** Girl Performance Rig v7 (Sophia) clip queries. Travelling clips 02 and 03 are excluded. */
export const SOPHIA_CLIPS_MAP = {
  conversation: "01 Conversation | gesture and silent mouth acting",
  walkTraveling: "02 Casual walk | traveling",
  walkTurnAround: "03 Walk and turn around",
  jazzTurn: "04 Graceful jazz turn",
  listening: "05 Listening | gaze and nod",
  walkInPlace: "06 Casual walk | in place",
  softLaugh: "07 Soft laugh | cheeks and shoulders",
} as const;

export const SOPHIA_EXCLUDED_CLIPS = new Set<string>([
  SOPHIA_CLIPS_MAP.walkTraveling,
  SOPHIA_CLIPS_MAP.walkTurnAround,
]);

/**
 * Clips that must never enter a random rotation: face / articulation studies and
 * tests, travelling walks and walk turns, "Walk away and turn back", and the
 * gymnastics palm balance. The one articulation clip that is a natural gesture,
 * "Hand articulation - index point and release", is allowed as a point.
 */
export const EXCLUDED_FROM_ROTATION = /(study|test|articulation|walk|gymnastics|palm[ _-]?balance)/i;

/** Greeting rotation, one per appearance. The blown kiss is a rare extra. */
export const GREETING_ROTATION = ["Wave_One_Hand", "Big_Wave_Hello", "Gentlemans_Bow", 'Speech - "Hello, nice to meet you!"'] as const;
export const RARE_GREETING = "Greeting - blown kiss";
/** Chance of the blown kiss on an appearance. */
const KISS_CHANCE = 0.08;

const POINT_RELEASE = /index point and release/i;
/** Point gestures: ahead, left, right, and the index point and release. */
export const POINT_CLIPS = ["Index point — Ahead", "Index point - Left", "Index point-Right", "Hand articulation - index point and release"] as const;

/**
 * Step turns and the full circle, checked on cream-knit.glb: only the full
 * circle ends facing forward again (hips yaw 0 deg at the end). The 90 degree
 * turns end at -90 / +90 deg and the 180 degree turn ends at 180 deg, so they
 * are skipped: played in place he would stay turned away from the viewer.
 */
export const FORWARD_ENDING_TURNS = ["Stepping full circle — 360 degrees left"] as const;
export const SKIPPED_TURNS = ["Step turn - 90 degrees right", "Step turn - 90 degrees left", "Step turn — 180 degrees right"] as const;

let appearances = 0;
const greetingStart = Math.floor(Math.random() * GREETING_ROTATION.length);
/**
 * Seed for one appearance: the clock mixed with a session counter, so each time
 * the companion appears the greeting (and the rest of the variety) moves on.
 */
export function nextAppearanceSeed(nowMs = Date.now()) {
  appearances += 1;
  let h = (Math.floor(nowMs) >>> 0) ^ Math.imul(appearances, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Clips where a raised hand is the point (waves, cheers, dances, jumps).
 * The presence test lets hands go above the head only while one of these plays.
 */
export const RAISED_HAND_CLIPS = /(wave|kiss|cheer|victory|dance|groove|jump|hop|jumping_jacks|arm_circle|indoor_swing|gymnastics|idle_?15)/i;

/** Locomotion the motion layer drives itself; these keep their own stride handling. */
const TRAVEL_CLIPS = /^(casual_walk|walk_backward|excited_walk_m|walking|running)$/i;

const FADE = 0.5;
const FADE_QUICK = 0.45;

type Slot = { name: string; untilMs: number; context: BehaviorContext; loop: boolean };

export class AvatarBehavior {
  private readonly index: ClipIndex;
  private readonly rich: boolean;
  private readonly girl: boolean;
  private born = false;
  private seed: number;
  private oneShot: Slot | null = null;
  private greeted = false;
  private lastContext: BehaviorContext | null = null;
  private held: Slot | null = null;
  private lastReactionKey = "";
  private ambientAtMs = 0;
  private talkCount = 0;
  private ambientCount = 0;
  private danceCount = 0;
  private wasMusic = false;
  private musicStoppedAtMs = -Infinity;
  private lastDance: string | null = null;
  context: BehaviorContext = "idle";
  /** Clip durations in seconds, filled by the runtime. */
  readonly durations = new Map<string, number>();

  /** Which greeting this appearance uses (index into GREETING_ROTATION). */
  private readonly greetingSlot: number;
  private readonly kiss: boolean;

  /**
   * `seed` fixes all variety (tests). Without it each appearance gets its own
   * seed from the clock and a session counter.
   */
  constructor(available: readonly string[], seed?: number) {
    this.index = buildClipIndex(available);
    this.seed = (seed ?? nextAppearanceSeed()) >>> 0;
    // Unseeded appearances step through the greeting list in order, starting at a
    // point set by the clock; a seeded one (tests) draws its slot.
    this.greetingSlot = seed === undefined
      ? (greetingStart + appearances - 1) % GREETING_ROTATION.length
      : Math.floor(this.random() * GREETING_ROTATION.length);
    this.kiss = this.random() < KISS_CHANCE;
    // The full Cream Knit set (Oscar) or Girl Performance Rig v7 (Sophia).
    this.rich = this.has("Idle_15") && this.has("Talk_with_Left_Hand_Raised") && this.has("Big_Wave_Hello");
    this.girl = !this.rich
      && this.has(SOPHIA_CLIPS_MAP.conversation)
      && this.has(SOPHIA_CLIPS_MAP.listening)
      && this.has(SOPHIA_CLIPS_MAP.softLaugh);
  }

  get enabled() {
    return this.rich || this.girl;
  }

  get profile(): "oscar" | "sophia" | "legacy" {
    return this.rich ? "oscar" : this.girl ? "sophia" : "legacy";
  }

  has(query: string) {
    return findClip(this.index, query) !== null;
  }

  clip(query: string) {
    return findClip(this.index, query);
  }

  private random() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private pick(queries: readonly string[], avoid?: string | null) {
    const found = queries
      .map((query) => findClip(this.index, query))
      .filter((name): name is string => !!name && (!EXCLUDED_FROM_ROTATION.test(name) || POINT_RELEASE.test(name)));
    if (found.length === 0) return null;
    const pool = found.length > 1 && avoid ? found.filter((name) => name !== avoid) : found;
    return pool[Math.floor(this.random() * pool.length)] ?? found[0]!;
  }

  private durationMs(name: string) {
    return Math.max(800, (this.durations.get(name) ?? 2.5) * 1000);
  }

  private startOneShot(name: string | null, nowMs: number, context: BehaviorContext) {
    if (!name) return;
    this.oneShot = { name, untilMs: nowMs + this.durationMs(name), context, loop: false };
    this.held = null;
  }

  choose(input: BehaviorInput, fallback: (logical: string) => string): BehaviorChoice {
    if (this.girl) return this.chooseGirl(input, fallback);
    const now = input.nowMs;
    if (!this.born) {
      this.born = true;
      this.ambientAtMs = now + 22_000 + this.random() * 14_000;
    }

    if (input.moving) {
      this.oneShot = null;
      this.held = null;
      this.context = "move";
      this.lastContext = "move";
      return { name: fallback(input.logicalClip), loop: true, fade: FADE_QUICK, context: "move" };
    }

    // Greeting when he appears.
    if (!this.greeted) {
      this.greeted = true;
      const greet = this.kiss ? RARE_GREETING : GREETING_ROTATION[this.greetingSlot]!;
      this.startOneShot(this.clip(greet) ?? this.clip("Wave_One_Hand") ?? this.clip("Big_Wave_Hello"), now, "greet");
      this.lastReactionKey = this.reactionKey(input);
    }

    // Music just stopped: one happy send-off, then back to calm.
    if (this.wasMusic && !input.musicPlaying) this.musicStoppedAtMs = now;
    this.wasMusic = input.musicPlaying;

    const dancing = !input.speaking && (input.musicPlaying || input.logicalClip === "Shake_It_Off_Dance" || input.legacyAction === "dance");
    const thinking = input.emotion === "thinking" || input.directiveClip === "think" || input.legacyAction === "thinking";
    const talking = !dancing && (input.speaking || input.logicalClip === "Talk_with_Hands_Open");
    // Thinking keeps the calm Idle_9 base so the procedural hand-to-chin pose is not fighting a clip.
    const listening = !dancing && !talking && !thinking && (
      input.logicalClip === "Listening_Gesture"
      || input.legacyAction === "listening"
    );

    // Reactions to emotion / gesture changes and performance-track beats.
    const key = this.reactionKey(input);
    if (key !== this.lastReactionKey) {
      this.lastReactionKey = key;
      const reaction = dancing ? null : this.reactionFor(input);
      if (reaction && this.oneShot?.context !== "greet") this.startOneShot(reaction, now, "react");
    }

    const performed = input.logicalClip === "Regular_Jump" ? this.clip("Regular_Jump")
      : input.logicalClip === "happy_jump_m" ? this.clip("happy_jump_m")
      : input.logicalClip === "Wave_One_Hand" ? this.clip("Wave_One_Hand")
      : null;
    if (!dancing && performed && this.oneShot?.name !== performed && this.held?.name !== performed) {
      this.startOneShot(performed, now, "perform");
    }

    if (this.oneShot && now < this.oneShot.untilMs) {
      this.context = this.oneShot.context;
      return { name: this.oneShot.name, loop: false, fade: FADE, context: this.oneShot.context };
    }
    if (this.oneShot) {
      this.oneShot = null;
      this.held = null;
    }

    if (!dancing && !talking && now - this.musicStoppedAtMs < 1500 && this.oneShot === null && this.musicStoppedAtMs > 0) {
      this.musicStoppedAtMs = -Infinity;
      const sendOff = this.pick(["Victory_Fist_Pump", "Cheer_with_One_Hand_Up", "happy_jump_m"]);
      if (sendOff) {
        this.startOneShot(sendOff, now, "react");
        this.context = "react";
        return { name: sendOff, loop: false, fade: FADE, context: "react" };
      }
    }

    const context: BehaviorContext = dancing ? "dance" : talking ? "talk" : listening ? "listen" : "idle";
    if (context !== this.lastContext) {
      this.held = null;
      if (context === "talk") this.talkCount = 0;
    }
    this.lastContext = context;
    this.context = context;

    if (this.held && this.held.context === context && now < this.held.untilMs) {
      return { name: this.held.name, loop: this.held.loop, fade: FADE, context };
    }

    let name: string | null = null;
    let holdMs = 6000;
    let loop = true;
    if (context === "dance") {
      this.danceCount += 1;
      // Grooves first; every fourth change a bigger move (shuffle, swing, jumping jacks).
      const groove = ["Hip_Hop_Dance", "Hip_Hop_Dance_2", "Hip_Hop_Dance_3", "Hip_Hop_Dance_4", "Dance - high-knee groove", "Dance - overhead arm groove"];
      const big = ["Arm_Circle_Shuffle", "Indoor_Swing", "jumping_jacks", "Hop_with_Arms_Raised"];
      name = this.pick(this.danceCount % 4 === 0 ? big : groove, this.held?.name ?? this.lastDance);
      if (name) this.lastDance = name;
      holdMs = name ? this.durationMs(name) * (name === this.clip("jumping_jacks") ? 6 : 2) : 6000;
    } else if (context === "talk") {
      this.talkCount += 1;
      const roll = this.random();
      const query = this.talkCount <= 1 || roll < 0.45 ? "Talk_with_Hands_Open"
        : roll < 0.68 ? "Talk_with_Left_Hand_Raised"
        : roll < 0.8 ? "Acting - affirmative double nod"
        : roll < 0.86 ? 'Speech - "Hello, nice to meet you!"'
        : roll < 0.93 ? "Discuss_While_Moving"
        : roll < 0.97 ? "Checkout_Gesture"
        : "point";
      // Now and then he points while explaining (ahead, left, right, or point and release).
      name = query === "point"
        ? this.pick(POINT_CLIPS) ?? this.clip("Talk_with_Hands_Open")
        : this.clip(query) ?? this.clip("Talk_with_Hands_Open");
      holdMs = name ? Math.max(4000, this.durationMs(name) * 2) : 5000;
    } else if (context === "listen") {
      const roll = this.random();
      const query = this.held === null && this.talkCount === 0 && roll < 0.7 ? "Listening_Gesture"
        : roll < 0.6 ? "Listening_Gesture"
        : roll < 0.78 ? "Acting - puzzled head tilt"
        : roll < 0.92 ? "Acting - pensive downward glance"
        : "Acting - affirmative double nod";
      name = this.clip(query) ?? this.clip("Listening_Gesture");
      holdMs = name ? (query === "Listening_Gesture" ? this.durationMs(name) : Math.max(3000, this.durationMs(name) * 1.5)) : 6000;
    } else {
      if (thinking) {
        name = this.clip("Idle_9");
        holdMs = 60_000;
      } else if (now >= this.ambientAtMs) {
        this.ambientAtMs = now + 26_000 + this.random() * 18_000;
        this.ambientCount += 1;
        // Idle_15 waves a hand beside the head, so it is only an occasional one-shot, never a loop.
        const calmAmbient = ["Acting - slow exhale", "Acting - pensive downward glance", "Look_Around_Dumbfounded", "Confused_Scratch", "Acting - low squat gesture"];
        // Rare one-shots: Idle_15 every fifth ambient, the full circle (ends facing
        // forward) every seventh. Never a loop.
        const ambient = this.ambientCount % 5 === 0 ? this.clip("Idle_15")
          : this.ambientCount % 7 === 0 ? this.pick(FORWARD_ENDING_TURNS)
          : this.pick(calmAmbient);
        if (ambient) {
          this.startOneShot(ambient, now, "idle");
          this.context = "idle";
          return { name: ambient, loop: false, fade: FADE, context: "idle" };
        }
      }
      if (!thinking) name = this.clip("Idle_9");
      holdMs = 60_000;
    }
    if (!name) name = fallback(input.logicalClip);
    this.held = { name, untilMs: now + holdMs, context, loop };
    return { name, loop, fade: FADE, context };
  }


  /** Context-aware behaviour for Sophia (Girl Performance Rig v7, 7 clips). */
  private chooseGirl(input: BehaviorInput, fallback: (logical: string) => string): BehaviorChoice {
    const now = input.nowMs;
    const listeningClip = this.clip(SOPHIA_CLIPS_MAP.listening) ?? fallback(input.logicalClip);
    const talkClip = this.clip(SOPHIA_CLIPS_MAP.conversation) ?? listeningClip;
    const laughClip = this.clip(SOPHIA_CLIPS_MAP.softLaugh) ?? listeningClip;
    const danceClip = this.clip(SOPHIA_CLIPS_MAP.jazzTurn) ?? laughClip;
    const walkInPlaceClip = this.clip(SOPHIA_CLIPS_MAP.walkInPlace) ?? listeningClip;

    if (!this.born) {
      this.born = true;
      this.ambientAtMs = now + 28_000 + this.random() * 16_000;
    }

    // Never pick travelling clips 02 or 03; play 06 in place so she always stays centred.
    if (input.moving) {
      this.oneShot = null;
      this.held = null;
      this.context = "move";
      this.lastContext = "move";
      return { name: walkInPlaceClip, loop: true, fade: FADE_QUICK, context: "move", speed: 1 };
    }

    // Warm greeting on first appearance.
    if (!this.greeted) {
      this.greeted = true;
      this.startOneShot(laughClip, now, "greet");
      this.lastReactionKey = this.reactionKey(input);
    }

    const dancing = !input.speaking && (input.musicPlaying || input.logicalClip === "Shake_It_Off_Dance" || input.legacyAction === "dance");
    const talking = !dancing && (input.speaking || input.logicalClip === "Talk_with_Hands_Open" || input.directiveClip === "talk");
    const listening = !dancing && !talking && (
      input.logicalClip === "Listening_Gesture"
      || input.directiveClip === "listen"
      || input.legacyAction === "listening"
    );

    const key = this.reactionKey(input);
    if (key !== this.lastReactionKey) {
      this.lastReactionKey = key;
      const beats = new Set(input.beatGestures);
      const happyReaction = !dancing && (
        beats.has("laugh") || beats.has("chuckle") || beats.has("celebrate") || beats.has("cheer")
        || input.gesture === "wave" || beats.has("wave")
        || (input.emotion === "happy" && !input.speaking)
        || input.emotion === "excited"
      );
      if (happyReaction && this.oneShot?.context !== "greet") {
        this.startOneShot(laughClip, now, "react");
      }
    }

    if (this.oneShot && now < this.oneShot.untilMs) {
      this.context = this.oneShot.context;
      return { name: this.oneShot.name, loop: false, fade: FADE, context: this.oneShot.context, speed: 1 };
    }
    if (this.oneShot) {
      this.oneShot = null;
      this.held = null;
    }

    const context: BehaviorContext = dancing ? "dance" : talking ? "talk" : listening ? "listen" : "idle";
    if (context !== this.lastContext) this.held = null;
    this.lastContext = context;
    this.context = context;

    if (context === "dance") {
      return { name: danceClip, loop: true, fade: FADE, context: "dance", speed: 1 };
    }
    if (context === "talk") {
      return { name: talkClip, loop: true, fade: FADE, context: "talk", speed: 1 };
    }
    if (context === "listen") {
      return { name: listeningClip, loop: true, fade: FADE, context: "listen", speed: 0.9 };
    }

    // Rare ambient: occasional in-place casual walk one-shot, then ease back to calm rest.
    if (now >= this.ambientAtMs) {
      this.ambientAtMs = now + 30_000 + this.random() * 18_000;
      this.startOneShot(walkInPlaceClip, now, "idle");
      this.context = "idle";
      return { name: walkInPlaceClip, loop: false, fade: FADE, context: "idle", speed: 0.85 };
    }

    // Calm rest: slowed 05 Listening (gaze and nod) with procedural breath & blink morph.
    return { name: listeningClip, loop: true, fade: FADE, context: "idle", speed: 0.65 };
  }

  private reactionKey(input: BehaviorInput) {
    return `${input.emotion}|${input.gesture}|${input.logicalClip}|${input.beatGestures.join(",")}`;
  }

  private reactionFor(input: BehaviorInput): string | null {
    const beats = new Set(input.beatGestures);
    const gesture = input.gesture;
    if (gesture === "shrug" || beats.has("shrug")) return this.clip("Shrug");
    if (gesture === "wave" || beats.has("wave")) return this.clip("Wave_One_Hand") ?? this.clip("Big_Wave_Hello");
    if (gesture === "point" || beats.has("point")) return this.pick(POINT_CLIPS) ?? this.clip("Index point - Ahead");
    if (beats.has("celebrate") || beats.has("cheer")) return this.pick(["Victory_Fist_Pump", "Cheer_with_One_Hand_Up", "Hop_with_Arms_Raised"]);
    if (beats.has("angry") || beats.has("frustrated") || input.emotion === "angry" || input.emotion === "frustrated") return this.clip("Angry_Stomp");
    if (beats.has("laugh") || beats.has("chuckle")) return this.clip("Acting - quiet chuckle");
    if (beats.has("surprise") || beats.has("surprised")) return this.clip("Acting - surprised recoil");
    if (input.emotion === "sad" || input.logicalClip === "Depressed_Full_Turn_Left") return this.clip("Acting - dejected turn");
    if (gesture === "nod" || beats.has("nod")) return this.clip("Acting - affirmative double nod");
    if (gesture === "shake" || beats.has("shake")) return this.clip("Acting - quiet disagreement");
    if (input.emotion === "happy" && !input.speaking && gesture === "none" && beats.size === 0 && input.logicalClip === "Idle_9") {
      return this.clip("Acting - quiet chuckle");
    }
    return null;
  }
}

/** True when a raised hand is expected for this clip (greeting waves, dances, cheers). */
export function clipAllowsRaisedHands(name: string) {
  return RAISED_HAND_CLIPS.test(name.replace(/[^a-z0-9]+/gi, "_"));
}

/** True for clips the motion layer uses as travelling locomotion. */
export function isTravelClip(name: string) {
  return TRAVEL_CLIPS.test(name);
}
