/**
 * Multi-section, multi-track co-production for Ambient Stay.
 * AI is optional: every request has a deterministic local arrangement so the
 * studio still updates when the model is missing, capped, or offline.
 */

import type { CompanionModelFn } from "./companion-service.js";
import {
  inferMusicIntent,
  parseEnsemble,
  parseEnsembleVoices,
  pitchAutoForMood,
  type EnsembleVoice,
  type MusicIntent,
  type MusicPreferenceHint,
  type PitchAutoParams,
} from "./music-intent.js";
import { matchPublicDomainMelody, type PublicDomainMelody } from "./public-domain-melodies.js";

export const COPRODUCE_DAILY_LIMIT = 16;
export type { EnsembleVoice, MusicIntent, MusicPreferenceHint, PitchAutoParams };

export const MUSIC_GENRES = ["classical", "cinematic", "modern", "acoustic", "synth"] as const;
export const MUSIC_SCALES = ["major", "minor", "harmonic", "dorian", "phrygian", "cinematic", "pentatonic"] as const;
export const SECTION_IDS = ["intro", "verse", "chorus", "bridge", "outro"] as const;
export const TRACK_IDS = ["voice", "lead", "ensemble", "chords", "bass", "drums", "harmony", "import", "ambience", "master"] as const;
export const CLASSICAL_KITS = ["piano", "strings", "harp", "choir", "timpani"] as const;
export const MODERN_KITS = ["rhodes", "synth", "sub", "lofi", "pad"] as const;

export type MusicGenre = (typeof MUSIC_GENRES)[number];
export type MusicScale = (typeof MUSIC_SCALES)[number];
export type SectionId = (typeof SECTION_IDS)[number];
export type TrackId = (typeof TRACK_IDS)[number];
export type ClassicalKit = (typeof CLASSICAL_KITS)[number];
export type ModernKit = (typeof MODERN_KITS)[number];
export type InstrumentKit = ClassicalKit | ModernKit;

export type ArrangeNote = { note: string; beats: number; velocity: number; startBeat?: number; glide?: boolean; swell?: boolean };
export type VocalVowel = "ooh" | "aah" | "mmh";
export type VocalHarmony = {
  soprano: ArrangeNote[];
  alto: ArrangeNote[];
  tenor: ArrangeNote[];
  bass: ArrangeNote[];
  vowel: VocalVowel;
};
export type DrumHit = { step: number; voice: "kick" | "snare" | "hat" | "timpani" | "brush"; velocity: number };

export type TrackMix = {
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  reverb: number;
};

export type ArrangementSection = {
  id: SectionId;
  bars: number;
  chords: string[];
  melody: ArrangeNote[];
  bass: ArrangeNote[];
  drums: DrumHit[];
  harmonies?: VocalHarmony;
  lyrics: string | null;
  cue: string | null;
};

export type MusicArrangement = {
  title: string;
  mood: string;
  key: string;
  scale: MusicScale;
  bpm: number;
  genre: MusicGenre;
  kit: { lead: InstrumentKit; chords: InstrumentKit; bass: InstrumentKit; drums: InstrumentKit };
  mixer: Record<TrackId, TrackMix>;
  sections: ArrangementSection[];
  lyrics: string | null;
  vowel?: VocalVowel;
  source: "model" | "preset";
  ensemble?: EnsembleVoice[];
  instruments?: EnsembleVoice[];
  warmth?: number;
  cutoff?: number;
  drumPresence?: number;
  dynamics?: MusicIntent["dynamics"];
  moodIntent?: MusicIntent["mood"];
  pitch?: PitchAutoParams;
};

export type CoproduceResult = {
  reply: string;
  arrangement: MusicArrangement;
};

const NOTE_RE = /^[A-G](?:#|b)?[0-8]$/;
const KEY_RE = /^[A-G](?:#|b)?(?:\s+(?:natural\s+)?(?:major|minor|harmonic(?:\s+minor)?|dorian|phrygian|cinematic|pentatonic|maj|min|m))?$/i;

const DEFAULT_MIX: Record<TrackId, TrackMix> = {
  voice: { volume: 0.86, pan: 0, mute: false, solo: false, reverb: 0.28 },
  lead: { volume: 0.74, pan: -0.08, mute: false, solo: false, reverb: 0.22 },
  ensemble: { volume: 0.68, pan: 0.06, mute: false, solo: false, reverb: 0.3 },
  chords: { volume: 0.62, pan: 0.12, mute: false, solo: false, reverb: 0.34 },
  bass: { volume: 0.7, pan: 0, mute: false, solo: false, reverb: 0.08 },
  drums: { volume: 0.58, pan: 0.04, mute: false, solo: false, reverb: 0.12 },
  harmony: { volume: 0.72, pan: 0, mute: false, solo: false, reverb: 0.38 },
  import: { volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.18 },
  ambience: { volume: 0.42, pan: 0, mute: false, solo: false, reverb: 0.4 },
  master: { volume: 1, pan: 0, mute: false, solo: false, reverb: 0.22 },
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function isGenre(value: string): value is MusicGenre {
  return (MUSIC_GENRES as readonly string[]).includes(value);
}
function isScale(value: string): value is MusicScale {
  return (MUSIC_SCALES as readonly string[]).includes(value);
}
function isSection(value: string): value is SectionId {
  return (SECTION_IDS as readonly string[]).includes(value);
}
function isKit(value: string): value is InstrumentKit {
  return (CLASSICAL_KITS as readonly string[]).includes(value) || (MODERN_KITS as readonly string[]).includes(value);
}

export function inferGenre(prompt: string, fallback: MusicGenre = "modern"): MusicGenre {
  const text = prompt.toLowerCase();
  if (/\b(cinematic|film score|trailer|epic)\b/u.test(text) || /سينما|ملحم/.test(prompt)) return "cinematic";
  if (/\b(acoustic|folk|guitar|unplugged)\b/u.test(text) || /أكوستيك|اكوستيك/.test(prompt)) return "acoustic";
  if (/\b(dreamy synth|synthwave|ambient synth|pads?)\b/u.test(text) || /سينث/.test(prompt)) return "synth";
  if (/\b(classical|chopin|nocturne|orchestra|cello|harp|choir|piano sonata|timpani)\b/u.test(text) || /كلاسيك|تشيلو|قيثارة|جوقة/.test(prompt)) {
    return "classical";
  }
  if (/\b(r&b|rnb|lo-?fi|trap|pop|modern|808|rhodes|synth|beat)\b/u.test(text) || /حديث|لو فاي|لو-فاي/.test(prompt)) {
    return "modern";
  }
  return fallback;
}

function defaultKit(genre: MusicGenre): MusicArrangement["kit"] {
  if (genre === "classical") return { lead: "piano", chords: "strings", bass: "strings", drums: "timpani" };
  if (genre === "cinematic") return { lead: "strings", chords: "choir", bass: "sub", drums: "timpani" };
  if (genre === "acoustic") return { lead: "piano", chords: "harp", bass: "strings", drums: "timpani" };
  if (genre === "synth") return { lead: "synth", chords: "pad", bass: "sub", drums: "lofi" };
  return { lead: "rhodes", chords: "pad", bass: "sub", drums: "lofi" };
}

function mixCopy(): Record<TrackId, TrackMix> {
  return {
    voice: { ...DEFAULT_MIX.voice },
    lead: { ...DEFAULT_MIX.lead },
    ensemble: { ...DEFAULT_MIX.ensemble },
    chords: { ...DEFAULT_MIX.chords },
    bass: { ...DEFAULT_MIX.bass },
    drums: { ...DEFAULT_MIX.drums },
    harmony: { ...DEFAULT_MIX.harmony },
    import: { ...DEFAULT_MIX.import },
    ambience: { ...DEFAULT_MIX.ambience },
    master: { ...DEFAULT_MIX.master },
  };
}

function note(n: string, beats: number, velocity: number): ArrangeNote {
  return { note: n, beats, velocity };
}

function drumsFor(genre: MusicGenre, bars: number, sparse: boolean, enabled = true, presence = 0.55): DrumHit[] {
  if (!enabled || presence <= 0.02) return [];
  const steps = bars * 8;
  const hits: DrumHit[] = [];
  const scale = clamp(presence, 0.08, 1);
  for (let step = 0; step < steps; step++) {
    if (genre === "classical" || genre === "cinematic" || genre === "acoustic") {
      if (!sparse && step % 8 === 0) hits.push({ step, voice: "timpani", velocity: 0.42 * scale + 0.12 });
      if (!sparse && step % 4 === 2) hits.push({ step, voice: "brush", velocity: 0.18 * scale + 0.08 });
    } else {
      if (step % 8 === 0) hits.push({ step, voice: "kick", velocity: (sparse ? 0.4 : 0.72) * scale });
      if (!sparse && step % 8 === 4) hits.push({ step, voice: "snare", velocity: 0.58 * scale });
      if (presence > 0.28) hits.push({ step, voice: "hat", velocity: (step % 2 === 0 ? 0.32 : 0.18) * scale });
    }
  }
  return hits;
}

function section(
  id: SectionId,
  bars: number,
  chords: string[],
  melody: ArrangeNote[],
  bass: ArrangeNote[],
  genre: MusicGenre,
  lyrics: string | null,
  cue: string | null,
  sparse = false,
  drumsOn = true,
  presence = 0.55,
): ArrangementSection {
  return { id, bars, chords, melody, bass, drums: drumsFor(genre, bars, sparse, drumsOn, presence), lyrics, cue };
}

function melodyFor(intent: MusicIntent, chorus: boolean): ArrangeNote[] {
  const vel = intent.mood === "sleep" ? 0.38 : intent.mood === "energetic" ? 0.7 : 0.54;
  if (intent.mood === "sleep" || intent.scale === "major") {
    return chorus
      ? [note("A4", 2, vel + 0.08), note("C5", 2, vel + 0.1), note("D5", 2, vel + 0.06), note("C5", 2, vel)]
      : [note("F4", 2, vel), note("A4", 2, vel + 0.04), note("C5", 2, vel + 0.02), note("A4", 2, vel)];
  }
  if (intent.genre === "classical" || intent.genre === "cinematic" || intent.genre === "acoustic") {
    return chorus
      ? [note("G4", 1, vel + 0.1), note("C5", 1, vel + 0.12), note("Bb4", 1, vel + 0.06), note("G4", 1, vel), note("F4", 2, vel + 0.06), note("Eb4", 2, vel)]
      : [note("C4", 1, vel), note("Eb4", 1, vel), note("G4", 1.5, vel + 0.06), note("F4", 0.5, vel - 0.04), note("Eb4", 2, vel), note("C4", 2, vel)];
  }
  return chorus
    ? [note("E5", 1, vel + 0.08), note("G5", 1, vel + 0.1), note("A5", 1, vel + 0.12), note("G5", 1, vel), note("E5", 2, vel), note("C5", 2, vel - 0.04)]
    : [note("A4", 0.75, vel), note("C5", 0.75, vel), note("E5", 1, vel + 0.06), note("D5", 0.5, vel - 0.04), note("C5", 1.5, vel), note("A4", 1.5, vel - 0.04)];
}

function bassFor(intent: MusicIntent): ArrangeNote[] {
  const vel = intent.mood === "sleep" ? 0.4 : 0.62;
  if (intent.mood === "sleep" || intent.key.startsWith("F")) {
    return [note("F2", 2, vel), note("D2", 2, vel - 0.04), note("Bb1", 2, vel), note("C2", 2, vel - 0.04)];
  }
  if (intent.genre === "classical" || intent.genre === "cinematic" || intent.genre === "acoustic") {
    return [note("C2", 2, vel), note("G2", 2, vel - 0.04), note("Ab2", 2, vel), note("G2", 2, vel - 0.04)];
  }
  return [note("A1", 2, vel + 0.06), note("F1", 2, vel), note("C2", 2, vel + 0.04), note("G1", 2, vel)];
}

function kitForIntent(intent: MusicIntent): MusicArrangement["kit"] {
  const lead = intent.ensemble.find((voice) => voice.role === "lead")?.instrument;
  if (lead === "flute" || lead === "clarinet" || lead === "violin") {
    return { lead: lead === "violin" ? "strings" : "harp", chords: "strings", bass: "strings", drums: "timpani" };
  }
  if (intent.ensemble.some((voice) => voice.instrument === "felt_piano")) return { lead: "piano", chords: "piano", bass: "strings", drums: "timpani" };
  if (intent.ensemble.some((voice) => voice.instrument === "electric_piano")) return { lead: "rhodes", chords: "rhodes", bass: "sub", drums: "lofi" };
  return defaultKit(intent.genre);
}

export function applyIntentToArrangement(arrangement: MusicArrangement, intent: MusicIntent): MusicArrangement {
  const mixer = mixCopy();
  for (const id of TRACK_IDS) mixer[id] = { ...(arrangement.mixer[id] ?? mixer[id]) };
  if (!intent.drums) {
    mixer.drums = { ...mixer.drums, mute: true, volume: 0 };
  } else {
    mixer.drums = { ...mixer.drums, mute: false, volume: clamp(0.28 + intent.drumPresence * 0.5, 0.2, 0.78) };
  }
  mixer.lead = { ...mixer.lead, volume: intent.mood === "sleep" ? 0.58 : mixer.lead.volume };
  mixer.chords = { ...mixer.chords, volume: intent.mood === "sleep" ? 0.46 : mixer.chords.volume, reverb: intent.mood === "sleep" ? 0.48 : mixer.chords.reverb };
  const ensemble = intent.ensemble.length ? intent.ensemble : arrangement.ensemble ?? [];
  return {
    ...arrangement,
    key: intent.key,
    scale: intent.scale,
    bpm: intent.bpm,
    genre: intent.genre,
    kit: kitForIntent(intent),
    mixer,
    ensemble,
    instruments: ensemble,
    warmth: intent.warmth,
    cutoff: intent.cutoff,
    drumPresence: intent.drumPresence,
    dynamics: intent.dynamics,
    moodIntent: intent.mood,
    vowel: intent.vowel,
    pitch: pitchAutoForMood(intent.mood),
    sections: arrangement.sections.map((section) => ({
      ...section,
      chords: intent.mood === "default" ? section.chords : (section.id === "chorus" ? intent.chords.slice().reverse() : intent.chords),
      drums: intent.drums ? (section.drums.length ? section.drums : drumsFor(intent.genre, section.bars, section.id === "intro" || section.id === "outro", true, intent.drumPresence)) : [],
      melody: intent.mood === "sleep" ? section.melody.map((row) => ({ ...row, velocity: Math.min(row.velocity, 0.48), beats: Math.max(row.beats, 1.25) })) : section.melody,
    })),
  };
}

function arrangementFromPublicDomain(lang: "en" | "ar", prompt: string, piece: PublicDomainMelody, genre?: MusicGenre): MusicArrangement {
  const intent = inferMusicIntent(prompt);
  const resolved = genre ?? piece.genre;
  const mixer = mixCopy();
  if (intent.mood === "sleep" || /\b(lullaby|sleep)\b/u.test(prompt.toLowerCase())) mixer.drums = { ...mixer.drums, mute: true, volume: 0 };
  const melody = piece.melody.map((row) => ({ note: row.note, beats: row.beats, velocity: row.velocity, startBeat: row.startBeat }));
  const bass = piece.bass.map((row) => ({ note: row.note, beats: row.beats, velocity: row.velocity, startBeat: row.startBeat }));
  const kit = /\b(lullaby|harp|celesta)\b/u.test(prompt.toLowerCase())
    ? { lead: "harp" as const, chords: "harp" as const, bass: "strings" as const, drums: "timpani" as const }
    : /\b(choir|cinematic piano)\b/u.test(prompt.toLowerCase())
      ? { lead: "piano" as const, chords: "choir" as const, bass: "sub" as const, drums: "timpani" as const }
      : kitForIntent({ ...intent, genre: resolved });
  const make = (id: SectionId, bars: number, sparse: boolean) => section(id, bars, piece.chords, melody, bass, resolved, null, piece.title, sparse, intent.mood !== "sleep", intent.drumPresence);
  return applyIntentToArrangement({
    title: piece.title,
    mood: lang === "ar" ? "لحن معروف بتوزيع جديد" : "faithful public-domain melody, new arrangement",
    key: piece.key,
    scale: piece.scale,
    bpm: piece.bpm,
    genre: resolved,
    kit,
    mixer,
    sections: [make("intro", 4, true), make("verse", 8, false), make("chorus", 8, false), make("bridge", 4, true), make("outro", 4, true)],
    lyrics: null,
    source: "preset",
    ensemble: intent.ensemble,
    instruments: intent.ensemble,
  }, { ...intent, key: piece.key, scale: piece.scale, bpm: piece.bpm, genre: resolved, chords: piece.chords });
}

function originalMelodyFromPrompt(prompt: string, intent: MusicIntent): { melody: ArrangeNote[]; bass: ArrangeNote[]; chords: string[]; key: string } {
  let hash = 2166136261;
  for (let i = 0; i < prompt.length; i++) hash = Math.imul(hash ^ prompt.charCodeAt(i), 16777619);
  const seed = hash >>> 0;
  const roots = ["C", "G", "D", "A", "F", "E"];
  const root = roots[seed % roots.length]!;
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const steps = intent.scale === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  const rootPc = names.indexOf(root);
  const melody: ArrangeNote[] = [];
  let t = 0;
  for (let i = 0; i < 8; i++) {
    const pc = (rootPc + (steps[(seed + i * 3) % steps.length] ?? 0)) % 12;
    const beats = intent.mood === "sleep" ? 2 : ((seed >> i) & 1) === 0 ? 1 : 0.5;
    melody.push({ note: `${names[pc]}4`, beats, velocity: 0.5 + ((seed >> i) % 5) * 0.04, startBeat: t });
    t += beats;
  }
  const bass = [
    { note: `${root}2`, beats: 2, velocity: 0.55, startBeat: 0 },
    { note: `${names[(rootPc + 7) % 12]}2`, beats: 2, velocity: 0.52, startBeat: 2 },
    { note: `${names[(rootPc + 5) % 12]}2`, beats: 2, velocity: 0.54, startBeat: 4 },
    { note: `${names[(rootPc + 7) % 12]}2`, beats: 2, velocity: 0.5, startBeat: 6 },
  ];
  return { melody, bass, chords: intent.chords, key: `${root} ${intent.scale === "major" ? "major" : "minor"}` };
}

export function arrangementPreset(input: { prompt?: string; lang?: "en" | "ar"; genre?: MusicGenre; current?: MusicArrangement | null; preferences?: MusicPreferenceHint | null }): MusicArrangement {
  const lang = input.lang === "ar" ? "ar" : "en";
  const prompt = (input.prompt ?? "").trim();
  const matched = matchPublicDomainMelody(prompt);
  if (matched) return arrangementFromPublicDomain(lang, prompt, matched, input.genre);
  const intent = inferMusicIntent(prompt, input.preferences);
  const genre = input.genre && intent.mood === "default" ? input.genre : intent.genre;
  const resolved = { ...intent, genre };
  const classical = genre === "classical" || genre === "cinematic" || genre === "acoustic";
  const titleBit = prompt.slice(0, 42);
  const title = titleBit
    ? (lang === "ar" ? `جلسة: ${titleBit}` : `Session: ${titleBit}`)
    : (lang === "ar" ? (intent.mood === "sleep" ? "مشهد نوم عميق" : classical ? "نوكتورن هادئ" : "ليل دافئ") : (intent.mood === "sleep" ? "Deep Sleep Soundscape" : classical ? "Quiet Nocturne" : "Warm Midnight"));
  const verseLyric = lang === "ar" ? "أبحث عن سكينة بين الأنفاس." : "I look for peace between each breath.";
  const chorusLyric = lang === "ar" ? "ابقَ هنا، فالليل يتّسع لنا." : "Stay here. The night is wide enough for us.";
  const original = prompt ? originalMelodyFromPrompt(prompt, resolved) : null;
  const melodyVerse = original?.melody ?? melodyFor(resolved, false);
  const melodyChorus = original?.melody ?? melodyFor(resolved, true);
  const bassLine = original?.bass ?? bassFor(resolved);
  const chordsA = original?.chords ?? resolved.chords;
  const chordsB = (original?.chords ?? resolved.chords).slice().reverse();
  const moodLabel = intent.mood === "sleep" ? (lang === "ar" ? "هادئ للنوم" : "soft sleep warmth")
    : intent.mood === "focus" ? (lang === "ar" ? "تركيز لطيف" : "steady focus")
      : intent.mood === "energetic" ? (lang === "ar" ? "حيوي" : "bright and moving")
        : lang === "ar" ? "هادئ ودافئ" : classical ? "tender and spacious" : "warm and late-night";
  const preset: MusicArrangement = {
    title,
    mood: moodLabel,
    key: original?.key ?? resolved.key,
    scale: resolved.scale,
    bpm: resolved.bpm,
    genre,
    kit: kitForIntent(resolved),
    mixer: mixCopy(),
    sections: [
      section("intro", 4, chordsA, melodyVerse.slice(0, 4), bassLine, genre, null, lang === "ar" ? "مقدمة هادئة" : "soft intro", true, resolved.drums, resolved.drumPresence),
      section("verse", 8, chordsA, melodyVerse, bassLine, genre, verseLyric, lang === "ar" ? "مساحة لصوتك" : "space for your voice", false, resolved.drums, resolved.drumPresence),
      section("chorus", 8, chordsB, melodyChorus, bassLine, genre, chorusLyric, lang === "ar" ? "الكورس يتّسع" : "open the chorus", false, resolved.drums, resolved.drumPresence),
      section("bridge", 4, chordsB, melodyVerse, bassLine, genre, verseLyric, lang === "ar" ? "جسر أخف" : "lighter bridge", true, resolved.drums, resolved.drumPresence * 0.6),
      section("outro", 4, chordsA, melodyVerse.slice(0, 3), bassLine.slice(0, 2), genre, null, lang === "ar" ? "ختام لطيف" : "gentle outro", true, resolved.drums, resolved.drumPresence * 0.4),
    ],
    lyrics: `${verseLyric} ${chorusLyric}`,
    source: "preset",
  };
  return applyIntentToArrangement(preset, resolved);
}

function asNote(value: unknown): ArrangeNote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { note?: unknown; beats?: unknown; velocity?: unknown; startBeat?: unknown };
  if (typeof row.note !== "string" || !NOTE_RE.test(row.note)) return null;
  const beats = typeof row.beats === "number" ? row.beats : Number(row.beats);
  if (!Number.isFinite(beats) || beats <= 0 || beats > 16) return null;
  const velocity = typeof row.velocity === "number" ? row.velocity : 0.55;
  const startBeat = typeof row.startBeat === "number" ? row.startBeat : Number(row.startBeat);
  return {
    note: row.note,
    beats,
    velocity: clamp(velocity, 0.1, 1),
    ...(Number.isFinite(startBeat) && startBeat >= 0 && startBeat <= 128 ? { startBeat } : {}),
  };
}

function asDrum(value: unknown): DrumHit | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { step?: unknown; voice?: unknown; velocity?: unknown };
  const step = typeof row.step === "number" ? row.step : Number(row.step);
  if (!Number.isFinite(step) || step < 0 || step > 128) return null;
  const voice = row.voice === "kick" || row.voice === "snare" || row.voice === "hat" || row.voice === "timpani" || row.voice === "brush" ? row.voice : null;
  if (!voice) return null;
  const velocity = typeof row.velocity === "number" ? row.velocity : 0.5;
  return { step: Math.round(step), voice, velocity: clamp(velocity, 0.05, 1) };
}

function asMix(value: unknown, fallback: TrackMix): TrackMix {
  if (!value || typeof value !== "object") return { ...fallback };
  const row = value as Partial<TrackMix>;
  return {
    volume: typeof row.volume === "number" ? clamp(row.volume, 0, 1.42) : fallback.volume,
    pan: typeof row.pan === "number" ? clamp(row.pan, -1, 1) : fallback.pan,
    mute: typeof row.mute === "boolean" ? row.mute : fallback.mute,
    solo: typeof row.solo === "boolean" ? row.solo : fallback.solo,
    reverb: typeof row.reverb === "number" ? clamp(row.reverb, 0, 1) : fallback.reverb,
  };
}

function asSection(value: unknown, fallback: ArrangementSection): ArrangementSection {
  if (!value || typeof value !== "object") return fallback;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" && isSection(row.id) ? row.id : fallback.id;
  const barsRaw = typeof row.bars === "number" ? row.bars : Number(row.bars);
  const bars = Number.isFinite(barsRaw) ? clamp(Math.round(barsRaw), 2, 16) : fallback.bars;
  const chords = Array.isArray(row.chords)
    ? row.chords.filter((chord): chord is string => typeof chord === "string" && chord.trim().length > 0 && chord.length <= 12).slice(0, 8)
    : [];
  const melody = Array.isArray(row.melody) ? row.melody.map(asNote).filter((item): item is ArrangeNote => Boolean(item)).slice(0, 64) : [];
  const bass = Array.isArray(row.bass) ? row.bass.map(asNote).filter((item): item is ArrangeNote => Boolean(item)).slice(0, 24) : [];
  const drums = Array.isArray(row.drums) ? row.drums.map(asDrum).filter((item): item is DrumHit => Boolean(item)).slice(0, 96) : [];
  return {
    id,
    bars,
    chords: chords.length >= 2 ? chords : fallback.chords,
    melody: melody.length >= 2 ? melody : fallback.melody,
    bass: bass.length >= 1 ? bass : fallback.bass,
    drums: Array.isArray(row.drums) ? drums : fallback.drums,
    lyrics: typeof row.lyrics === "string" && row.lyrics.trim() ? row.lyrics.trim().slice(0, 280) : fallback.lyrics,
    cue: typeof row.cue === "string" && row.cue.trim() ? row.cue.trim().slice(0, 80) : fallback.cue,
    harmonies: asHarmonies(row.harmonies, fallback.harmonies),
  };
}

function asVocalVowel(value: unknown, fallback: VocalVowel): VocalVowel {
  return value === "ooh" || value === "aah" || value === "mmh" ? value : fallback;
}

function asHarmonies(raw: unknown, fallback: VocalHarmony | undefined): VocalHarmony | undefined {
  if (!raw || typeof raw !== "object") return fallback;
  const row = raw as Record<string, unknown>;
  const line = (key: "soprano" | "alto" | "tenor" | "bass") => (
    Array.isArray(row[key]) ? row[key].map(asNote).filter((item): item is ArrangeNote => Boolean(item)) : []
  );
  const soprano = line("soprano");
  const alto = line("alto");
  const tenor = line("tenor");
  const bass = line("bass");
  if (soprano.length < 1 || alto.length < 1 || tenor.length < 1 || bass.length < 1) return fallback;
  return {
    soprano,
    alto,
    tenor,
    bass,
    vowel: asVocalVowel(row.vowel, fallback?.vowel ?? "ooh"),
  };
}

export function parseArrangement(raw: unknown, fallback: MusicArrangement): MusicArrangement {
  let data: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    try { data = JSON.parse(trimmed); } catch { return fallback; }
  }
  if (!data || typeof data !== "object") return fallback;
  const row = data as Record<string, unknown>;
  const genre = typeof row.genre === "string" && isGenre(row.genre) ? row.genre : fallback.genre;
  const scale = typeof row.scale === "string" && isScale(row.scale) ? row.scale : fallback.scale;
  const bpmRaw = typeof row.bpm === "number" ? row.bpm : Number(row.bpm);
  const kitRow = row.kit && typeof row.kit === "object" ? row.kit as Record<string, unknown> : {};
  const kit = {
    lead: typeof kitRow.lead === "string" && isKit(kitRow.lead) ? kitRow.lead : fallback.kit.lead,
    chords: typeof kitRow.chords === "string" && isKit(kitRow.chords) ? kitRow.chords : fallback.kit.chords,
    bass: typeof kitRow.bass === "string" && isKit(kitRow.bass) ? kitRow.bass : fallback.kit.bass,
    drums: typeof kitRow.drums === "string" && isKit(kitRow.drums) ? kitRow.drums : fallback.kit.drums,
  };
  const mixerRow = row.mixer && typeof row.mixer === "object" ? row.mixer as Record<string, unknown> : {};
  const mixer = mixCopy();
  for (const id of TRACK_IDS) mixer[id] = asMix(mixerRow[id], fallback.mixer[id] ?? DEFAULT_MIX[id]);
  const fallbackById = new Map(fallback.sections.map((item) => [item.id, item]));
  const incoming = Array.isArray(row.sections) ? row.sections : [];
  const sections = SECTION_IDS.map((id, index) => {
    const found = incoming.find((item) => item && typeof item === "object" && (item as { id?: string }).id === id) ?? incoming[index];
    return asSection(found, fallbackById.get(id) ?? fallback.sections[0]!);
  });
  return {
    title: typeof row.title === "string" && row.title.trim() ? row.title.trim().slice(0, 80) : fallback.title,
    mood: typeof row.mood === "string" && row.mood.trim() ? row.mood.trim().slice(0, 80) : fallback.mood,
    key: typeof row.key === "string" && KEY_RE.test(row.key.trim()) ? row.key.trim() : fallback.key,
    scale,
    bpm: Number.isFinite(bpmRaw) ? clamp(Math.round(bpmRaw), 48, 150) : fallback.bpm,
    genre,
    kit,
    mixer,
    sections,
    lyrics: typeof row.lyrics === "string" && row.lyrics.trim() ? row.lyrics.trim().slice(0, 400) : fallback.lyrics,
    vowel: asVocalVowel(row.vowel, fallback.vowel ?? "ooh"),
    source: "model",
    ensemble: parseEnsembleVoices(row.ensemble ?? row.instruments).length ? parseEnsembleVoices(row.ensemble ?? row.instruments) : fallback.ensemble,
    instruments: parseEnsembleVoices(row.instruments ?? row.ensemble).length ? parseEnsembleVoices(row.instruments ?? row.ensemble) : fallback.instruments,
    warmth: typeof row.warmth === "number" ? clamp(row.warmth, 0, 1) : fallback.warmth,
    cutoff: typeof row.cutoff === "number" ? clamp(row.cutoff, 400, 6000) : fallback.cutoff,
    drumPresence: typeof row.drumPresence === "number" ? clamp(row.drumPresence, 0, 1) : fallback.drumPresence,
    dynamics: row.dynamics === "breathing" || row.dynamics === "steady" || row.dynamics === "swell" || row.dynamics === "pulse" ? row.dynamics : fallback.dynamics,
    moodIntent: typeof row.moodIntent === "string" ? fallback.moodIntent : fallback.moodIntent,
    pitch: fallback.pitch,
  };
}

export function parseCoproducePayload(raw: unknown, fallback: CoproduceResult): CoproduceResult {
  let data: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    try { data = JSON.parse(trimmed); } catch { return fallback; }
  }
  if (!data || typeof data !== "object") return fallback;
  const row = data as Record<string, unknown>;
  const reply = typeof row.reply === "string" && row.reply.trim() ? row.reply.trim().slice(0, 400) : fallback.reply;
  const arrangement = parseArrangement(row.arrangement ?? row, fallback.arrangement);
  return { reply, arrangement };
}

function localReply(prompt: string, lang: "en" | "ar", arrangement: MusicArrangement): string {
  if (lang === "ar") {
    return `جهّزت «${arrangement.title}» على ${arrangement.bpm} نبضة. يمكننا تعديل أي مقطع معاً.`;
  }
  const bit = prompt.trim() ? " I kept space for your voice." : "";
  return `I sketched “${arrangement.title}” at ${arrangement.bpm} BPM in ${arrangement.key}.${bit}`;
}

export function localCoproduce(input: {
  prompt?: string;
  lang?: "en" | "ar";
  genre?: MusicGenre;
  current?: MusicArrangement | null;
  preferences?: MusicPreferenceHint | null;
}): CoproduceResult {
  const lang = input.lang === "ar" ? "ar" : "en";
  const prompt = (input.prompt ?? "").trim();
  const intent = inferMusicIntent(prompt, input.preferences);
  let arrangement = arrangementPreset({ prompt, lang, genre: input.genre, current: input.current, preferences: input.preferences });
  const lower = prompt.toLowerCase();
  if (input.current && /\b(chorus|bigger|strings|drums)\b/u.test(lower) && intent.mood === "default") {
    arrangement = applyIntentToArrangement({
      ...input.current,
      title: input.current.title,
      mixer: {
        ...input.current.mixer,
        chords: { ...input.current.mixer.chords, volume: 0.78 },
        drums: { ...input.current.mixer.drums, volume: 0.7, mute: false },
      },
      kit: input.current.genre === "classical"
        ? { ...input.current.kit, chords: "strings", drums: "timpani" }
        : { ...input.current.kit, chords: "pad", drums: "lofi" },
      source: "preset",
    }, { ...intent, drums: true, drumPresence: 0.7 });
  } else if (input.current && /\b(slow|strip|piano and my voice|just piano|softer|sleep)\b/u.test(lower)) {
    arrangement = applyIntentToArrangement({
      ...arrangement,
      bpm: intent.mood === "sleep" ? intent.bpm : clamp(input.current.bpm - 12, 48, 150),
    }, intent.mood === "default" ? { ...intent, mood: "sleep", bpm: clamp(input.current.bpm - 12, 52, 64), drums: false, drumPresence: 0, warmth: 0.84, cutoff: 1400, dynamics: "breathing", vowel: "ooh" } : intent);
  } else if (input.current && prompt && /\b(remix|twist|warmer|softer|slower)\b/u.test(lower) && !matchPublicDomainMelody(prompt)) {
    arrangement = { ...arrangement, title: input.current.title };
  }
  if (intent.ensemble.length) arrangement = { ...arrangement, ensemble: intent.ensemble, instruments: intent.ensemble };
  return { reply: localReply(prompt, lang, arrangement), arrangement };
}

export async function generateCoproduce(
  input: { prompt?: string; lang: "en" | "ar"; genre?: MusicGenre; current?: MusicArrangement | null; history?: Array<{ role: "user" | "sophia"; text: string }>; preferences?: MusicPreferenceHint | null },
  model?: CompanionModelFn | null,
): Promise<CoproduceResult> {
  const fallback = localCoproduce(input);
  const intent = inferMusicIntent(input.prompt ?? "", input.preferences);
  if (!model) return fallback;
  try {
    const matched = matchPublicDomainMelody(input.prompt ?? "");
    const system = [
      "You are Sophia, a studio co-producer. Return ONLY compact JSON with keys reply and arrangement.",
      "reply is one or two short sentences.",
      "arrangement has title, mood, key, scale, bpm, genre, kit, mixer, sections, lyrics, ensemble.",
      "genre is classical, cinematic, modern, acoustic, or synth. scale is major, minor, harmonic, dorian, phrygian, cinematic, or pentatonic. bpm 48-150.",
      "Sleep/lullaby: 54-62 BPM, major-7/add9 or warm minor-9, zero drums, warm low-pass. Focus: steady gentle pulse. Cinematic: swelling strings.",
      "ensemble is [{instrument, count, role, panSpread, gain}] using flute, violin, viola, cello, harp, felt_piano, electric_piano, acoustic_guitar, choir, warm_pad, sub_bass, soft_percussion, celesta, clarinet.",
      "kit lead/chords/bass/drums use piano, strings, harp, choir, timpani, rhodes, synth, sub, lofi, or pad.",
      "sections is an array of intro, verse, chorus, bridge, outro with bars, chords, melody, bass, drums, lyrics, cue.",
      "melody and bass notes MUST be note-level {note, beats, velocity, startBeat} with exact MIDI scientific pitch like C4, beat positions, durations, and velocities.",
      "If the user asks for a public-domain song (Twinkle Twinkle Little Star, Für Elise, Canon in D, Amazing Grace, Silent Night, Ode to Joy), write THAT exact melody — never a generic substitute.",
      "Custom prompts must yield a distinct original melody, harmony, and arrangement. Never ignore the prompt or reuse a stock loop.",
      "Leave space for the user's sung vocal. Do not copy copyrighted commercial recordings.",
      matched ? `Required lead melody notes in order: ${matched.melody.map((row) => row.note).join(" ")}.` : "",
      input.lang === "ar" ? "reply, title, mood, lyrics and cues in Modern Standard Arabic." : "reply, title, mood, lyrics and cues in English.",
    ].filter(Boolean).join(" ");
    const user = JSON.stringify({
      prompt: (input.prompt ?? "").slice(0, 2000),
      intent: { mood: intent.mood, bpm: intent.bpm, drums: intent.drums, ensemble: intent.ensemble, chords: intent.chords },
      preferences: input.preferences ?? null,
      genre: fallback.arrangement.genre,
      current: input.current ?? null,
      history: (input.history ?? []).slice(-6),
    });
    const text = await model({ purpose: "companion:music-coproduce", system, user, maxTokens: 4000 });
    const parsed = parseCoproducePayload(text, fallback);
    const ensemble = intent.ensemble.length ? intent.ensemble : parsed.arrangement.ensemble ?? parseEnsemble(input.prompt ?? "");
    let arrangement = applyIntentToArrangement({ ...parsed.arrangement, ensemble, instruments: ensemble, source: parsed.arrangement.source }, intent);
    if (matched) {
      const faithful = arrangementFromPublicDomain(input.lang, input.prompt ?? "", matched, arrangement.genre);
      const lead = arrangement.sections[1]?.melody?.map((row) => row.note).join(" ") ?? "";
      const expected = matched.melody.slice(0, 7).map((row) => row.note).join(" ");
      if (!lead.includes(expected.split(" ")[0]!) || matched.melody.filter((row, index) => arrangement.sections[1]?.melody[index]?.note === row.note).length < 6) {
        arrangement = { ...faithful, source: parsed.arrangement.source === "model" ? "model" : "preset" };
      } else {
        arrangement = {
          ...arrangement,
          title: matched.title,
          sections: arrangement.sections.map((section) => ({ ...section, melody: faithful.sections[0]!.melody, bass: faithful.sections[0]!.bass, chords: faithful.sections[0]!.chords })),
        };
      }
    }
    return { reply: parsed.reply, arrangement };
  } catch {
    return fallback;
  }
}

export function isMusicArrangement(value: unknown): value is MusicArrangement {
  if (!value || typeof value !== "object") return false;
  const row = value as MusicArrangement;
  return typeof row.title === "string" && typeof row.bpm === "number" && Array.isArray(row.sections) && row.sections.length >= 3;
}
