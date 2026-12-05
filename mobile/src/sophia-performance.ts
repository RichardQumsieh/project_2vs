/**
 * Sophia's timed performance for one reply: a gesture track and camera cues.
 * The server may send `performance: { gestures, camera }`; anything missing or
 * invalid falls back to tasteful automatic picks from the reply text, so old
 * servers and model replies without a track still get a full performance.
 */
import { CAMERA_MOVES, planShots, type CameraMove, type CameraShot } from "./camera-director";
import { cueTimeMs, type SpeechTimeline } from "./speech-timing";

export const PERFORMANCE_GESTURES = [
  "wave", "point", "shrug", "nod", "shake", "open-palms", "think", "celebrate", "lean-in", "count",
] as const;
export type PerformanceGesture = (typeof PERFORMANCE_GESTURES)[number];

export type GestureCue = {
  atWord?: number;
  atMs?: number;
  gesture: PerformanceGesture;
  intensity: number;
  durationMs: number;
  /** count only: how many fingers she ticks off (1–5). */
  count?: number;
};

export type CameraCue = {
  atWord?: number;
  atMs?: number;
  move: Exclude<CameraMove, "hold">;
  intensity: number;
  durationMs?: number;
  direction?: 1 | -1;
};

/** A gesture placed on the speech clock. */
export type GestureBeat = {
  gesture: PerformanceGesture;
  startMs: number;
  durationMs: number;
  intensity: number;
  count: number;
};

export const GESTURE_DURATION: Record<PerformanceGesture, number> = {
  wave: 1800,
  point: 1300,
  shrug: 1200,
  nod: 900,
  shake: 1000,
  "open-palms": 1600,
  think: 2000,
  celebrate: 1500,
  "lean-in": 1800,
  count: 1800,
};

const GESTURE_ALIASES: Record<string, PerformanceGesture> = {
  "count-on-fingers": "count",
  counting: "count",
  "open-hands": "open-palms",
  palms: "open-palms",
  explain: "open-palms",
  thinking: "think",
  ponder: "think",
  cheer: "celebrate",
  yay: "celebrate",
  lean: "lean-in",
  "lean-forward": "lean-in",
  yes: "nod",
  no: "shake",
  hello: "wave",
  hi: "wave",
};

const CAMERA_ALIASES: Record<string, CameraCue["move"]> = {
  whip: "whip-pan",
  "whip-pan": "whip-pan",
  "zoom-in": "push-in",
  zoom: "push-in",
  push: "push-in",
  "zoom-out": "pull-out",
  pull: "pull-out",
  roll: "dutch",
  tilt: "dutch",
  "dutch-tilt": "dutch",
  truck: "dolly",
  track: "dolly",
  arc: "orbit",
  "swipe-left": "swipe",
  "swipe-right": "swipe",
};

const MAX_GESTURES = 12;
const MAX_CAMERA = 6;

/** "openPalms", "open_palms" and "Open Palms" all become "open-palms". */
function camelSlug(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
}

export function gestureName(value: unknown): PerformanceGesture | null {
  const name = camelSlug(value);
  if ((PERFORMANCE_GESTURES as readonly string[]).includes(name)) return name as PerformanceGesture;
  return GESTURE_ALIASES[name] ?? null;
}

export function cameraMoveName(value: unknown): CameraCue["move"] | null {
  const name = camelSlug(value);
  if (name !== "hold" && (CAMERA_MOVES as readonly string[]).includes(name)) return name as CameraCue["move"];
  return CAMERA_ALIASES[name] ?? null;
}

function num(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function timing(record: Record<string, unknown>) {
  const atWord = num(record.atWord ?? record.word);
  const atMs = num(record.atMs ?? record.ms);
  if (atWord !== undefined) return { atWord: clamp(Math.round(atWord), 0, 400) };
  if (atMs !== undefined) return { atMs: clamp(Math.round(atMs), 0, 60_000) };
  return null;
}

/** Validates a model gesture track. Unknown gestures and untimed entries are dropped. */
export function parseGestureTrack(value: unknown): GestureCue[] {
  if (!Array.isArray(value)) return [];
  const cues: GestureCue[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const gesture = gestureName(record.gesture ?? record.kind ?? record.name);
    const at = timing(record);
    if (!gesture || !at) continue;
    const intensity = clamp(num(record.intensity) ?? 0.65, 0, 1);
    const durationMs = clamp(num(record.durationMs) ?? GESTURE_DURATION[gesture], 400, 4000);
    const cue: GestureCue = { ...at, gesture, intensity, durationMs };
    if (gesture === "count") cue.count = clamp(Math.round(num(record.count) ?? 3), 1, 5);
    cues.push(cue);
    if (cues.length >= MAX_GESTURES) break;
  }
  return cues;
}

/** Validates model camera cues. */
export function parseCameraCues(value: unknown): CameraCue[] {
  if (!Array.isArray(value)) return [];
  const cues: CameraCue[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const raw = record.move ?? record.shot ?? record.kind;
    const move = cameraMoveName(raw);
    if (!move) continue;
    const at = timing(record) ?? { atWord: 0 };
    const cue: CameraCue = { ...at, move, intensity: clamp(num(record.intensity) ?? 0.6, 0, 1) };
    const durationMs = num(record.durationMs);
    if (durationMs !== undefined) cue.durationMs = clamp(durationMs, 300, 6000);
    const direction = num(record.direction);
    if (direction !== undefined) cue.direction = direction < 0 ? -1 : 1;
    else if (typeof raw === "string" && /left/i.test(raw)) cue.direction = -1;
    cues.push(cue);
    if (cues.length >= MAX_CAMERA) break;
  }
  return cues;
}

/** Reads `performance` (or loose top-level `gestures` / `camera`) from a turn reply. */
export function parsePerformance(turn: unknown): { gestures: GestureCue[]; camera: CameraCue[] } {
  if (!turn || typeof turn !== "object") return { gestures: [], camera: [] };
  const record = turn as Record<string, unknown>;
  const performance = record.performance && typeof record.performance === "object" && !Array.isArray(record.performance)
    ? record.performance as Record<string, unknown>
    : record;
  return { gestures: parseGestureTrack(performance.gestures), camera: parseCameraCues(performance.camera) };
}

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");

const GREETING = /^(hi|hello|hey|welcome|hiya|greetings|مرحبا|أهلا|اهلا|هلا)$/;
const AGREE = /^(yes|yeah|yep|exactly|absolutely|definitely|right|sure|correct|agreed|نعم|اكيد|أكيد)$/;
const DISAGREE = /^(no|nope|never|لا)$/;
const UNSURE = /^(maybe|perhaps|depends|possibly|might|unsure|ربما)$/;
const THINK = /^(think|thinking|consider|imagine|wonder|hmm|hmmm|curious|ponder|let's see)$/;
const CELEBRATE = /^(congrats|congratulations|amazing|awesome|fantastic|wonderful|great|brilliant|yay|woohoo|love|excited|مبروك|رائع)$/;
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, one: 1, two: 2, three: 3, four: 4, five: 5, firstly: 1, secondly: 2, thirdly: 3 };

/** Picks gestures on key phrases when the model sent none. Restrained: one beat every ~2 s at most. */
export function autoGestureTrack(timeline: SpeechTimeline, emotion = "neutral"): GestureCue[] {
  const words = timeline.words;
  const picks: GestureCue[] = [];
  const add = (atWord: number, gesture: PerformanceGesture, intensity: number, extra: Partial<GestureCue> = {}) => {
    picks.push({ atWord, gesture, intensity, durationMs: GESTURE_DURATION[gesture], ...extra });
  };
  let counted = 0;
  let pointed = false;
  for (let index = 0; index < words.length; index += 1) {
    const raw = words[index].text;
    const word = bare(raw);
    const twoWords = `${word} ${bare(words[index + 1]?.text ?? "")}`;
    if (index < 3 && GREETING.test(word)) add(index, "wave", 0.75);
    else if ((ORDINAL[word] && (/[,:]$/.test(raw) || /^(first|second|third|fourth|fifth|firstly|secondly|thirdly)$/.test(word))) || /^\d[.)]$/.test(raw)) {
      const named = ORDINAL[word] ?? Number.parseInt(raw, 10);
      counted = Math.min(5, Number.isFinite(named) ? Math.max(counted + 1, named) : counted + 1);
      add(index, "count", 0.7, { count: counted });
    } else if (AGREE.test(word) && index < 4) add(index, "nod", 0.6);
    else if (DISAGREE.test(word) && index < 6) add(index, "shake", 0.55);
    else if (UNSURE.test(word) || twoWords === "not sure" || twoWords === "it depends") add(index, "shrug", 0.55);
    else if (THINK.test(word)) add(index, "think", 0.55);
    else if (CELEBRATE.test(word) && (emotion === "happy" || /!/.test(raw))) add(index, "celebrate", 0.7);
    else if (!pointed && (word === "you" || word === "your") && words[index].emphasis) {
      pointed = true;
      add(index, "point", 0.45);
    }
  }
  // A closing question leans in towards them.
  let lastQuestion = -1;
  for (let index = words.length - 1; index >= 0; index -= 1) {
    if (/\?["')]*$/.test(words[index].text)) {
      lastQuestion = index;
      break;
    }
  }
  if (lastQuestion >= 0) {
    let start = lastQuestion;
    while (start > 0 && !/[.!?]["')]*$/.test(words[start - 1].text)) start -= 1;
    add(start, "lean-in", 0.5);
  }
  // A longer explanation with nothing else gets open palms on its first stressed word.
  if (picks.length === 0 && words.length >= 8) {
    const stressed = words.findIndex((word) => word.emphasis);
    add(Math.max(0, stressed), "open-palms", 0.5);
  }
  return thin(picks, timeline, 1900).slice(0, 8);
}

function thin(cues: GestureCue[], timeline: SpeechTimeline, gapMs: number) {
  const sorted = [...cues].sort((a, b) => cueTimeMs(timeline, a) - cueTimeMs(timeline, b));
  const kept: GestureCue[] = [];
  let last = -Infinity;
  for (const cue of sorted) {
    const at = cueTimeMs(timeline, cue);
    if (at - last < gapMs) continue;
    kept.push(cue);
    last = at;
  }
  return kept;
}

/** Puts gesture cues on the clock: sorted, never two at once, nothing long after she stops. */
export function scheduleGestures(cues: readonly GestureCue[], timeline: SpeechTimeline): GestureBeat[] {
  const beats: GestureBeat[] = [];
  let free = 0;
  const sorted = [...cues].sort((a, b) => cueTimeMs(timeline, a) - cueTimeMs(timeline, b));
  for (const cue of sorted) {
    const startMs = Math.max(cueTimeMs(timeline, cue), free);
    if (startMs > timeline.totalMs + 800) break;
    beats.push({ gesture: cue.gesture, startMs, durationMs: cue.durationMs, intensity: cue.intensity, count: cue.count ?? 1 });
    free = startMs + cue.durationMs * 0.85 + 120;
    if (beats.length >= MAX_GESTURES) break;
  }
  return beats;
}

const SERIOUS = /\b(important|seriously|careful|remember|must|need to|warning|privacy|secure|encrypted|honest(ly)?)\b/i;
const SHIFT = /\b(anyway|moving on|next up|on another note|by the way|switching)\b/i;

/** Tasteful shots by emotion when the model asked for none. At most two moves per reply. */
export function autoCameraCues(timeline: SpeechTimeline, emotion = "neutral", gestures: readonly GestureCue[] = []): CameraCue[] {
  const text = timeline.text;
  const words = timeline.words;
  if (words.length < 3) return [];
  const cues: CameraCue[] = [];
  const excited = (emotion === "happy" && /!/.test(text)) || gestures.some((cue) => cue.gesture === "celebrate");
  if (excited) cues.push({ atWord: 0, move: "whip-pan", intensity: 0.7, direction: words.length % 2 ? 1 : -1 });
  const seriousWord = words.findIndex((word) => SERIOUS.test(word.text));
  if (seriousWord >= 0 || emotion === "sad") {
    cues.push({ atWord: Math.max(0, seriousWord), move: "push-in", intensity: emotion === "sad" ? 0.45 : 0.6 });
  } else if (emotion === "thinking" || emotion === "curious") {
    cues.push({ atWord: Math.min(words.length - 1, 2), move: "orbit", intensity: 0.45, direction: -1 });
  } else if (emotion === "calm") {
    cues.push({ atWord: 0, move: "pull-out", intensity: 0.4 });
  } else if (!excited && emotion === "happy") {
    cues.push({ atWord: 1, move: "dutch", intensity: 0.4, direction: 1 });
  }
  const shift = words.findIndex((word, index) => SHIFT.test(`${word.text} ${words[index + 1]?.text ?? ""}`));
  if (shift > 0) cues.push({ atWord: shift, move: "swipe", intensity: 0.55, direction: 1 });
  if (cues.length === 0 && words.length > 26) {
    cues.push({ atWord: Math.floor(words.length / 2), move: "dolly", intensity: 0.45, direction: 1 });
  }
  return cues.slice(0, 2);
}

/** Camera cues on the clock, de-overlapped by the director's planner. */
export function scheduleCamera(cues: readonly CameraCue[], timeline: SpeechTimeline): CameraShot[] {
  return planShots(
    cues.map((cue) => ({
      move: cue.move,
      atMs: cueTimeMs(timeline, cue),
      intensity: cue.intensity,
      durationMs: cue.durationMs,
      direction: cue.direction,
    })),
    timeline.totalMs + 1500,
  );
}
