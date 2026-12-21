/**
 * Music-theory harmonizer for hummed melodies.
 * Builds voice-led extended chords, bass lines, and multi-section arrangements
 * that keep the singer's contour intact.
 */

export const HARMONY_SCALES = ["major", "minor", "harmonic", "dorian", "phrygian", "cinematic", "pentatonic"] as const;
export type HarmonyScale = (typeof HARMONY_SCALES)[number];
export const HARMONY_GENRES = ["classical", "cinematic", "modern", "acoustic", "synth"] as const;
export type HarmonyGenre = (typeof HARMONY_GENRES)[number];

export type HumMelodyNote = {
  midi: number;
  startBeat: number;
  durationBeats: number;
  velocity: number;
};

export type ArrangeNote = { note: string; beats: number; velocity: number; startBeat?: number };
export type DrumHit = { step: number; voice: "kick" | "snare" | "hat" | "timpani" | "brush"; velocity: number };

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const KEY_ROOT: Record<string, number> = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};

const SCALE_STEPS: Record<HarmonyScale, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  cinematic: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
};

export function midiToNote(midi: number): string {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  return `${NOTE_NAMES[pc]}${Math.floor(rounded / 12) - 1}`;
}

export function noteToMidi(note: string): number {
  const match = /^([A-G])(#|b)?([0-8])$/.exec(note);
  if (!match) return 60;
  let pc = KEY_ROOT[match[1]!] ?? 0;
  if (match[2] === "#") pc += 1;
  if (match[2] === "b") pc -= 1;
  return 12 * (Number(match[3]) + 1) + pc;
}

export function parseKeyTonic(key: string): number {
  const match = /^([A-G](?:#|b)?)/.exec(key.trim());
  return match ? (KEY_ROOT[match[1]!] ?? 0) : 0;
}

export function scalePitchClasses(tonicPc: number, scale: HarmonyScale): number[] {
  return (SCALE_STEPS[scale] ?? SCALE_STEPS.minor).map((step) => (tonicPc + step) % 12);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function qualityForDegree(scale: HarmonyScale, degree: number): { third: number; seventh: number; ninth: number | null; symbol: string } {
  const steps = SCALE_STEPS[scale] ?? SCALE_STEPS.minor;
  const root = steps[degree % steps.length] ?? 0;
  const thirdPc = steps[(degree + 2) % steps.length] ?? root + 3;
  const fifthPc = steps[(degree + 4) % steps.length] ?? root + 7;
  const seventhPc = steps[(degree + 6) % steps.length] ?? root + 10;
  const ninthPc = steps[(degree + 1) % steps.length] ?? root + 2;
  const third = (thirdPc - root + 12) % 12;
  const fifth = (fifthPc - root + 12) % 12;
  const seventh = (seventhPc - root + 12) % 12;
  const ninth = ((ninthPc - root + 12) % 12) + 12;
  const minor = third === 3;
  let symbol = minor ? "m" : "";
  if (fifth === 6) symbol = "m7b5";
  else if (seventh === 11) symbol = minor ? "m9" : "maj7";
  else if (seventh === 10) symbol = minor ? "m9" : "9";
  else symbol = minor ? "m7" : "add9";
  return { third, seventh, ninth: scale === "pentatonic" ? null : ninth, symbol };
}

export type HarmonizedBar = {
  bar: number;
  chord: string;
  bass: string;
  tones: number[];
};

function chordSymbol(rootPc: number, quality: string): string {
  return `${NOTE_NAMES[rootPc]}${quality}`;
}

function chordTonesMidi(rootPc: number, quality: ReturnType<typeof qualityForDegree>, octave = 3): number[] {
  const root = 12 * (octave + 1) + rootPc;
  const tones = [root, root + quality.third, root + 7, root + quality.seventh];
  if (quality.ninth) tones.push(root + quality.ninth);
  return tones;
}

function voiceLead(previous: number[] | null, next: number[]): number[] {
  if (!previous || previous.length === 0) return next;
  return next.map((tone, index) => {
    const target = previous[Math.min(index, previous.length - 1)] ?? tone;
    let best = tone;
    let bestDist = Math.abs(tone - target);
    for (const shift of [-12, 0, 12]) {
      const candidate = tone + shift;
      const dist = Math.abs(candidate - target);
      if (dist < bestDist) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best;
  });
}

export function harmonizeBars(melody: HumMelodyNote[], key: string, scale: HarmonyScale, bars: number): HarmonizedBar[] {
  const tonic = parseKeyTonic(key);
  const steps = SCALE_STEPS[scale] ?? SCALE_STEPS.minor;
  const allowed = new Set(scalePitchClasses(tonic, scale));
  const result: HarmonizedBar[] = [];
  let previous: number[] | null = null;
  let previousBass = 36 + tonic;

  for (let bar = 0; bar < bars; bar += 1) {
    const start = bar * 4;
    const end = start + 4;
    const inBar = melody.filter((note) => note.startBeat < end && note.startBeat + note.durationBeats > start);
    const strong = inBar.filter((note) => {
      const beat = ((note.startBeat % 4) + 4) % 4;
      return beat < 0.3 || Math.abs(beat - 2) < 0.3;
    });
    const focus = (strong.length ? strong : inBar).map((note) => ((Math.round(note.midi) % 12) + 12) % 12);

    let bestDegree = 0;
    let bestScore = -999;
    for (let degree = 0; degree < steps.length; degree += 1) {
      const quality = qualityForDegree(scale, degree);
      const rootPc = (tonic + (steps[degree] ?? 0)) % 12;
      const tones = new Set([
        rootPc,
        (rootPc + quality.third) % 12,
        (rootPc + 7) % 12,
        (rootPc + quality.seventh) % 12,
      ]);
      let score = degree === 0 ? 0.4 : 0;
      for (const pc of focus) {
        if (tones.has(pc)) score += 2.4;
        else if (allowed.has(pc)) score += 0.2;
        else score -= 1.4;
      }
      if (bar === bars - 1 && degree === 0) score += 1.2;
      if (score > bestScore) {
        bestScore = score;
        bestDegree = degree;
      }
    }

    if (bar > 0 && bar % 4 === 3 && scale !== "phrygian") {
      bestDegree = Math.min(4, steps.length - 1);
    }

    const quality = qualityForDegree(scale, bestDegree);
    const rootPc = (tonic + (steps[bestDegree] ?? 0)) % 12;
    let tones = chordTonesMidi(rootPc, quality, 3);
    tones = voiceLead(previous, tones);
    previous = tones;

    let bassMidi = 36 + rootPc;
    while (bassMidi < 33) bassMidi += 12;
    while (bassMidi > 48) bassMidi -= 12;
    if (Math.abs(bassMidi - previousBass) > 7) {
      const down = bassMidi - 12;
      const up = bassMidi + 12;
      bassMidi = Math.abs(down - previousBass) < Math.abs(up - previousBass) ? down : (Math.abs(bassMidi - previousBass) > Math.abs(up - previousBass) ? up : bassMidi);
    }
    previousBass = bassMidi;

    const slash = Math.abs(bassMidi - (36 + rootPc)) >= 5 ? `/${NOTE_NAMES[((bassMidi % 12) + 12) % 12]}` : "";
    result.push({
      bar,
      chord: chordSymbol(rootPc, quality.symbol) + slash,
      bass: midiToNote(bassMidi),
      tones,
    });
  }
  return result;
}

function kitFor(genre: HarmonyGenre) {
  if (genre === "classical") return { lead: "piano" as const, chords: "strings" as const, bass: "strings" as const, drums: "timpani" as const };
  if (genre === "cinematic") return { lead: "strings" as const, chords: "choir" as const, bass: "sub" as const, drums: "timpani" as const };
  if (genre === "acoustic") return { lead: "piano" as const, chords: "harp" as const, bass: "strings" as const, drums: "timpani" as const };
  if (genre === "synth") return { lead: "synth" as const, chords: "pad" as const, bass: "sub" as const, drums: "lofi" as const };
  return { lead: "rhodes" as const, chords: "pad" as const, bass: "sub" as const, drums: "lofi" as const };
}

function drumsFor(genre: HarmonyGenre, bars: number, sparse: boolean): DrumHit[] {
  const hits: DrumHit[] = [];
  for (let step = 0; step < bars * 8; step += 1) {
    if (genre === "classical" || genre === "cinematic" || genre === "acoustic") {
      if (!sparse && step % 8 === 0) hits.push({ step, voice: "timpani", velocity: genre === "cinematic" ? 0.62 : 0.5 });
      if (step % 4 === 2) hits.push({ step, voice: "brush", velocity: 0.26 });
    } else {
      if (step % 8 === 0) hits.push({ step, voice: "kick", velocity: sparse ? 0.38 : 0.74 });
      if (!sparse && step % 8 === 4) hits.push({ step, voice: "snare", velocity: 0.56 });
      hits.push({ step, voice: "hat", velocity: step % 2 === 0 ? 0.3 : 0.16 });
    }
  }
  return hits;
}

function tileMelody(melody: HumMelodyNote[], bars: number, octave = 0, delay = 0): ArrangeNote[] {
  if (!melody.length) return [{ note: "A4", beats: 2, velocity: 0.5, startBeat: 0 }];
  const phraseBeats = Math.max(4, Math.ceil(Math.max(...melody.map((note) => note.startBeat + note.durationBeats))));
  const total = bars * 4;
  const notes: ArrangeNote[] = [];
  for (let offset = delay; offset < total; offset += phraseBeats) {
    for (const note of melody) {
      const startBeat = offset + note.startBeat;
      if (startBeat >= total) continue;
      notes.push({
        note: midiToNote(note.midi + octave),
        beats: note.durationBeats,
        velocity: note.velocity,
        startBeat,
      });
    }
  }
  return notes.slice(0, 48);
}

function counterMelody(melody: HumMelodyNote[], bars: number, tonic: number, scale: HarmonyScale): ArrangeNote[] {
  const allowed = scalePitchClasses(tonic, scale);
  return tileMelody(melody, bars, 0, 0.5).map((note) => {
    const midi = noteToMidi(note.note) + 3;
    const pc = ((midi % 12) + 12) % 12;
    const snapped = allowed.includes(pc) ? midi : midi + 1;
    return { ...note, note: midiToNote(snapped), velocity: note.velocity * 0.72 };
  });
}

function sectionBass(bars: HarmonizedBar[], startBar: number, count: number): ArrangeNote[] {
  const notes: ArrangeNote[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = bars[(startBar + i) % bars.length]!;
    notes.push({ note: row.bass, beats: 2, velocity: 0.66, startBeat: i * 4 });
    notes.push({ note: row.bass, beats: 2, velocity: 0.58, startBeat: i * 4 + 2 });
  }
  return notes;
}

function sectionChords(bars: HarmonizedBar[], startBar: number, count: number): string[] {
  return Array.from({ length: count }, (_, index) => bars[(startBar + index) % bars.length]!.chord);
}

export function localHarmonize(input: {
  melody: HumMelodyNote[];
  key: string;
  scale: HarmonyScale;
  bpm: number;
  genre: HarmonyGenre;
  lang: "en" | "ar";
  room?: string;
}): {
  title: string;
  mood: string;
  key: string;
  scale: HarmonyScale;
  bpm: number;
  genre: HarmonyGenre;
  kit: ReturnType<typeof kitFor>;
  sections: Array<{
    id: "intro" | "verse" | "chorus" | "bridge" | "outro";
    bars: number;
    chords: string[];
    melody: ArrangeNote[];
    bass: ArrangeNote[];
    drums: DrumHit[];
    lyrics: string | null;
    cue: string | null;
  }>;
  lyrics: string | null;
  source: "preset";
} {
  const melody = input.melody.length ? input.melody : [{ midi: 69, startBeat: 0, durationBeats: 2, velocity: 0.6 }];
  const bars = harmonizeBars(melody, input.key, input.scale, 8);
  const tonic = parseKeyTonic(input.key);
  const genre = input.genre;
  const verseLyric = input.lang === "ar" ? "لحنك يبقى في القلب، والتوزيع يحتضنه." : "Your melody stays in the center. The arrangement gathers around it.";
  const chorusLyric = input.lang === "ar" ? "الآن يتّسع الصوت، ويعلو اللحن بهدوء." : "Now the room opens, and the line lifts without hurry.";
  const title = input.lang === "ar" ? "همهمتك، موزّعة" : "Your Hum, Arranged";
  const mood = input.lang === "ar" ? "دافئ وواضح" : genre === "cinematic" ? "wide and cinematic" : "warm and intimate";

  return {
    title,
    mood,
    key: input.key,
    scale: input.scale,
    bpm: clamp(Math.round(input.bpm), 64, 136),
    genre,
    kit: kitFor(genre),
    sections: [
      {
        id: "intro",
        bars: 4,
        chords: sectionChords(bars, 0, 4),
        melody: tileMelody(melody, 4).slice(0, 4).map((note) => ({ ...note, velocity: note.velocity * 0.7 })),
        bass: sectionBass(bars, 0, 4),
        drums: drumsFor(genre, 4, true),
        lyrics: null,
        cue: input.lang === "ar" ? "مقدمة هادئة" : "soft intro",
      },
      {
        id: "verse",
        bars: 8,
        chords: sectionChords(bars, 0, 8),
        melody: tileMelody(melody, 8),
        bass: sectionBass(bars, 0, 8),
        drums: drumsFor(genre, 8, false),
        lyrics: verseLyric,
        cue: input.lang === "ar" ? "لحنك في المقدّمة" : "your hummed line",
      },
      {
        id: "chorus",
        bars: 8,
        chords: sectionChords(bars, 2, 8),
        melody: [...tileMelody(melody, 8, 0), ...counterMelody(melody, 8, tonic, input.scale)].slice(0, 48),
        bass: sectionBass(bars, 2, 8).map((note) => ({ ...note, velocity: Math.min(1, note.velocity + 0.08) })),
        drums: drumsFor(genre, 8, false),
        lyrics: chorusLyric,
        cue: input.lang === "ar" ? "لازمة أوسع" : "open chorus",
      },
      {
        id: "bridge",
        bars: 4,
        chords: sectionChords(bars, 4, 4),
        melody: tileMelody(melody, 4, genre === "classical" || genre === "cinematic" ? 12 : 0),
        bass: sectionBass(bars, 4, 4),
        drums: drumsFor(genre, 4, true),
        lyrics: verseLyric,
        cue: input.lang === "ar" ? "جسر أخف" : "lighter bridge",
      },
      {
        id: "outro",
        bars: 4,
        chords: sectionChords(bars, 0, 4),
        melody: tileMelody(melody, 4).slice(0, 6).map((note) => ({ ...note, velocity: note.velocity * 0.62 })),
        bass: sectionBass(bars, 0, 4),
        drums: drumsFor(genre, 4, true),
        lyrics: null,
        cue: input.lang === "ar" ? "ختام لطيف" : "gentle outro",
      },
    ],
    lyrics: `${verseLyric} ${chorusLyric}`,
    source: "preset",
  };
}

export function chordsAreExtended(chords: string[]): boolean {
  return chords.some((chord) => /maj7|m9|add9|9|sus|7/.test(chord));
}
