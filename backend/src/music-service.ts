/**
 * Low-cost Ambient Stay composer: structured songs and hummed tracks.
 * AI is optional. Every request has a deterministic local preset so playback
 * never depends on a model, a token budget, or network availability.
 */

import type { CompanionModelFn } from "./companion-service.js";

export const MUSIC_DAILY_LIMIT = 12;

export const MUSIC_STYLES = ["humming", "piano", "lofi", "acoustic", "choir"] as const;
export type MusicStyle = (typeof MUSIC_STYLES)[number];
export type MusicVowel = "mmm" | "ooh" | "ahh";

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

const NOTE_RE = /^[A-G](?:#|b)?[0-8]$/;
const KEY_RE = /^[A-G](?:#|b)?(?:\s?(?:maj|min|major|minor|m))?$/i;

const STYLE_HINT: Record<MusicStyle, { en: string; ar: string; bpm: number; percussion: boolean }> = {
  humming: { en: "Gentle Humming", ar: "همهمة لطيفة", bpm: 68, percussion: false },
  piano: { en: "Late-Night Piano", ar: "بيانو آخر الليل", bpm: 72, percussion: false },
  lofi: { en: "Warm Lo-Fi", ar: "لو-فاي دافئ", bpm: 78, percussion: true },
  acoustic: { en: "Hopeful Acoustic", ar: "أكوستيك متفائل", bpm: 84, percussion: true },
  choir: { en: "Ambient Choir", ar: "جوقة هادئة", bpm: 60, percussion: false },
};

export function isMusicStyle(value: string): value is MusicStyle {
  return (MUSIC_STYLES as readonly string[]).includes(value);
}

export function inferMusicStyle(prompt: string, fallback: MusicStyle = "humming"): MusicStyle {
  const text = prompt.toLowerCase();
  if (/\b(choir|choral|voices|جوقة)\b/u.test(text) || /جوقة/.test(prompt)) return "choir";
  if (/\b(lo-?fi|lofi|beats)\b/u.test(text) || /لو فاي|لو-فاي/.test(prompt)) return "lofi";
  if (/\b(piano|rhodes|keys)\b/u.test(text) || /بيانو/.test(prompt)) return "piano";
  if (/\b(acoustic|guitar|hopeful|folk)\b/u.test(text) || /أكوستيك|امل|أمل/.test(prompt)) return "acoustic";
  if (/\b(hum|humming|mmm|ooh)\b/u.test(text) || /همهم|دندن/.test(prompt)) return "humming";
  return fallback;
}

function noteHz(note: string): number {
  const match = /^([A-G])(#|b)?([0-8])$/.exec(note);
  if (!match) return 220;
  const names: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = names[match[1]!] ?? 9;
  if (match[2] === "#") semitone += 1;
  if (match[2] === "b") semitone -= 1;
  const midi = 12 * (Number(match[3]) + 1) + semitone;
  return 440 * 2 ** ((midi - 69) / 12);
}

function contourFromMelody(melody: MusicNote[], bpm: number, style: MusicStyle): HumPoint[] {
  const beat = 60 / Math.max(40, bpm);
  const vowels: MusicVowel[] = style === "choir" ? ["ahh", "ooh", "mmm"] : style === "humming" ? ["mmm", "ooh", "mmm"] : ["ooh", "mmm", "ahh"];
  const points: HumPoint[] = [];
  let t = 0;
  melody.forEach((row, index) => {
    const hz = noteHz(row.note);
    const vowel = vowels[index % vowels.length]!;
    points.push({ t, hz, vowel, gain: 0.18 + row.velocity * 0.55 });
    t += row.beats * beat;
    points.push({ t: Math.max(t - 0.04, 0), hz, vowel, gain: 0.08 });
  });
  return points;
}

function presetMelody(style: MusicStyle): MusicNote[] {
  if (style === "piano") {
    return [
      { note: "E4", beats: 1, velocity: 0.62 }, { note: "G4", beats: 1, velocity: 0.58 },
      { note: "A4", beats: 1.5, velocity: 0.66 }, { note: "G4", beats: 0.5, velocity: 0.5 },
      { note: "E4", beats: 1, velocity: 0.6 }, { note: "D4", beats: 1, velocity: 0.54 },
      { note: "C4", beats: 2, velocity: 0.64 },
    ];
  }
  if (style === "lofi") {
    return [
      { note: "A4", beats: 0.75, velocity: 0.5 }, { note: "C5", beats: 0.75, velocity: 0.48 },
      { note: "E5", beats: 1, velocity: 0.56 }, { note: "D5", beats: 0.5, velocity: 0.44 },
      { note: "C5", beats: 1, velocity: 0.5 }, { note: "A4", beats: 1, velocity: 0.46 },
      { note: "G4", beats: 2, velocity: 0.52 },
    ];
  }
  if (style === "acoustic") {
    return [
      { note: "G4", beats: 1, velocity: 0.64 }, { note: "B4", beats: 1, velocity: 0.6 },
      { note: "D5", beats: 1, velocity: 0.7 }, { note: "B4", beats: 1, velocity: 0.58 },
      { note: "A4", beats: 1, velocity: 0.62 }, { note: "G4", beats: 1, velocity: 0.56 },
      { note: "E4", beats: 2, velocity: 0.66 },
    ];
  }
  if (style === "choir") {
    return [
      { note: "D4", beats: 2, velocity: 0.5 }, { note: "F4", beats: 2, velocity: 0.52 },
      { note: "A4", beats: 2, velocity: 0.56 }, { note: "G4", beats: 2, velocity: 0.5 },
      { note: "F4", beats: 2, velocity: 0.48 }, { note: "D4", beats: 2, velocity: 0.5 },
    ];
  }
  return [
    { note: "A3", beats: 1.5, velocity: 0.46 }, { note: "C4", beats: 1.5, velocity: 0.5 },
    { note: "E4", beats: 2, velocity: 0.54 }, { note: "D4", beats: 1, velocity: 0.48 },
    { note: "C4", beats: 2, velocity: 0.5 }, { note: "A3", beats: 2, velocity: 0.44 },
  ];
}

function presetChords(style: MusicStyle): string[] {
  if (style === "piano") return ["Cmaj7", "Am7", "Fmaj7", "G6"];
  if (style === "lofi") return ["Am9", "Fmaj7", "Cmaj7", "Em7"];
  if (style === "acoustic") return ["G", "D", "Em", "C"];
  if (style === "choir") return ["Dm", "Bb", "F", "C"];
  return ["Am", "F", "C", "G"];
}

function presetKey(style: MusicStyle): string {
  if (style === "piano") return "C major";
  if (style === "lofi") return "A minor";
  if (style === "acoustic") return "G major";
  if (style === "choir") return "D minor";
  return "A minor";
}

function presetLyrics(style: MusicStyle, lang: "en" | "ar"): string {
  if (lang === "ar") {
    if (style === "choir") return "نبقى هنا بهدوء، والنور خافت يكفي.";
    if (style === "acoustic") return "خطوة صغيرة تكفي، والصباح يعرف الطريق.";
    if (style === "piano") return "المدينة تهدأ، وأنا أرتّب أنفاسي.";
    if (style === "lofi") return "كوب دافئ، ونافذة، ولا عجلة.";
    return "همهمة خفيفة، كأن الليل يطمئنك.";
  }
  if (style === "choir") return "Stay a while. The light is low and kind.";
  if (style === "acoustic") return "One small step is enough. Morning knows the way.";
  if (style === "piano") return "The city softens. I gather my breath.";
  if (style === "lofi") return "A warm cup, a window, no hurry at all.";
  return "A quiet hum, as if the night were keeping you company.";
}

export function musicPreset(input: { style?: MusicStyle; prompt?: string; lang?: "en" | "ar" }): MusicComposition {
  const lang = input.lang === "ar" ? "ar" : "en";
  const style = input.style && isMusicStyle(input.style) ? input.style : inferMusicStyle(input.prompt ?? "", "humming");
  const hint = STYLE_HINT[style];
  const melody = presetMelody(style);
  const promptBit = (input.prompt ?? "").trim().slice(0, 42);
  const title = promptBit
    ? (lang === "ar" ? `${hint.ar}: ${promptBit}` : `${hint.en}: ${promptBit}`)
    : (lang === "ar" ? hint.ar : hint.en);
  return {
    title,
    mood: lang === "ar" ? "هادئ ودافئ" : "quiet and warm",
    key: presetKey(style),
    bpm: hint.bpm,
    style,
    chordProgression: presetChords(style),
    melody,
    hummingContour: contourFromMelody(melody, hint.bpm, style),
    lyrics: presetLyrics(style, lang),
    percussion: hint.percussion,
    source: "preset",
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function asNote(value: unknown): MusicNote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { note?: unknown; beats?: unknown; velocity?: unknown };
  if (typeof row.note !== "string" || !NOTE_RE.test(row.note)) return null;
  const beats = typeof row.beats === "number" ? row.beats : Number(row.beats);
  if (!Number.isFinite(beats) || beats <= 0 || beats > 8) return null;
  const velocity = typeof row.velocity === "number" ? row.velocity : 0.55;
  return { note: row.note, beats, velocity: clamp(velocity, 0.1, 1) };
}

function asHum(value: unknown): HumPoint | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { t?: unknown; hz?: unknown; vowel?: unknown; gain?: unknown };
  const t = typeof row.t === "number" ? row.t : Number(row.t);
  const hz = typeof row.hz === "number" ? row.hz : Number(row.hz);
  if (!Number.isFinite(t) || t < 0 || t > 180) return null;
  if (!Number.isFinite(hz) || hz < 70 || hz > 880) return null;
  const vowel: MusicVowel = row.vowel === "ooh" || row.vowel === "ahh" || row.vowel === "mmm" ? row.vowel : "mmm";
  const gain = typeof row.gain === "number" ? row.gain : 0.4;
  return { t, hz, vowel, gain: clamp(gain, 0.02, 1) };
}

export function parseMusicComposition(raw: unknown, fallback: MusicComposition): MusicComposition {
  let data: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    try { data = JSON.parse(trimmed); } catch { return fallback; }
  }
  if (!data || typeof data !== "object") return fallback;
  const row = data as Record<string, unknown>;
  const style = typeof row.style === "string" && isMusicStyle(row.style) ? row.style : fallback.style;
  const melody = Array.isArray(row.melody) ? row.melody.map(asNote).filter((note): note is MusicNote => Boolean(note)).slice(0, 32) : [];
  const chords = Array.isArray(row.chordProgression)
    ? row.chordProgression.filter((chord): chord is string => typeof chord === "string" && chord.trim().length > 0 && chord.length <= 12).slice(0, 8)
    : [];
  const humming = Array.isArray(row.hummingContour) ? row.hummingContour.map(asHum).filter((point): point is HumPoint => Boolean(point)).slice(0, 64) : [];
  const bpmRaw = typeof row.bpm === "number" ? row.bpm : Number(row.bpm);
  const bpm = Number.isFinite(bpmRaw) ? clamp(Math.round(bpmRaw), 48, 108) : fallback.bpm;
  const key = typeof row.key === "string" && KEY_RE.test(row.key.trim()) ? row.key.trim() : fallback.key;
  const title = typeof row.title === "string" && row.title.trim() ? row.title.trim().slice(0, 80) : fallback.title;
  const mood = typeof row.mood === "string" && row.mood.trim() ? row.mood.trim().slice(0, 80) : fallback.mood;
  const lyrics = typeof row.lyrics === "string" && row.lyrics.trim() ? row.lyrics.trim().slice(0, 280) : fallback.lyrics;
  const nextMelody = melody.length >= 4 ? melody : fallback.melody;
  return {
    title,
    mood,
    key,
    bpm,
    style,
    chordProgression: chords.length >= 2 ? chords : fallback.chordProgression,
    melody: nextMelody,
    hummingContour: humming.length >= 4 ? humming : contourFromMelody(nextMelody, bpm, style),
    lyrics,
    percussion: typeof row.percussion === "boolean" ? row.percussion : fallback.percussion,
    source: "model",
  };
}

export async function generateMusicComposition(
  input: { style?: MusicStyle; prompt?: string; lang: "en" | "ar" },
  model?: CompanionModelFn | null,
): Promise<MusicComposition> {
  const fallback = musicPreset(input);
  if (!model) return fallback;
  try {
    const system = [
      "You compose short, gentle original pieces for a quiet companion app.",
      "Return ONLY compact JSON with keys: title, mood, key, bpm, style, chordProgression, melody, hummingContour, lyrics, percussion.",
      "style must be one of humming, piano, lofi, acoustic, choir.",
      "melody is an array of {note, beats, velocity} using scientific pitch like A4 or C#5.",
      "hummingContour is an array of {t, hz, vowel, gain} with vowel mmm, ooh, or ahh.",
      "Keep it 8 to 16 melody notes, BPM 56-96, no copyrighted songs, no religious lyrics.",
      input.lang === "ar" ? "Title, mood and lyrics in Modern Standard Arabic." : "Title, mood and lyrics in English.",
    ].join(" ");
    const user = JSON.stringify({
      style: fallback.style,
      prompt: (input.prompt ?? "").slice(0, 240),
      fallbackTitle: fallback.title,
    });
    const text = await model({ purpose: "companion:music", system, user, maxTokens: 700 });
    return parseMusicComposition(text, fallback);
  } catch {
    return fallback;
  }
}
