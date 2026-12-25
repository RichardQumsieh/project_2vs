/**
 * Map logical companion actions to whichever clip names a GLB actually ships.
 * Cream Knit Ultra-v14 exposes 60+ Mixamo-style clips; older companion.glb has fewer.
 */

export type ClipKind =
  | "idle"
  | "idleAlt"
  | "walk"
  | "walkBack"
  | "run"
  | "listen"
  | "dance"
  | "jump"
  | "hop"
  | "talk"
  | "talkAlt"
  | "think"
  | "breathe"
  | "sit"
  | "stand"
  | "sad"
  | "wave"
  | "greet"
  | "point"
  | "shrug"
  | "celebrate";

/**
 * Ordered candidates per kind: companion.glb names first (unchanged behaviour),
 * then the Cream Knit Ultra-v14 names. Calm idle is Idle_9 on every rig (relaxed
 * standing, arms down). Listening_Gesture is only for listening, and Idle_15 is
 * never an idle: on Cream Knit it raises a hand beside the head and waves it.
 */
const PREFERRED: Record<ClipKind, string[]> = {
  idle: ["Idle_9", "05 Listening | gaze and nod", "Idle", "Standing_Idle", "Breathing_Idle", "Listening_Gesture"],
  idleAlt: ["Idle_15"],
  walk: ["Walking", "Casual_Walk", "06 Casual walk | in place", "Walk", "Thoughtful_Walk"],
  walkBack: ["Walk_Backward", "Walking_Backward", "WalkBack"],
  run: ["Running", "Run", "Excited_Walk_M"],
  listen: ["Listening_Gesture", "05 Listening | gaze and nod", "Listening"],
  dance: ["Shake_It_Off_Dance", "Hip_Hop_Dance", "04 Graceful jazz turn", "Hip_Hop_Dancing", "Dance"],
  jump: ["Regular_Jump", "Jump"],
  hop: ["happy_jump_m", "Happy_Jump", "Hop_with_Arms_Raised"],
  talk: ["Talk_with_Hands_Open", "01 Conversation | gesture and silent mouth acting", "Talking", "Talk", "Speaking"],
  talkAlt: ["Talk_with_Left_Hand_Raised"],
  think: ["Idle_9", "05 Listening | gaze and nod", "Idle", "Listening_Gesture"],
  breathe: ["Long_Breathe_and_Look_Around", "Breathing_Idle", "Idle_9"],
  sit: ["Stand_to_Sit_Transition_M", "Sitting", "Sit"],
  stand: ["Sit_to_Stand_Transition_M", "Standing_Up"],
  sad: ["Depressed_Full_Turn_Left", "Acting - dejected turn", "Sad_Idle"],
  wave: ["Wave_One_Hand", "Big_Wave_Hello", "Waving", "Wave"],
  greet: ["Big_Wave_Hello", "Wave_One_Hand", "07 Soft laugh | cheeks and shoulders"],
  point: ["Index point — Ahead", "Pointing"],
  shrug: ["Shrug"],
  celebrate: ["Victory_Fist_Pump", "Cheer_with_One_Hand_Up", "07 Soft laugh | cheeks and shoulders"],
};

/** Kinds that must never fall back to an unrelated clip by keyword. */
const NO_KEYWORD = new Set<ClipKind>(["idleAlt", "talkAlt", "greet", "point", "shrug", "celebrate", "sit", "stand"]);

function normalize(name: string) {
  return name.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/**
 * Pick the best available clip for a kind, or null (the caller uses idle).
 * "Name|companion" only matches on the legacy companion rig (it has Walking).
 */
export function resolveClipName(kind: ClipKind, available: readonly string[]): string | null {
  if (available.length === 0) return null;
  const companion = available.includes("Walking") && available.includes("Shake_It_Off_Dance");
  const byNorm = new Map(available.map((name) => [normalize(name), name]));
  for (const raw of PREFERRED[kind]) {
    const isCompanionOnly = raw.endsWith("|companion");
    if (isCompanionOnly && !companion) continue;
    const candidate = isCompanionOnly ? raw.slice(0, -10) : raw;
    if (available.includes(candidate)) return candidate;
    const fuzzy = byNorm.get(normalize(candidate));
    if (fuzzy) return fuzzy;
  }
  if (NO_KEYWORD.has(kind)) return null;
  const needle = normalize(kind === "walkBack" ? "walkback" : kind === "breathe" ? "breath" : kind);
  for (const name of available) {
    if (normalize(name).includes(needle)) return name;
  }
  return null;
}

/** Every kind resolved against one GLB (null = not on this model). */
export function resolveClipTable(available: readonly string[]): Record<ClipKind, string | null> {
  const table = {} as Record<ClipKind, string | null>;
  for (const kind of Object.keys(PREFERRED) as ClipKind[]) table[kind] = resolveClipName(kind, available);
  return table;
}

/** Legacy helper: real clip names keyed by the names a caller may ask for. */
export function buildClipAliasMap(available: readonly string[]): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const name of available) aliases.set(name, name);
  for (const [kind, resolved] of Object.entries(resolveClipTable(available))) {
    if (resolved) aliases.set(kind, resolved);
  }
  return aliases;
}

/** Facial / lip-sync morph targets commonly present on Meshy/Cream Knit rigs. */
export function pickSpeechMorphNames(morphNames: readonly string[]): string[] {
  const preferred = [/viseme/i, /mouthopen/i, /jawopen/i, /mouth/i, /jaw/i, /lips/i];
  const matched: string[] = [];
  for (const pattern of preferred) {
    for (const name of morphNames) {
      if (pattern.test(name) && !matched.includes(name)) matched.push(name);
    }
  }
  return matched;
}

/**
 * Robust clip-name key: case, spaces, underscores, hyphens, quotes and every
 * dash (ASCII hyphen, en dash, em dash, figure dash, minus) are ignored, and
 * accents are folded, so "Step turn — 180 degrees right", "step turn-180
 * degrees right" and "Step_turn_180_degrees_right" all resolve to one clip.
 */
export function normalizeClipKey(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
}

export type ClipIndex = {
  /** Every clip name on the model, in file order. */
  names: readonly string[];
  byKey: ReadonlyMap<string, string>;
};

export function buildClipIndex(available: readonly string[]): ClipIndex {
  const byKey = new Map<string, string>();
  for (const name of available) {
    const key = normalizeClipKey(name);
    if (key && !byKey.has(key)) byKey.set(key, name);
  }
  return { names: [...available], byKey };
}

/**
 * Resolve any spelling of a clip name to the real name on this model, or null.
 * Falls back to a unique prefix/containment match (e.g. "blown kiss").
 */
export function findClip(index: ClipIndex, query: string): string | null {
  if (index.names.includes(query)) return query;
  const key = normalizeClipKey(query);
  if (!key) return null;
  const exact = index.byKey.get(key);
  if (exact) return exact;
  if (key.length < 4) return null;
  const partial = [...index.byKey.entries()].filter(([candidate]) => candidate.includes(key));
  return partial.length === 1 ? partial[0]![1] : null;
}

/** Girl Performance Rig v7 clips, by the names on the source GLB. */
export const GIRL_PERFORMANCE_CLIP_QUERIES: readonly string[] = [
  "01 Conversation | gesture and silent mouth acting",
  "02 Casual walk | traveling",
  "03 Walk and turn around",
  "04 Graceful jazz turn",
  "05 Listening | gaze and nod",
  "06 Casual walk | in place",
  "07 Soft laugh | cheeks and shoulders",
];

/** The 63 Cream Knit Ultra-v14 clips, by the names Richard gave them. */
export const CREAM_KNIT_CLIP_QUERIES: readonly string[] = [
  'Speech - "Hello, nice to meet you!"',
  "Greeting - blown kiss",
  "Cheer_with_One_Hand_Up",
  "Acting-low squat gesture",
  "Acting - dejected turn",
  "Look Around Dumbfounded",
  "Checkout_Gesture",
  "Confused Scratch",
  "Dance-high-knee groove",
  "Hip-Hop_Dance_4",
  "Dance-overhead arm groove",
  "Thoughtful_Walk",
  "Walk Backward",
  "Excited Walk M",
  "Listening Gesture",
  "Discuss While Moving",
  "Angry Stomp",
  "Gymnastics-one-arm palm balance",
  "happy_jump_m",
  "jumping_jacks",
  "Arm_Circle_Shuffle",
  "Indoor_Swing",
  "Hip-Hop Dance_3",
  "Gentlemans Bow",
  "Talk_with_Left_Hand_Raised",
  "Hop_with_Arms_Raised",
  "Shrug",
  "Victory Fist Pump",
  "Big_Wave_Hello",
  "Idle_15",
  "Step turn-180 degrees right",
  "Index point - Ahead",
  "Hip-Hop_Dance",
  "Walk Turn_Left",
  "Walk Turn Right_Idle Style",
  "Idle_9",
  "Talk with Hands_Open",
  "Formal Bow",
  "Walk Turn Right",
  "Hip Hop Dance_2",
  "Regular Jump",
  "Casual_Walk",
  "Face - silent speech study",
  "Gaze-articulation test",
  "Face-jaw opening study",
  "Face and body-single sneeze study",
  "Blink-articulation test",
  "Wave_One Hand",
  "Hand articulation - index point and release",
  "Forelock - articulation test",
  "Index point - Left",
  "Index point-Right",
  "Stepping full circle-360 degrees left",
  "Acting - affirmative double nod",
  "Acting - quiet disagreement",
  "Acting - puzzled head tilt",
  "Acting-pensive downward glance",
  "Acting - quiet chuckle",
  "Acting - surprised recoil",
  "Acting - slow exhale",
  "Step turn 90 degrees right",
  "step turn 90 degrees left",
  "Walk away and turn back - 180 degrees",
];
