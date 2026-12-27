/** Shared music types and tiny helpers for Ambient Stay playback. No React Native. */

import { inferMusicIntent, parseEnsemble, type EnsembleVoice, type MusicIntent, type PitchAutoParams } from "./music-intent";
import { matchPublicDomainMelody, type PublicDomainMelody } from "./public-domain-melodies";

export type { EnsembleVoice, MusicIntent, PitchAutoParams };

export type MusicStyle = "humming" | "piano" | "lofi" | "acoustic" | "choir";
export type MusicVowel = "mmm" | "ooh" | "ahh";
export type SpatialMode = "stereo" | "wide";

export type MusicNote = { note: string; beats: number; velocity: number };
export type HumPoint = { t: number; hz: number; vowel: MusicVowel; gain: number };

export type MusicComposition = {
  title: string;
  mood: string;
  key: string;
  bpm: number;
  style: MusicStyle;
  chordProgression: string[];
  melody: MusicNote[];
  hummingContour: HumPoint[];
  lyrics: string | null;
  percussion: boolean;
  source: "model" | "preset";
};

export type MusicResponse = {
  composition: MusicComposition;
  cached: boolean;
  remainingToday: number;
  dailyLimit: number;
  capped?: boolean;
  tokenCost: number;
};

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteFrequency(note: string): number {
  const match = /^([A-G])(#|b)?([0-8])$/.exec(note);
  if (!match) return 220;
  let semitone = NOTE_INDEX[match[1]!] ?? 9;
  if (match[2] === "#") semitone += 1;
  if (match[2] === "b") semitone -= 1;
  const midi = 12 * (Number(match[3]) + 1) + semitone;
  return 440 * 2 ** ((midi - 69) / 12);
}

export function chordTones(symbol: string): string[] {
  const match = /^([A-G](?:#|b)?)(.*)$/.exec(symbol.trim());
  if (!match) return ["A3", "C4", "E4"];
  const root = match[1]!;
  const quality = (match[2] ?? "").toLowerCase();
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const flats: Record<string, string> = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
  const normalized = flats[root] ?? root;
  const start = names.indexOf(normalized);
  if (start < 0) return ["A3", "C4", "E4"];
  const minor = quality.includes("min") || quality === "m" || quality.startsWith("m");
  const third = minor ? 3 : 4;
  const fifth = 7;
  const seventh = quality.includes("maj7") ? 11 : quality.includes("7") || quality.includes("9") ? 10 : quality.includes("6") ? 9 : null;
  const ninth = quality.includes("9") ? 14 : null;
  const intervals = [0, third, fifth, ...(seventh !== null ? [seventh] : []), ...(ninth !== null ? [ninth] : [])];
  return intervals.map((interval, index) => {
    const midi = start + interval;
    const name = names[midi % 12]!;
    const octave = 3 + Math.floor(midi / 12) + (index === 0 ? 0 : 0);
    return name + String(octave);
  });
}

export function isMusicComposition(value: unknown): value is MusicComposition {
  if (!value || typeof value !== "object") return false;
  const row = value as MusicComposition;
  return typeof row.title === "string" && Array.isArray(row.melody) && Array.isArray(row.chordProgression) && typeof row.bpm === "number";
}

export const ROOM_IDS = ["fireplace", "loft", "lounge", "observatory"] as const;
export type RoomId = (typeof ROOM_IDS)[number];
export const TRACK_IDS = ["voice", "lead", "ensemble", "chords", "bass", "drums", "harmony", "import", "ambience", "master"] as const;
export type TrackId = (typeof TRACK_IDS)[number];
export const SECTION_IDS = ["intro", "verse", "chorus", "bridge", "outro"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export const MUSIC_SCALES = ["major", "minor", "harmonic", "dorian", "phrygian", "cinematic", "pentatonic"] as const;
export type MusicScale = (typeof MUSIC_SCALES)[number];
export const MUSIC_GENRES = ["classical", "cinematic", "modern", "acoustic", "synth"] as const;
export type MusicGenre = (typeof MUSIC_GENRES)[number];
export type InstrumentKit = "piano" | "strings" | "harp" | "choir" | "timpani" | "rhodes" | "synth" | "sub" | "lofi" | "pad";
export type VocalFx = "clean" | "warmth" | "hall" | "doubler";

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
export type TrackMix = { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };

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

export type CoproduceResponse = {
  reply: string;
  arrangement: MusicArrangement;
  cached: boolean;
  remainingToday: number;
  dailyLimit: number;
  capped?: boolean;
  tokenCost: number;
  engine?: "studio" | "neural";
  neural?: { engine: "studio" | "neural"; provider: string; audioBase64: string | null; mimeType: string | null; detail: string; modelId?: string | null };
  /** My files artifact that holds the rendered song in the cloud. */
  audioArtifactId?: string | null;
};

export type HumMelodyNote = {
  midi: number;
  startBeat: number;
  durationBeats: number;
  velocity: number;
};

export type HumToMusicResponse = {
  reply: string;
  arrangement: MusicArrangement;
  detected: { key: string; scale: string; bpm: number; match?: string };
  cached: boolean;
  remainingToday: number;
  dailyLimit: number;
  capped?: boolean;
  tokenCost: number;
};

export type SavedSong = {
  id: string;
  title: string;
  updatedAt: string;
  arrangement: MusicArrangement;
  vocalUri: string | null;
  neuralUri?: string | null;
  engine?: "studio" | "neural";
  modelId?: string | null;
  favorite?: boolean;
  /** My files artifact that holds this song in the cloud (set when saved or after the one-time import). */
  audioArtifactId?: string | null;
};

const SCALE_STEPS: Record<MusicScale, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  cinematic: [0, 2, 3, 5, 7, 8, 11],
  pentatonic: [0, 2, 4, 7, 9],
};

const KEY_ROOT: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function roomForAmbient(kind: "rain" | "cafe" | "fireplace" | "wind"): RoomId {
  if (kind === "fireplace") return "fireplace";
  if (kind === "cafe") return "lounge";
  if (kind === "wind") return "observatory";
  return "loft";
}

export function ambientForRoom(room: RoomId): "rain" | "cafe" | "fireplace" | "wind" {
  if (room === "fireplace") return "fireplace";
  if (room === "lounge") return "cafe";
  if (room === "observatory") return "wind";
  return "rain";
}

export function keyRootSemitone(key: string): number {
  const match = /^([A-G](?:#|b)?)/.exec(key.trim());
  return match ? (KEY_ROOT[match[1]!] ?? 9) : 9;
}

export function scaleNotes(key: string, scale: MusicScale, octave = 4): string[] {
  const root = keyRootSemitone(key);
  return (SCALE_STEPS[scale] ?? SCALE_STEPS.minor).map((step) => {
    const midi = root + step;
    return NOTE_NAMES[midi % 12]! + String(octave + Math.floor(midi / 12));
  });
}

export function defaultMixer(): Record<TrackId, TrackMix> {
  return {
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
}

export function completeMixer(mixer?: Partial<Record<TrackId, TrackMix>> | Record<string, TrackMix> | null): Record<TrackId, TrackMix> {
  const base = defaultMixer();
  const next = { ...base };
  for (const id of TRACK_IDS) {
    const row = mixer?.[id];
    if (row) next[id] = { ...base[id], ...row };
  }
  return next;
}

function drumPattern(genre: MusicGenre, bars: number, sparse: boolean, enabled = true): DrumHit[] {
  if (!enabled) return [];
  const hits: DrumHit[] = [];
  for (let step = 0; step < bars * 8; step++) {
    if (genre === "classical" || genre === "cinematic" || genre === "acoustic") {
      if (!sparse && step % 8 === 0) hits.push({ step, voice: "timpani", velocity: 0.55 });
      if (!sparse && step % 4 === 2) hits.push({ step, voice: "brush", velocity: 0.28 });
    } else {
      if (step % 8 === 0) hits.push({ step, voice: "kick", velocity: sparse ? 0.4 : 0.72 });
      if (!sparse && step % 8 === 4) hits.push({ step, voice: "snare", velocity: 0.58 });
      hits.push({ step, voice: "hat", velocity: step % 2 === 0 ? 0.32 : 0.18 });
    }
  }
  return hits;
}

export function inferGenre(prompt: string, fallback: MusicGenre = "modern"): MusicGenre {
  const text = prompt.toLowerCase();
  if (/\b(cinematic|film score|trailer|epic)\b/u.test(text) || /سينما|ملحم/.test(prompt)) return "cinematic";
  if (/\b(acoustic|folk|guitar|unplugged)\b/u.test(text) || /أكوستيك|اكوستيك/.test(prompt)) return "acoustic";
  if (/\b(dreamy synth|synthwave|ambient synth)\b/u.test(text) || /سينث/.test(prompt)) return "synth";
  if (/\b(classical|chopin|nocturne|orchestra|cello|harp|choir|timpani)\b/u.test(text) || /كلاسيك|تشيلو|قيثارة|جوقة/.test(prompt)) return "classical";
  if (/\b(r&b|rnb|lo-?fi|trap|pop|modern|808|rhodes|synth|beat)\b/u.test(text) || /حديث|لو فاي|لو-فاي/.test(prompt)) return "modern";
  return fallback;
}

function hashPrompt(prompt: string) {
  let hash = 2166136261;
  for (let i = 0; i < prompt.length; i++) hash = Math.imul(hash ^ prompt.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function originalMelodyFromPrompt(prompt: string, classical: boolean, sleep: boolean): { melody: ArrangeNote[]; bass: ArrangeNote[]; chords: string[]; key: string; scale: MusicScale } {
  const seed = hashPrompt(prompt || "original");
  const roots = classical ? ["C", "G", "D", "A", "F"] : ["A", "E", "D", "G", "C"];
  const root = roots[seed % roots.length]!;
  const scale: MusicScale = sleep ? "major" : classical ? "cinematic" : ((seed >> 3) % 2 === 0 ? "minor" : "dorian");
  const notes = scaleNotes(`${root} ${scale === "major" ? "major" : "minor"}`, scale === "cinematic" ? "minor" : scale, 4);
  const melody: ArrangeNote[] = [];
  let t = 0;
  for (let i = 0; i < 8; i++) {
    const pick = notes[(seed + i * 3) % notes.length]!;
    const beats = sleep ? 2 : ((seed >> i) & 1) === 0 ? 1 : 0.5;
    melody.push({ note: pick, beats, velocity: sleep ? 0.4 : 0.52 + ((seed >> i) % 5) * 0.04, startBeat: t });
    t += beats;
  }
  const bassRoot = notes[0]!.replace(/\d/, "2");
  const bass = [
    { note: bassRoot, beats: 2, velocity: 0.55, startBeat: 0 },
    { note: notes[4]?.replace(/\d/, "2") ?? bassRoot, beats: 2, velocity: 0.52, startBeat: 2 },
    { note: notes[3]?.replace(/\d/, "2") ?? bassRoot, beats: 2, velocity: 0.54, startBeat: 4 },
    { note: notes[4]?.replace(/\d/, "2") ?? bassRoot, beats: 2, velocity: 0.5, startBeat: 6 },
  ];
  const chords = sleep ? [`${root}maj7`, `${root}add9`, "Fmaj7", "Cmaj7"] : classical ? [`${root}m`, "Ab", "Fm", "G"] : [`${root}m9`, "Fmaj7", "Cmaj7", "Em7"];
  return { melody, bass, chords, key: `${root} ${scale === "major" ? "major" : "minor"}`, scale };
}

function kitForPrompt(prompt: string, resolved: MusicGenre, ensemble: EnsembleVoice[]): MusicArrangement["kit"] {
  const text = prompt.toLowerCase();
  if (/\b(lullaby|harp|celesta)\b/u.test(text)) return { lead: "harp", chords: "harp", bass: "strings", drums: "timpani" };
  if (/\b(choir|cinematic piano)\b/u.test(text)) return { lead: "piano", chords: "choir", bass: "sub", drums: "timpani" };
  if (/\b(strings?|flute|orchestra)\b/u.test(text)) return { lead: "strings", chords: "strings", bass: "strings", drums: "timpani" };
  if (ensemble.some((voice) => voice.instrument === "violin")) return { lead: "strings", chords: "strings", bass: "strings", drums: "timpani" };
  if (resolved === "cinematic") return { lead: "strings", chords: "choir", bass: "sub", drums: "timpani" };
  if (resolved === "acoustic") return { lead: "piano", chords: "harp", bass: "strings", drums: "timpani" };
  if (resolved === "synth") return { lead: "synth", chords: "pad", bass: "sub", drums: "lofi" };
  if (resolved === "classical") return { lead: "piano", chords: "strings", bass: "strings", drums: "timpani" };
  return { lead: "rhodes", chords: "pad", bass: "sub", drums: "lofi" };
}

function arrangementFromPublicDomain(lang: "en" | "ar", prompt: string, piece: PublicDomainMelody, genre?: MusicGenre): MusicArrangement {
  const intent = inferMusicIntent(prompt);
  const resolved = genre ?? piece.genre;
  const ensemble = intent.ensemble.length ? intent.ensemble : parseEnsemble(prompt);
  const mixer = defaultMixer();
  if (/\b(lullaby|sleep)\b/u.test(prompt.toLowerCase()) || intent.mood === "sleep") {
    mixer.drums = { ...mixer.drums, mute: true, volume: 0 };
  }
  const melody = piece.melody.map((row) => ({ note: row.note, beats: row.beats, velocity: row.velocity, startBeat: row.startBeat }));
  const bass = piece.bass.map((row) => ({ note: row.note, beats: row.beats, velocity: row.velocity, startBeat: row.startBeat }));
  const make = (id: SectionId, bars: number, sparse: boolean): ArrangementSection => ({
    id, bars, chords: piece.chords, melody, bass, drums: drumPattern(resolved, bars, sparse, intent.mood !== "sleep"), lyrics: null, cue: piece.title,
  });
  return {
    title: piece.title,
    mood: lang === "ar" ? "لحن معروف بتوزيع جديد" : "faithful public-domain melody, new arrangement",
    key: piece.key,
    scale: piece.scale,
    bpm: piece.bpm,
    genre: resolved,
    kit: kitForPrompt(prompt, resolved, ensemble),
    mixer,
    sections: [make("intro", 4, true), make("verse", 8, false), make("chorus", 8, false), make("bridge", 4, true), make("outro", 4, true)],
    lyrics: null,
    source: "preset",
    ensemble,
    instruments: ensemble,
    warmth: intent.warmth,
    cutoff: intent.cutoff,
    drumPresence: intent.drumPresence,
    dynamics: intent.dynamics,
    moodIntent: intent.mood,
    vowel: intent.vowel,
  };
}

export function localArrangement(lang: "en" | "ar", prompt = "", genre?: MusicGenre): MusicArrangement {
  const matched = matchPublicDomainMelody(prompt);
  if (matched) return arrangementFromPublicDomain(lang, prompt, matched, genre);
  const intent = inferMusicIntent(prompt);
  const resolved = genre && intent.mood === "default" ? genre : intent.genre;
  const classical = resolved === "classical" || resolved === "cinematic" || resolved === "acoustic";
  const original = originalMelodyFromPrompt(prompt, classical, intent.mood === "sleep");
  const bpm = intent.bpm;
  const melody = original.melody;
  const bass = original.bass;
  const chords = intent.mood === "default" ? original.chords : intent.chords;
  const lyric = lang === "ar" ? "أبحث عن سكينة بين الأنفاس." : "I look for peace between each breath.";
  const make = (id: SectionId, bars: number, sparse: boolean, line: string | null): ArrangementSection => ({
    id, bars, chords, melody, bass, drums: drumPattern(resolved, bars, sparse, intent.drums), lyrics: line, cue: line,
  });
  const titleBit = prompt.trim().slice(0, 42);
  const mixer = defaultMixer();
  if (!intent.drums) mixer.drums = { ...mixer.drums, mute: true, volume: 0 };
  const ensemble = intent.ensemble.length ? intent.ensemble : parseEnsemble(prompt);
  return {
    title: titleBit ? ((lang === "ar" ? "جلسة: " : "Session: ") + titleBit) : (lang === "ar" ? (intent.mood === "sleep" ? "مشهد نوم عميق" : classical ? "نوكتورن هادئ" : "ليل دافئ") : (intent.mood === "sleep" ? "Deep Sleep Soundscape" : classical ? "Quiet Nocturne" : "Warm Midnight")),
    mood: lang === "ar" ? "هادئ ودافئ" : intent.mood === "sleep" ? "soft sleep warmth" : classical ? "tender and spacious" : "warm and late-night",
    key: intent.mood === "default" ? original.key : intent.key,
    scale: intent.mood === "default" ? original.scale : intent.scale,
    bpm,
    genre: resolved,
    kit: kitForPrompt(prompt, resolved, ensemble),
    mixer,
    sections: [
      make("intro", 4, true, null),
      make("verse", 8, false, lyric),
      make("chorus", 8, false, lyric),
      make("bridge", 4, true, lyric),
      make("outro", 4, true, null),
    ],
    lyrics: lyric,
    source: "preset",
    ensemble,
    instruments: ensemble,
    warmth: intent.warmth,
    cutoff: intent.cutoff,
    drumPresence: intent.drumPresence,
    dynamics: intent.dynamics,
    moodIntent: intent.mood,
    vowel: intent.vowel,
  };
}

export function localCoproduce(lang: "en" | "ar", prompt: string, current?: MusicArrangement | null): { reply: string; arrangement: MusicArrangement } {
  const intent = inferMusicIntent(prompt);
  const remix = Boolean(current && /\b(remix|twist|warmer|softer|slower|bigger chorus)\b/i.test(prompt));
  const arrangement = remix && current
    ? { ...localArrangement(lang, prompt, inferGenre(prompt, current.genre)), title: matchPublicDomainMelody(prompt)?.title ?? current.title }
    : localArrangement(lang, prompt, intent.mood === "default" ? current?.genre : intent.genre);
  const reply = lang === "ar"
    ? `جهّزت «${arrangement.title}» على ${arrangement.bpm} نبضة. يمكننا تعديل أي مقطع معاً.`
    : `I sketched “${arrangement.title}” at ${arrangement.bpm} BPM in ${arrangement.key}. I kept space for your voice.`;
  return { reply, arrangement };
}

export function isMusicArrangement(value: unknown): value is MusicArrangement {
  if (!value || typeof value !== "object") return false;
  const row = value as MusicArrangement;
  return typeof row.title === "string" && typeof row.bpm === "number" && Array.isArray(row.sections) && row.sections.length >= 3;
}

export function arrangementFromComposition(piece: MusicComposition, lang: "en" | "ar"): MusicArrangement {
  const genre: MusicGenre = piece.style === "piano" || piece.style === "choir" ? "classical" : "modern";
  const base = localArrangement(lang, piece.title, genre);
  return {
    ...base,
    title: piece.title,
    mood: piece.mood,
    key: piece.key,
    bpm: Math.max(55, Math.min(150, piece.bpm)),
    lyrics: piece.lyrics,
    sections: base.sections.map((section, index) => index === 1 ? { ...section, chords: piece.chordProgression, melody: piece.melody, lyrics: piece.lyrics } : section),
    source: piece.source,
  };
}

export function localMusicPreset(style: MusicStyle, lang: "en" | "ar", prompt = ""): MusicComposition {
  const titles = {
    humming: lang === "ar" ? "همهمة لطيفة" : "Gentle Humming",
    piano: lang === "ar" ? "بيانو آخر الليل" : "Late-Night Piano",
    lofi: lang === "ar" ? "لو-فاي دافئ" : "Warm Lo-Fi",
    acoustic: lang === "ar" ? "أكوستيك متفائل" : "Hopeful Acoustic",
    choir: lang === "ar" ? "جوقة هادئة" : "Ambient Choir",
  } as const;
  const melody = style === "piano"
    ? [{ note: "E4", beats: 1, velocity: 0.62 }, { note: "G4", beats: 1, velocity: 0.58 }, { note: "A4", beats: 1.5, velocity: 0.66 }, { note: "C4", beats: 2, velocity: 0.64 }]
    : style === "choir"
      ? [{ note: "D4", beats: 2, velocity: 0.5 }, { note: "F4", beats: 2, velocity: 0.52 }, { note: "A4", beats: 2, velocity: 0.56 }, { note: "D4", beats: 2, velocity: 0.5 }]
      : [{ note: "A3", beats: 1.5, velocity: 0.46 }, { note: "C4", beats: 1.5, velocity: 0.5 }, { note: "E4", beats: 2, velocity: 0.54 }, { note: "A3", beats: 2, velocity: 0.44 }];
  const bpm = style === "choir" ? 60 : style === "acoustic" ? 84 : style === "lofi" ? 78 : 70;
  let t = 0;
  const hummingContour = melody.flatMap((row) => {
    const hz = noteFrequency(row.note);
    const start = { t, hz, vowel: (style === "choir" ? "ahh" : "mmm") as MusicVowel, gain: 0.4 };
    t += row.beats * (60 / bpm);
    return [start, { t: Math.max(0, t - 0.04), hz, vowel: start.vowel, gain: 0.1 }];
  });
  return {
    title: prompt.trim() ? titles[style] + ": " + prompt.trim().slice(0, 42) : titles[style],
    mood: lang === "ar" ? "هادئ ودافئ" : "quiet and warm",
    key: style === "piano" ? "C major" : style === "acoustic" ? "G major" : "A minor",
    bpm,
    style,
    chordProgression: style === "piano" ? ["Cmaj7", "Am7", "Fmaj7", "G6"] : style === "acoustic" ? ["G", "D", "Em", "C"] : ["Am", "F", "C", "G"],
    melody,
    hummingContour,
    lyrics: lang === "ar" ? "همهمة خفيفة، كأن الليل يطمئنك." : "A quiet hum, as if the night were keeping you company.",
    percussion: style === "lofi" || style === "acoustic",
    source: "preset",
  };
}
