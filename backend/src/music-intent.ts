/**
 * Prompt intent, custom ensembles, pitch-auto defaults, and music-action
 * directives. Deterministic so co-produce still differentiates sleep vs
 * energetic vs "3 flutes and 2 violins" when the model is missing or capped.
 */

export const ENSEMBLE_INSTRUMENTS = [
  "flute", "violin", "viola", "cello", "harp", "felt_piano", "electric_piano",
  "acoustic_guitar", "choir", "warm_pad", "sub_bass", "soft_percussion", "celesta", "clarinet",
] as const;
export const ENSEMBLE_ROLES = ["lead", "countermelody", "harmony", "ostinato", "bass", "pad"] as const;
export const MUSIC_MOODS = ["sleep", "focus", "uplift", "cinematic", "energetic", "ambient", "default"] as const;
export const MUSIC_ACTIONS = [
  "play", "pause", "mute", "stop", "ambience", "create", "twist", "save_pref", "recall", "reference",
] as const;

export type EnsembleInstrument = (typeof ENSEMBLE_INSTRUMENTS)[number];
export type EnsembleRole = (typeof ENSEMBLE_ROLES)[number];
export type MusicMood = (typeof MUSIC_MOODS)[number];
export type MusicActionKind = (typeof MUSIC_ACTIONS)[number];

export type EnsembleVoice = {
  instrument: EnsembleInstrument;
  count: number;
  role: EnsembleRole;
  panSpread: number;
  gain: number;
  notes?: Array<{ note: string; beats: number; velocity: number }>;
  voicing?: string[];
};

export type MusicIntent = {
  mood: MusicMood;
  bpm: number;
  key: string;
  scale: "major" | "minor" | "harmonic" | "dorian" | "phrygian" | "cinematic" | "pentatonic";
  genre: "classical" | "cinematic" | "modern" | "acoustic" | "synth";
  drums: boolean;
  drumPresence: number;
  warmth: number;
  cutoff: number;
  dynamics: "breathing" | "steady" | "swell" | "pulse";
  vowel: "ooh" | "aah" | "mmh";
  ensemble: EnsembleVoice[];
  chords: string[];
};

export type PitchAutoParams = {
  retuneMs: number;
  flexTune: number;
  formant: number;
  harmonySpread: number;
  vibrato: number;
  space: number;
  vowel: "ooh" | "aah" | "mmh";
  keyLock: boolean;
};

export type MusicAction = {
  action: MusicActionKind;
  prompt?: string;
  ambience?: "rain" | "cafe" | "fireplace" | "wind" | "off";
  twist?: "slower" | "softer" | "warmer" | "add" | "remove" | "key" | "mood";
  preference?: string;
};

export type MusicPreferenceHint = {
  favoriteMoods?: string[];
  favoriteInstruments?: string[];
  favoriteStyles?: string[];
  disliked?: string[];
};

const MAX_PLAYERS = 8;
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6,
};

const INSTRUMENT_ALIASES: Array<{ instrument: EnsembleInstrument; pattern: RegExp }> = [
  { instrument: "flute", pattern: /\bflutes?\b|ناي|فلوت/iu },
  { instrument: "violin", pattern: /\bviolins?\b|كمان/iu },
  { instrument: "viola", pattern: /\bviolas?\b|فيولا/iu },
  { instrument: "cello", pattern: /\bcellos?\b|تشيلو/iu },
  { instrument: "harp", pattern: /\bharps?\b|قيثارة|هارب/iu },
  { instrument: "felt_piano", pattern: /\b(felt piano|piano)\b|بيانو/iu },
  { instrument: "electric_piano", pattern: /\b(electric piano|rhodes|keys)\b/iu },
  { instrument: "acoustic_guitar", pattern: /\b(acoustic guitar|guitar)\b|جيتار/iu },
  { instrument: "choir", pattern: /\b(choirs?|voices)\b|جوقة/iu },
  { instrument: "warm_pad", pattern: /\b(warm pads?|pads?)\b/iu },
  { instrument: "sub_bass", pattern: /\b(sub bass|808|bass)\b/iu },
  { instrument: "soft_percussion", pattern: /\b(soft percussion|brushes?|percussion)\b/iu },
  { instrument: "celesta", pattern: /\bcelestas?\b/iu },
  { instrument: "clarinet", pattern: /\bclarinets?\b|كلارينيت/iu },
];

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function isEnsembleInstrument(value: string): value is EnsembleInstrument {
  return (ENSEMBLE_INSTRUMENTS as readonly string[]).includes(value);
}
export function isEnsembleRole(value: string): value is EnsembleRole {
  return (ENSEMBLE_ROLES as readonly string[]).includes(value);
}

export function clampEnsembleCount(count: number): number {
  if (!Number.isFinite(count)) return 1;
  return clamp(Math.round(count), 1, 4);
}

export function defaultRoleFor(instrument: EnsembleInstrument, index: number): EnsembleRole {
  if (instrument === "sub_bass" || instrument === "cello") return "bass";
  if (instrument === "warm_pad" || instrument === "choir") return "pad";
  if (instrument === "harp" || instrument === "felt_piano" || instrument === "electric_piano" || instrument === "acoustic_guitar") return "harmony";
  if (instrument === "soft_percussion") return "ostinato";
  if (instrument === "violin" || instrument === "flute" || instrument === "clarinet" || instrument === "celesta") {
    return index === 0 ? "lead" : "countermelody";
  }
  return "harmony";
}

export function parseEnsemble(prompt: string): EnsembleVoice[] {
  const text = prompt.trim();
  if (!text) return [];
  const found: EnsembleVoice[] = [];
  const used = new Set<EnsembleInstrument>();
  const countPattern = /(\d+|one|two|three|four|five|six|a|an)\s+(flutes?|violins?|violas?|cellos?|harps?|clarinets?|celestas?|choirs?)/giu;
  let match: RegExpExecArray | null;
  while ((match = countPattern.exec(text))) {
    const rawCount = NUMBER_WORDS[match[1]!.toLowerCase()] ?? Number(match[1]);
    const alias = INSTRUMENT_ALIASES.find((row) => row.pattern.test(match![2]!));
    if (!alias || used.has(alias.instrument)) continue;
    used.add(alias.instrument);
    found.push(makeVoice(alias.instrument, rawCount, found.length));
  }
  for (const alias of INSTRUMENT_ALIASES) {
    if (used.has(alias.instrument)) continue;
    if (!alias.pattern.test(text)) continue;
    if (alias.instrument === "felt_piano" && /\belectric piano\b/i.test(text)) continue;
    used.add(alias.instrument);
    found.push(makeVoice(alias.instrument, 1, found.length));
  }
  return capEnsemble(found);
}

function makeVoice(instrument: EnsembleInstrument, count: number, index: number): EnsembleVoice {
  const players = clampEnsembleCount(count);
  return {
    instrument,
    count: players,
    role: defaultRoleFor(instrument, index),
    panSpread: players > 1 ? 0.62 : 0.18,
    gain: instrument === "sub_bass" ? 0.62 : instrument === "choir" || instrument === "warm_pad" ? 0.48 : 0.56,
  };
}

export function capEnsemble(voices: EnsembleVoice[]): EnsembleVoice[] {
  const next: EnsembleVoice[] = [];
  let players = 0;
  for (const voice of voices) {
    if (players >= MAX_PLAYERS) break;
    const count = Math.min(clampEnsembleCount(voice.count), MAX_PLAYERS - players);
    if (count < 1) continue;
    next.push({ ...voice, count });
    players += count;
  }
  return next;
}

export function parseEnsembleVoices(raw: unknown): EnsembleVoice[] {
  if (!Array.isArray(raw)) return [];
  const voices: EnsembleVoice[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const instrument = typeof row.instrument === "string" && isEnsembleInstrument(row.instrument) ? row.instrument : null;
    if (!instrument) continue;
    const count = clampEnsembleCount(typeof row.count === "number" ? row.count : Number(row.count));
    const role = typeof row.role === "string" && isEnsembleRole(row.role) ? row.role : defaultRoleFor(instrument, voices.length);
    voices.push({
      instrument,
      count,
      role,
      panSpread: typeof row.panSpread === "number" ? clamp(row.panSpread, 0, 1) : count > 1 ? 0.62 : 0.18,
      gain: typeof row.gain === "number" ? clamp(row.gain, 0.08, 0.9) : 0.56,
      voicing: Array.isArray(row.voicing) ? row.voicing.filter((chord): chord is string => typeof chord === "string").slice(0, 8) : undefined,
    });
  }
  return capEnsemble(voices);
}

function moodFrom(prompt: string, prefs?: MusicPreferenceHint | null): MusicMood {
  const text = prompt.toLowerCase();
  const liked = (prefs?.favoriteMoods ?? []).join(" ").toLowerCase();
  if (/\b(sleep|lullaby|night|bedtime|insomnia|softer music for sleep)\b/u.test(text) || /نوم|تهويدة/.test(prompt)) return "sleep";
  if (/\b(focus|study|concentrat|deep work)\b/u.test(text) || /تركيز|دراسة/.test(prompt)) return "focus";
  if (/\b(uplift|hopeful|bright|happy|joy)\b/u.test(text) || /متفائل|مبهج/.test(prompt)) return "uplift";
  if (/\b(cinematic|film score|trailer|epic|soaring)\b/u.test(text) || /سينما|ملحم/.test(prompt)) return "cinematic";
  if (/\b(energetic|dance|upbeat|party|fast)\b/u.test(text) || /حماسي|راقص/.test(prompt)) return "energetic";
  if (/\b(ambient|drone|still|quiet room)\b/u.test(text)) return "ambient";
  if (/\b(sleep|lullaby)\b/u.test(liked)) return "sleep";
  return "default";
}

export function inferMusicIntent(prompt: string, prefs?: MusicPreferenceHint | null): MusicIntent {
  const mood = moodFrom(prompt, prefs);
  const ensemble = parseEnsemble(prompt);
  const bpmMatch = /(\d{2,3})\s*bpm/i.exec(prompt);
  const drumsAsked = /\b(drums?|beat|percussion|kick|808)\b/i.test(prompt) && !/\b(no drums|without drums|drumless)\b/i.test(prompt);
  const defaults: Record<MusicMood, Omit<MusicIntent, "mood" | "ensemble" | "bpm">> = {
    sleep: { key: "F major", scale: "major", genre: "classical", drums: false, drumPresence: 0, warmth: 0.86, cutoff: 1400, dynamics: "breathing", vowel: "ooh", chords: ["Fmaj7", "Dm9", "Bbmaj7", "Cadd9"] },
    focus: { key: "D dorian", scale: "dorian", genre: "synth", drums: false, drumPresence: 0.18, warmth: 0.62, cutoff: 1800, dynamics: "steady", vowel: "mmh", chords: ["Dm9", "G6", "Am7", "Cmaj7"] },
    uplift: { key: "G major", scale: "major", genre: "acoustic", drums: drumsAsked, drumPresence: drumsAsked ? 0.45 : 0.12, warmth: 0.55, cutoff: 2400, dynamics: "swell", vowel: "aah", chords: ["G", "D", "Em7", "Cadd9"] },
    cinematic: { key: "D minor", scale: "cinematic", genre: "cinematic", drums: drumsAsked, drumPresence: drumsAsked ? 0.5 : 0.16, warmth: 0.6, cutoff: 2200, dynamics: "swell", vowel: "aah", chords: ["Dm9", "Bbmaj7", "F", "C"] },
    energetic: { key: "A minor", scale: "minor", genre: "modern", drums: true, drumPresence: 0.82, warmth: 0.38, cutoff: 3200, dynamics: "pulse", vowel: "aah", chords: ["Am9", "Fmaj7", "Cmaj7", "Em7"] },
    ambient: { key: "E major", scale: "pentatonic", genre: "synth", drums: false, drumPresence: 0, warmth: 0.8, cutoff: 1500, dynamics: "breathing", vowel: "ooh", chords: ["Emaj7", "C#m9", "Amaj7", "Badd9"] },
    default: { key: "A minor", scale: "minor", genre: "modern", drums: true, drumPresence: 0.55, warmth: 0.5, cutoff: 2200, dynamics: "steady", vowel: "ooh", chords: ["Am9", "Fmaj7", "Cmaj7", "Em7"] },
  };
  const base = defaults[mood];
  const bpm = bpmMatch
    ? clamp(Number(bpmMatch[1]), 48, 150)
    : mood === "sleep" ? 58
      : mood === "focus" ? 72
        : mood === "ambient" ? 62
          : mood === "cinematic" ? 68
            : mood === "uplift" ? 84
              : mood === "energetic" ? 108
                : 86;
  let genre = base.genre;
  if (ensemble.some((voice) => voice.instrument === "flute" || voice.instrument === "violin" || voice.instrument === "cello" || voice.instrument === "harp")) {
    genre = mood === "cinematic" ? "cinematic" : "classical";
  }
  const drums = drumsAsked ? true : mood === "sleep" || mood === "ambient" || (genre === "classical" && !drumsAsked) ? false : base.drums;
  return {
    mood,
    bpm,
    ensemble,
    ...base,
    genre,
    drums,
    drumPresence: drums ? Math.max(base.drumPresence, drumsAsked ? 0.55 : base.drumPresence) : 0,
  };
}

export function pitchAutoForMood(mood: MusicMood): PitchAutoParams {
  if (mood === "sleep" || mood === "ambient") {
    return { retuneMs: 110, flexTune: 0.82, formant: 0.28, harmonySpread: 0.34, vibrato: 0.22, space: 0.46, vowel: "ooh", keyLock: true };
  }
  if (mood === "focus") {
    return { retuneMs: 78, flexTune: 0.64, formant: 0.36, harmonySpread: 0.28, vibrato: 0.18, space: 0.32, vowel: "mmh", keyLock: true };
  }
  if (mood === "cinematic" || mood === "uplift") {
    return { retuneMs: 42, flexTune: 0.4, formant: 0.58, harmonySpread: 0.72, vibrato: 0.34, space: 0.52, vowel: "aah", keyLock: true };
  }
  if (mood === "energetic") {
    return { retuneMs: 8, flexTune: 0.18, formant: 0.7, harmonySpread: 0.8, vibrato: 0.28, space: 0.3, vowel: "aah", keyLock: true };
  }
  return { retuneMs: 36, flexTune: 0.45, formant: 0.5, harmonySpread: 0.55, vibrato: 0.26, space: 0.36, vowel: "ooh", keyLock: true };
}

const EXPLICIT_MUSIC_NOUN_RE = /\b(music|song|songs|melody|melodies|lullaby|beat|beats|track|soundtrack|instrumental|tune|jingle|symphony|ballad|lo-?fi|score)\b|موسيقى|أغنية|اغنية|لحن|معزوفة/u;
const NON_MUSIC_ARTIFACT_RE = /\b(presentation|presentations|slide\s*deck|slides|powerpoint|pptx|document|docx|pdf|report|essay|worksheet|study\s*guide|lesson\s*plan|spreadsheet|excel|xlsx|email|letter|memo|timeline|chart|charts|diagram|infographic|poster|flyer|resume|cv|proposal|pitch\s*deck|blog\s*post|article|calendar|meeting|reminder|routine|flight|hotel|video|image|photo|picture)\b|عرض\s*تقديمي|شرائح|مستند|تقرير|ورقة\s*عمل|بريد|تذكير/u;
const EXPLICIT_MUSIC_CREATION_RE = /\b(create|make|compose|produce|generate|write|play)\s+(?:me\s+)?(?:a\s+|an\s+|some\s+|the\s+)?(?:(?!presentation|slide|document|report|essay|worksheet|email|chart|timeline|pdf|docx|pptx)[a-z0-9-]+\s+){0,3}(music|song|songs|melody|melodies|lullaby|beat|beats|track|soundtrack|instrumental|tune|jingle|symphony|ballad|score)\b|(?:اصنع|أنشئ|انشئ|ألّف|الف|شغّل|شغل)\s+(?:لي\s+)?(?:[\p{L}]+\s+){0,2}(?:موسيقى|أغنية|اغنية|لحن|معزوفة)/u;

/**
 * Returns true when the prompt is asking for a non-music deliverable
 * (presentation, document, chart, timeline, email, etc.) without an explicit
 * request to create/compose music or a song.
 */
export function isNonMusicArtifactPrompt(prompt: string): boolean {
  const lower = prompt.trim().toLowerCase();
  if (!lower) return false;
  return NON_MUSIC_ARTIFACT_RE.test(lower) && !EXPLICIT_MUSIC_CREATION_RE.test(lower);
}

export function parseMusicAction(prompt: string): MusicAction | null {
  const text = prompt.trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (/\b(stop|silence)\b.{0,12}\b(music|song|track)\b/u.test(lower) || /\bstop the music\b/u.test(lower)) return { action: "stop" };
  if (/\b(pause|mute)\b.{0,12}\b(music|song)\b/u.test(lower) || /\bpause the music\b/u.test(lower)) return { action: lower.includes("mute") ? "mute" : "pause" };
  // Never hijack presentation, document, chart, timeline, or other non-music requests.
  if (isNonMusicArtifactPrompt(text)) return null;
  if (/\b(fireplace|rain|cafe|lounge|observatory|room ambience|turn off (the )?(room|ambience|fireplace))\b/u.test(lower)) {
    if (/\b(off|stop|disable|no)\b/u.test(lower)) return { action: "ambience", ambience: "off" };
    if (/\brain|loft\b/u.test(lower)) return { action: "ambience", ambience: "rain" };
    if (/\bcafe|lounge\b/u.test(lower)) return { action: "ambience", ambience: "cafe" };
    if (/\bobservatory|wind|night\b/u.test(lower)) return { action: "ambience", ambience: "wind" };
    return { action: "ambience", ambience: "fireplace" };
  }
  if (/\b(i (like|love|prefer|hate|don't like)|remember).{0,40}\b(music|flute|violin|sleep|song)\b/u.test(lower)) {
    return { action: "save_pref", preference: text.slice(0, 160) };
  }
  const hasExplicitMusicNoun = EXPLICIT_MUSIC_NOUN_RE.test(lower);
  const hasEnsemble = parseEnsemble(text).length > 0;
  const isTwistPhrase = /\b(slower|softer|warmer|remix|twist|remove |change (the )?key)\b/u.test(lower) && !/\bplay\b/u.test(lower);
  const hasCreateVerb = /\b(create|compose|produce|generate|write)\b|اصنع|أنشئ|انشئ|ألّف|الف/u.test(lower)
    || (/\bmake\b/u.test(lower) && !isTwistPhrase);
  const creating = hasCreateVerb || hasEnsemble || (moodFrom(text) !== "default" && hasExplicitMusicNoun);
  if (creating && (hasExplicitMusicNoun || hasEnsemble)) {
    return { action: "create", prompt: text };
  }
  if (/\b(slower|softer|warmer|remix|twist|remove |change (the )?key)\b/u.test(lower) && /\b(music|song|track|it)\b/u.test(lower)) {
    const twist = /\bslower\b/u.test(lower) ? "slower" : /\bsofter\b/u.test(lower) ? "softer" : /\bwarmer\b/u.test(lower) ? "warmer" : /\bremove\b/u.test(lower) ? "remove" : "mood";
    return { action: "twist", prompt: text, twist };
  }
  if (/\b(play|resume|start)\b.{0,16}\b(music|song|saved)\b/u.test(lower) || /\bplay my (music|song)\b/u.test(lower)) return { action: "play" };
  if (/\b(reference|preview|soundtrack|look up|search)\b/u.test(lower) && /\b(music|song|track|score)\b/u.test(lower)) return { action: "reference", prompt: text };
  if (/\bmusic\b/u.test(lower) && /'s music\b/u.test(lower)) return { action: "reference", prompt: text };
  return null;
}

export function serializeMusicPreferences(value: unknown): string {
  return JSON.stringify(value).slice(0, 1800);
}
