/**
 * Hum-to-music: theory-first harmonization with an optional low-cost model polish.
 * The local path always returns a complete multi-section song around the hummed line.
 */

import type { CompanionModelFn } from "./companion-service.js";
import {
  HARMONY_GENRES,
  HARMONY_SCALES,
  chordsAreExtended,
  localHarmonize,
  midiToNote,
  type HarmonyGenre,
  type HarmonyScale,
  type HumMelodyNote,
} from "./music-harmony.js";
import {
  isMusicArrangement,
  parseArrangement,
  type MusicArrangement,
  type MusicGenre,
  type MusicScale,
  type TrackId,
  type TrackMix,
} from "./music-coproduce.js";

export const HUM_DAILY_LIMIT = 16;

export type HumToMusicInput = {
  melody: HumMelodyNote[];
  key: string;
  scale: HarmonyScale;
  bpm: number;
  genre: HarmonyGenre;
  room?: string;
  lang: "en" | "ar";
};

export type HumToMusicResult = {
  reply: string;
  arrangement: MusicArrangement;
  detected: { key: string; scale: HarmonyScale; bpm: number; match?: string };
};

const DEFAULT_MIX: Record<TrackId, TrackMix> = {
  voice: { volume: 0.88, pan: 0, mute: false, solo: false, reverb: 0.26 },
  lead: { volume: 0.76, pan: -0.06, mute: false, solo: false, reverb: 0.22 },
  ensemble: { volume: 0.68, pan: 0.06, mute: false, solo: false, reverb: 0.3 },
  chords: { volume: 0.64, pan: 0.12, mute: false, solo: false, reverb: 0.36 },
  bass: { volume: 0.7, pan: 0, mute: false, solo: false, reverb: 0.08 },
  drums: { volume: 0.56, pan: 0.04, mute: false, solo: false, reverb: 0.12 },
  harmony: { volume: 0.74, pan: 0, mute: false, solo: false, reverb: 0.4 },
  import: { volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.18 },
  ambience: { volume: 0.4, pan: 0, mute: false, solo: false, reverb: 0.42 },
  master: { volume: 1, pan: 0, mute: false, solo: false, reverb: 0.22 },
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function isHarmonyGenre(value: string): value is HarmonyGenre {
  return (HARMONY_GENRES as readonly string[]).includes(value);
}

export function isHarmonyScale(value: string): value is HarmonyScale {
  return (HARMONY_SCALES as readonly string[]).includes(value);
}

export function sanitizeMelody(raw: unknown): HumMelodyNote[] {
  if (!Array.isArray(raw)) return [];
  const notes: HumMelodyNote[] = [];
  for (const item of raw.slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const midi = typeof row.midi === "number" ? row.midi : Number(row.midi);
    const startBeat = typeof row.startBeat === "number" ? row.startBeat : Number(row.startBeat);
    const durationBeats = typeof row.durationBeats === "number" ? row.durationBeats : Number(row.durationBeats);
    const velocity = typeof row.velocity === "number" ? row.velocity : 0.6;
    if (!Number.isFinite(midi) || midi < 36 || midi > 84) continue;
    if (!Number.isFinite(startBeat) || startBeat < 0 || startBeat > 128) continue;
    if (!Number.isFinite(durationBeats) || durationBeats <= 0 || durationBeats > 16) continue;
    notes.push({
      midi: Math.round(midi),
      startBeat,
      durationBeats,
      velocity: clamp(velocity, 0.15, 1),
    });
  }
  return notes;
}

function asMusicScale(scale: HarmonyScale): MusicScale {
  return scale;
}

function asMusicGenre(genre: HarmonyGenre): MusicGenre {
  return genre;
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

export function arrangementFromHum(input: HumToMusicInput): MusicArrangement {
  const local = localHarmonize(input);
  return {
    title: local.title,
    mood: local.mood,
    key: `${input.key} ${input.scale === "major" ? "major" : input.scale === "minor" ? "minor" : input.scale}`,
    scale: asMusicScale(input.scale),
    bpm: local.bpm,
    genre: asMusicGenre(input.genre),
    kit: local.kit,
    mixer: mixCopy(),
    sections: local.sections,
    lyrics: local.lyrics,
    vowel: local.sections[0]?.harmonies.vowel ?? "ooh",
    source: "preset",
  };
}

function keepFullArrangement(polished: MusicArrangement, fallback: MusicArrangement): MusicArrangement {
  const mixer = { ...fallback.mixer, ...polished.mixer, harmony: polished.mixer.harmony ?? fallback.mixer.harmony };
  const sections = fallback.sections.map((full) => {
    const next = polished.sections.find((section) => section.id === full.id) ?? full;
    return {
      ...full,
      ...next,
      chords: next.chords.length >= full.chords.length ? next.chords : full.chords,
      melody: next.id === "verse" || next.melody.length < full.melody.length ? full.melody : next.melody,
      bass: next.bass.length >= full.bass.length ? next.bass : full.bass,
      drums: next.drums.length >= full.drums.length ? next.drums : full.drums,
      harmonies: next.harmonies && (!full.harmonies || next.harmonies.soprano.length >= full.harmonies.soprano.length) ? next.harmonies : full.harmonies,
      bars: Math.max(next.bars, full.bars),
    };
  });
  return {
    ...fallback,
    ...polished,
    mixer,
    sections,
    vowel: polished.vowel ?? fallback.vowel,
    kit: polished.kit ?? fallback.kit,
  };
}

function localReply(input: HumToMusicInput, arrangement: MusicArrangement): string {
  if (input.lang === "ar") {
    return `سمعت لحنك في ${arrangement.key} على ${arrangement.bpm} نبضة. وزّعته حول نغماتك كما هي.`;
  }
  return `I heard your line in ${arrangement.key} at ${arrangement.bpm} BPM. The harmony follows the notes you actually hummed.`;
}

export function localHumToMusic(input: HumToMusicInput): HumToMusicResult {
  const arrangement = arrangementFromHum(input);
  return {
    reply: localReply(input, arrangement),
    arrangement,
    detected: { key: input.key, scale: input.scale, bpm: arrangement.bpm },
  };
}

function preserveHumMelody(arrangement: MusicArrangement, fallback: MusicArrangement): MusicArrangement {
  return { ...keepFullArrangement(arrangement, fallback), source: arrangement.source };
}

export async function generateHumToMusic(
  input: HumToMusicInput,
  model?: CompanionModelFn | null,
): Promise<HumToMusicResult> {
  const fallback = localHumToMusic(input);
  if (!model) return fallback;
  try {
    const system = [
      "You are Sophia, a warm co-producer. Return ONLY compact JSON with keys reply and arrangement.",
      "Keep the user's hummed melody in the verse lead. Harmonize with extended chords: maj7, min9, add9, sus2, sus4, secondary dominants, and smooth bass voice-leading.",
      "arrangement has title, mood, key, scale, bpm, genre, kit, mixer, sections, lyrics.",
      "genre is classical, cinematic, modern, acoustic, or synth.",
      "sections are intro, verse, chorus, bridge, outro.",
      "No copyrighted songs.",
      input.lang === "ar" ? "reply, title, mood, lyrics and cues in Modern Standard Arabic." : "reply, title, mood, lyrics and cues in English.",
    ].join(" ");
    const user = JSON.stringify({
      melody: input.melody.map((note) => ({ ...note, note: midiToNote(note.midi) })),
      key: input.key,
      scale: input.scale,
      bpm: input.bpm,
      genre: input.genre,
      room: input.room ?? null,
      local: fallback.arrangement,
    });
    const text = await model({ purpose: "companion:hum-to-music", system, user, maxTokens: 1400 });
    let parsed: unknown = text;
    if (typeof text === "string") {
      const trimmed = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
      parsed = JSON.parse(trimmed);
    }
    const row = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
    const arrangement = parseArrangement(row.arrangement ?? row, fallback.arrangement);
    if (!isMusicArrangement(arrangement)) return fallback;
    const kept = preserveHumMelody({ ...arrangement, source: "model" }, fallback.arrangement);
    const reply = typeof row.reply === "string" && row.reply.trim() ? row.reply.trim().slice(0, 400) : fallback.reply;
    return { reply, arrangement: kept, detected: fallback.detected };
  } catch {
    return fallback;
  }
}

export function humArrangementLooksRich(arrangement: MusicArrangement): boolean {
  const chords = arrangement.sections.flatMap((section) => section.chords);
  return arrangement.sections.length >= 5 && chordsAreExtended(chords) && arrangement.sections.some((section) => section.melody.length >= 2);
}
