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
 * then the Cream Knit Ultra-v14 names. Cream Knit's Idle_9 barely moves (5° in
 * the arms), so its idle prefers the livelier Listening_Gesture / Idle_15.
 */
const PREFERRED: Record<ClipKind, string[]> = {
  idle: ["Idle_9|companion", "Listening_Gesture", "Idle_15", "Idle", "Standing_Idle", "Breathing_Idle", "Idle_9"],
  idleAlt: ["Idle_15"],
  walk: ["Walking", "Casual_Walk", "Walk", "Thoughtful_Walk"],
  walkBack: ["Walk_Backward", "Walking_Backward", "WalkBack"],
  run: ["Running", "Run", "Excited_Walk_M"],
  listen: ["Listening_Gesture", "Listening"],
  dance: ["Shake_It_Off_Dance", "Hip_Hop_Dance", "Hip_Hop_Dancing", "Dance"],
  jump: ["Regular_Jump", "Jump"],
  hop: ["happy_jump_m", "Happy_Jump", "Hop_with_Arms_Raised"],
  talk: ["Talk_with_Hands_Open", "Talking", "Talk", "Speaking"],
  talkAlt: ["Talk_with_Left_Hand_Raised"],
  think: ["Idle_9|companion", "Listening_Gesture", "Idle_15", "Idle_9", "Idle"],
  breathe: ["Long_Breathe_and_Look_Around", "Idle_15", "Breathing_Idle"],
  sit: ["Stand_to_Sit_Transition_M", "Sitting", "Sit"],
  stand: ["Sit_to_Stand_Transition_M", "Standing_Up"],
  sad: ["Depressed_Full_Turn_Left", "Acting - dejected turn", "Sad_Idle"],
  wave: ["Wave_One_Hand", "Big_Wave_Hello", "Waving", "Wave"],
  greet: ["Big_Wave_Hello", "Wave_One_Hand"],
  point: ["Index point — Ahead", "Pointing"],
  shrug: ["Shrug"],
  celebrate: ["Victory_Fist_Pump", "Cheer_with_One_Hand_Up"],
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
    const [candidate, scope] = raw.split("|") as [string, string | undefined];
    if (scope === "companion" && !companion) continue;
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
