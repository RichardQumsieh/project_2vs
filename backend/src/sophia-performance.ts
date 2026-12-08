/**
 * Sophia's timed performance for one avatar reply: a gesture track and camera
 * cues. Validated here so the client only ever sees known names, bounded
 * timings and at most a handful of beats. Missing or invalid entries are
 * simply dropped; the app then picks gestures and shots itself.
 *
 * Old clients ignore the extra `performance` field, so this is additive.
 */

export const PERFORMANCE_GESTURES = [
  "wave", "point", "shrug", "nod", "shake", "open-palms", "think", "celebrate", "lean-in", "count",
] as const;
export const CAMERA_MOVES = ["push-in", "pull-out", "dolly", "dutch", "orbit", "whip-pan", "swipe"] as const;

export type PerformanceGesture = (typeof PERFORMANCE_GESTURES)[number];
export type CameraMove = (typeof CAMERA_MOVES)[number];

export type GestureCue = {
  atWord?: number;
  atMs?: number;
  gesture: PerformanceGesture;
  intensity: number;
  durationMs?: number;
  count?: number;
};

export type CameraCue = {
  atWord?: number;
  atMs?: number;
  move: CameraMove;
  intensity: number;
  durationMs?: number;
  direction?: 1 | -1;
};

export type AvatarPerformance = { gestures: GestureCue[]; camera: CameraCue[] };

const GESTURE_ALIASES: Record<string, PerformanceGesture> = {
  "count-on-fingers": "count",
  counting: "count",
  "open-hands": "open-palms",
  palms: "open-palms",
  thinking: "think",
  cheer: "celebrate",
  lean: "lean-in",
  "lean-forward": "lean-in",
};

const CAMERA_ALIASES: Record<string, CameraMove> = {
  whip: "whip-pan",
  zoom: "push-in",
  "zoom-in": "push-in",
  push: "push-in",
  "zoom-out": "pull-out",
  pull: "pull-out",
  roll: "dutch",
  tilt: "dutch",
  "dutch-tilt": "dutch",
  truck: "dolly",
  arc: "orbit",
};

const MAX_GESTURES = 12;
const MAX_CAMERA = 6;

function slug(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function timing(record: Record<string, unknown>, wordCount: number) {
  const atWord = num(record.atWord);
  if (atWord !== undefined) return { atWord: clamp(Math.round(atWord), 0, Math.max(0, wordCount - 1)) };
  const atMs = num(record.atMs);
  if (atMs !== undefined) return { atMs: clamp(Math.round(atMs), 0, 60_000) };
  return null;
}

function objects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry));
}

export function normalizeGestureTrack(value: unknown, reply: string): GestureCue[] {
  const words = reply.split(/\s+/).filter(Boolean).length;
  const cues: GestureCue[] = [];
  for (const record of objects(value)) {
    const name = slug(record.gesture ?? record.kind);
    const gesture = (PERFORMANCE_GESTURES as readonly string[]).includes(name) ? name as PerformanceGesture : GESTURE_ALIASES[name];
    const at = timing(record, words);
    if (!gesture || !at) continue;
    const cue: GestureCue = { ...at, gesture, intensity: clamp(num(record.intensity) ?? 0.65, 0, 1) };
    const durationMs = num(record.durationMs);
    if (durationMs !== undefined) cue.durationMs = clamp(Math.round(durationMs), 400, 4000);
    if (gesture === "count") cue.count = clamp(Math.round(num(record.count) ?? 3), 1, 5);
    cues.push(cue);
    if (cues.length >= MAX_GESTURES) break;
  }
  return cues;
}

export function normalizeCameraCues(value: unknown, reply: string): CameraCue[] {
  const words = reply.split(/\s+/).filter(Boolean).length;
  const cues: CameraCue[] = [];
  for (const record of objects(value)) {
    const name = slug(record.move ?? record.shot ?? record.kind);
    const move = (CAMERA_MOVES as readonly string[]).includes(name) ? name as CameraMove : CAMERA_ALIASES[name];
    if (!move) continue;
    const cue: CameraCue = { ...(timing(record, words) ?? { atWord: 0 }), move, intensity: clamp(num(record.intensity) ?? 0.6, 0, 1) };
    const durationMs = num(record.durationMs);
    if (durationMs !== undefined) cue.durationMs = clamp(Math.round(durationMs), 300, 6000);
    const direction = num(record.direction);
    if (direction !== undefined) cue.direction = direction < 0 ? -1 : 1;
    cues.push(cue);
    if (cues.length >= MAX_CAMERA) break;
  }
  return cues;
}

/** Reads `performance: {gestures, camera}`, or loose top-level `gestures` / `camera`, from model JSON. */
export function normalizePerformance(record: Record<string, unknown>, reply: string): AvatarPerformance {
  const source = record.performance && typeof record.performance === "object" && !Array.isArray(record.performance)
    ? record.performance as Record<string, unknown>
    : record;
  return {
    gestures: normalizeGestureTrack(source.gestures, reply),
    camera: normalizeCameraCues(source.camera, reply),
  };
}

/** Prompt lines that teach the model the performance schema. */
export const PERFORMANCE_PROMPT = [
  "Your reply is spoken aloud by your 3D avatar. Write it to be heard: natural spoken sentences, no markdown, no lists of symbols.",
  "Optionally add \"performance\" to choreograph the spoken reply:",
  "{\"performance\":{\"gestures\":[{\"atWord\":0,\"gesture\":\"wave\",\"intensity\":0.7}],\"camera\":[{\"atWord\":0,\"move\":\"push-in\",\"intensity\":0.5}]}}",
  `Gestures: ${PERFORMANCE_GESTURES.join(", ")}. "count" takes "count": 1-5 when you list things. atWord is the 0-based index of the word in your reply where the gesture lands.`,
  `Camera moves: ${CAMERA_MOVES.join(", ")}. Use push-in for a serious or important point, whip-pan for excitement, orbit while thinking, dutch for playful, swipe when changing topic, pull-out for calm. One or two moves per reply at most; often none.`,
  "Keep gestures sparse (one every few seconds) and on the key phrase they illustrate.",
].join("\n");
