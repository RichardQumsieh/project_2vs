/**
 * Map logical companion actions to whichever clip names a GLB actually ships.
 * Cream Knit Ultra-v14 exposes 60+ Mixamo-style clips; older companion.glb has fewer.
 */

export type ClipKind =
  | "idle"
  | "walk"
  | "walkBack"
  | "run"
  | "listen"
  | "dance"
  | "jump"
  | "hop"
  | "talk"
  | "think"
  | "breathe"
  | "sit"
  | "stand"
  | "sad"
  | "wave";

const PREFERRED: Record<ClipKind, string[]> = {
  idle: ["Idle_9", "Idle", "idle", "Standing_Idle", "Breathing_Idle"],
  walk: ["Walking", "Walk", "walk"],
  walkBack: ["Walk_Backward", "Walking_Backward", "WalkBack", "walk_back"],
  run: ["Running", "Run", "run"],
  listen: ["Listening_Gesture", "Listening", "listen", "Talking"],
  dance: ["Shake_It_Off_Dance", "Dance", "Hip_Hop_Dancing", "dance"],
  jump: ["Regular_Jump", "Jump", "jump"],
  hop: ["happy_jump_m", "Happy_Jump", "Jump", "hop"],
  talk: ["Talk_with_Hands_Open", "Talking", "Talk", "talk", "Speaking"],
  think: ["Confused_Scratch", "Thinking", "Idle_9", "Idle"],
  breathe: ["Long_Breathe_and_Look_Around", "Breathing_Idle", "Idle_9", "Idle"],
  sit: ["Stand_to_Sit_Transition_M", "Sitting", "Sit"],
  stand: ["Sit_to_Stand_Transition_M", "Standing_Up", "Idle_9"],
  sad: ["Depressed_Full_Turn_Left", "Sad_Idle", "Crying", "sad"],
  wave: ["Wave_One_Hand", "Waving", "Wave", "wave"],
};

function normalize(name: string) {
  return name.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/** Pick the best available clip name for a kind from the loaded animation list. */
export function resolveClipName(kind: ClipKind, available: readonly string[]): string | null {
  if (available.length === 0) return null;
  const byExact = new Map(available.map((name) => [name, name]));
  const byNorm = new Map(available.map((name) => [normalize(name), name]));
  for (const candidate of PREFERRED[kind]) {
    const exact = byExact.get(candidate);
    if (exact) return exact;
    const fuzzy = byNorm.get(normalize(candidate));
    if (fuzzy) return fuzzy;
  }
  // Soft keyword match: e.g. any clip containing "wave" for wave.
  const needle = normalize(kind === "walkBack" ? "walkback" : kind === "breathe" ? "breath" : kind);
  for (const name of available) {
    if (normalize(name).includes(needle)) return name;
  }
  return available[0] ?? null;
}

/** Build a map from logical clip names (CLIP_LIBRARY values) to real GLB clip names. */
export function buildClipAliasMap(available: readonly string[]): Map<string, string> {
  const aliases = new Map<string, string>();
  const byExact = new Set(available);
  const byNorm = new Map(available.map((name) => [normalize(name), name]));
  for (const kind of Object.keys(PREFERRED) as ClipKind[]) {
    const resolved = resolveClipName(kind, available);
    if (!resolved) continue;
    aliases.set(resolved, resolved);
    // Only alias preferred names that actually refer to this resolved clip — never
    // overwrite Idle_9 with a stand/think fallback that also listed Idle_9.
    for (const preferred of PREFERRED[kind]) {
      const match = byExact.has(preferred)
        ? preferred
        : byNorm.get(normalize(preferred));
      if (match === resolved && !aliases.has(preferred)) aliases.set(preferred, resolved);
    }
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
