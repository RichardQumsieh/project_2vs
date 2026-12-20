/** Shared music types and tiny helpers for Ambient Stay playback. No React Native. */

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
