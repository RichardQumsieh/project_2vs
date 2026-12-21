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

export type ArrangeNote = { note: string; beats: number; velocity: number; startBeat?: number; glide?: boolean; swell?: boolean };
export type DrumHit = { step: number; voice: "kick" | "snare" | "hat" | "timpani" | "brush"; velocity: number };
export type VocalVowel = "ooh" | "aah" | "mmh";
export type VocalHarmony = {
  soprano: ArrangeNote[];
  alto: ArrangeNote[];
  tenor: ArrangeNote[];
  bass: ArrangeNote[];
  vowel: VocalVowel;
};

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
    for (let index = 0; index < melody.length; index += 1) {
      const note = melody[index]!;
      const startBeat = offset + note.startBeat;
      if (startBeat >= total) continue;
      const previous = melody[index - 1];
      notes.push({
        note: midiToNote(note.midi + octave),
        beats: note.durationBeats,
        velocity: note.velocity,
        startBeat,
        glide: Boolean(previous && Math.abs(note.midi - previous.midi) <= 2 && note.startBeat - (previous.startBeat + previous.durationBeats) <= 0.35),
        swell: note.durationBeats >= 1.25,
      });
    }
  }
  return notes;
}

const SATB_RANGE = {
  soprano: [60, 79],
  alto: [55, 72],
  tenor: [48, 67],
  bass: [40, 57],
} as const;

function pcOf(midi: number) {
  return ((Math.round(midi) % 12) + 12) % 12;
}

function fitRange(midi: number, low: number, high: number) {
  let next = Math.round(midi);
  while (next < low) next += 12;
  while (next > high) next -= 12;
  return Math.min(high, Math.max(low, next));
}

function chordPitchClasses(symbol: string): number[] {
  const raw = (symbol || "Am").trim().split("/")[0] ?? "Am";
  const match = /^([A-G](?:#|b)?)(.*)$/.exec(raw);
  if (!match) return [9, 0, 4];
  const root = KEY_ROOT[match[1]!] ?? 9;
  const quality = (match[2] ?? "").toLowerCase();
  const minor = quality.startsWith("m") && !quality.startsWith("maj");
  const third = quality.includes("sus4") || quality.includes("sus") ? 5 : quality.includes("sus2") ? 2 : minor ? 3 : 4;
  const fifth = quality.includes("b5") ? 6 : 7;
  const tones = [root, (root + third) % 12, (root + fifth) % 12];
  if (quality.includes("maj7")) tones.push((root + 11) % 12);
  else if (quality.includes("7") || quality.includes("9")) tones.push((root + 10) % 12);
  if (quality.includes("9") || quality.includes("add9")) tones.push((root + 2) % 12);
  return [...new Set(tones)];
}

function closestChordTone(target: number, pcs: number[], low: number, high: number, previous?: number) {
  let best = fitRange(target, low, high);
  let bestScore = 999;
  for (let midi = low; midi <= high; midi += 1) {
    if (!pcs.includes(pcOf(midi))) continue;
    const score = Math.abs(midi - (previous ?? target)) + Math.abs(midi - target) * 0.2;
    if (score < bestScore) {
      best = midi;
      bestScore = score;
    }
  }
  return best;
}

function intervalClass(a: number, b: number) {
  return Math.abs(a - b) % 12;
}

export function isParallelPerfect(prevA: number, prevB: number, nextA: number, nextB: number) {
  const motionA = nextA - prevA;
  const motionB = nextB - prevB;
  if (motionA === 0 || motionB === 0) return false;
  if (Math.sign(motionA) !== Math.sign(motionB)) return false;
  const previous = intervalClass(prevA, prevB);
  const next = intervalClass(nextA, nextB);
  return (previous === 0 || previous === 7) && previous === next;
}

function satbNote(midi: number, beats: number, velocity: number, startBeat: number, glide: boolean): ArrangeNote {
  return { note: midiToNote(midi), beats, velocity, startBeat, glide, swell: beats >= 1.25 };
}

export function writeSatbHarmony(
  melody: ArrangeNote[],
  chords: string[],
  bars: number,
  vowel: VocalVowel = "ooh",
): VocalHarmony {
  const harmony: VocalHarmony = { soprano: [], alto: [], tenor: [], bass: [], vowel };
  let prev = { soprano: 72, alto: 64, tenor: 55, bass: 43 };
  const events = melody.length
    ? melody
    : Array.from({ length: bars }, (_, bar) => ({ note: "A4", beats: 4, velocity: 0.5, startBeat: bar * 4 }));

  for (const event of events) {
    const startBeat = event.startBeat ?? 0;
    const bar = Math.min(chords.length - 1, Math.max(0, Math.floor(startBeat / 4)));
    const pcs = chordPitchClasses(chords[bar] ?? chords[0] ?? "Am");
    const melodyMidi = noteToMidi(event.note);
    const passing = !pcs.includes(pcOf(melodyMidi));
    let soprano = passing
      ? fitRange(melodyMidi, SATB_RANGE.soprano[0], SATB_RANGE.soprano[1])
      : closestChordTone(melodyMidi, pcs, SATB_RANGE.soprano[0], SATB_RANGE.soprano[1], prev.soprano);
    let alto = closestChordTone(soprano - 4, pcs, SATB_RANGE.alto[0], SATB_RANGE.alto[1], prev.alto);
    if (alto >= soprano) alto = closestChordTone(soprano - 7, pcs, SATB_RANGE.alto[0], Math.min(SATB_RANGE.alto[1], soprano - 1), prev.alto);
    const guide = pcs.length > 3 ? [pcs[1]!, pcs[3]!] : [pcs[1] ?? pcs[0]!];
    let tenor = closestChordTone(alto - 4, guide, SATB_RANGE.tenor[0], SATB_RANGE.tenor[1], prev.tenor);
    if (tenor >= alto) tenor = closestChordTone(alto - 5, pcs, SATB_RANGE.tenor[0], Math.min(SATB_RANGE.tenor[1], alto - 1), prev.tenor);
    let bass = closestChordTone(pcs[0]! + 36, [pcs[0]!], SATB_RANGE.bass[0], SATB_RANGE.bass[1], prev.bass);
    if (harmony.soprano.length && isParallelPerfect(prev.soprano, prev.bass, soprano, bass)) {
      const alternatives = pcs.filter((pc) => pc !== pcs[0]);
      bass = closestChordTone(prev.bass, alternatives.length ? alternatives : pcs, SATB_RANGE.bass[0], SATB_RANGE.bass[1], prev.bass);
    }
    const beats = Math.max(0.25, event.beats);
    const velocity = Math.max(0.22, Math.min(0.86, event.velocity * 0.78));
    const glide = "glide" in event ? Boolean(event.glide) : false;
    harmony.soprano.push(satbNote(soprano, beats, velocity, startBeat, glide));
    harmony.alto.push(satbNote(alto, beats, velocity * 0.92, startBeat, glide));
    harmony.tenor.push(satbNote(tenor, beats, velocity * 0.88, startBeat, glide));
    harmony.bass.push(satbNote(bass, beats, velocity * 0.9, startBeat, false));
    prev = { soprano, alto, tenor, bass };
  }
  return harmony;
}

export function anchorHumMelody(melody: HumMelodyNote[], key: string, scale: HarmonyScale): HumMelodyNote[] {
  const allowed = new Set(scalePitchClasses(parseKeyTonic(key), scale));
  return melody.map((note, index) => {
    const rounded = Math.round(note.midi);
    const pc = pcOf(rounded);
    if (allowed.has(pc)) return { ...note, midi: rounded };
    const previous = melody[index - 1];
    const next = melody[index + 1];
    const strong = ((note.startBeat % 4) + 4) % 4 < 0.2 || Math.abs((((note.startBeat % 4) + 4) % 4) - 2) < 0.2;
    const stepwise = Boolean(
      previous && next
      && Math.abs(rounded - Math.round(previous.midi)) <= 2
      && Math.abs(Math.round(next.midi) - rounded) <= 2
      && allowed.has(pcOf(Math.round(next.midi))),
    );
    if (!strong && stepwise && note.durationBeats <= 0.75) return { ...note, midi: rounded };
    let best = rounded;
    let bestDist = 99;
    for (let delta = -2; delta <= 2; delta += 1) {
      const candidate = rounded + delta;
      if (!allowed.has(pcOf(candidate))) continue;
      const dist = Math.abs(note.midi - candidate);
      if (dist < bestDist) {
        best = candidate;
        bestDist = dist;
      }
    }
    return { ...note, midi: best };
  });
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
    harmonies: VocalHarmony;
    lyrics: string | null;
    cue: string | null;
  }>;
  lyrics: string | null;
  source: "preset";
} {
  const melody = anchorHumMelody(
    input.melody.length ? input.melody : [{ midi: 69, startBeat: 0, durationBeats: 2, velocity: 0.6 }],
    input.key,
    input.scale,
  );
  const bars = harmonizeBars(melody, input.key, input.scale, 8);
  const vowel: VocalVowel = input.genre === "classical" || input.genre === "cinematic" ? "aah" : input.genre === "acoustic" ? "mmh" : "ooh";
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
        melody: tileMelody(melody, 4).map((note) => ({ ...note, velocity: note.velocity * 0.7 })),
        bass: sectionBass(bars, 0, 4),
        drums: drumsFor(genre, 4, true),
        harmonies: writeSatbHarmony(tileMelody(melody, 4), sectionChords(bars, 0, 4), 4, vowel),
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
        harmonies: writeSatbHarmony(tileMelody(melody, 8), sectionChords(bars, 0, 8), 8, vowel),
        lyrics: verseLyric,
        cue: input.lang === "ar" ? "لحنك في المقدّمة" : "your hummed line",
      },
      {
        id: "chorus",
        bars: 8,
        chords: sectionChords(bars, 2, 8),
        melody: [...tileMelody(melody, 8, 0), ...counterMelody(melody, 8, tonic, input.scale)],
        bass: sectionBass(bars, 2, 8).map((note) => ({ ...note, velocity: Math.min(1, note.velocity + 0.08) })),
        drums: drumsFor(genre, 8, false),
        harmonies: writeSatbHarmony(tileMelody(melody, 8), sectionChords(bars, 2, 8), 8, "aah"),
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
        harmonies: writeSatbHarmony(tileMelody(melody, 4, genre === "classical" || genre === "cinematic" ? 12 : 0), sectionChords(bars, 4, 4), 4, vowel),
        lyrics: verseLyric,
        cue: input.lang === "ar" ? "جسر أخف" : "lighter bridge",
      },
      {
        id: "outro",
        bars: 4,
        chords: sectionChords(bars, 0, 4),
        melody: tileMelody(melody, 4).map((note) => ({ ...note, velocity: note.velocity * 0.62 })),
        bass: sectionBass(bars, 0, 4),
        drums: drumsFor(genre, 4, true),
        harmonies: writeSatbHarmony(tileMelody(melody, 4), sectionChords(bars, 0, 4), 4, "mmh"),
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

export function localHumArrangement(input: {
  melody: HumMelodyNote[];
  key: string;
  scale: HarmonyScale;
  bpm: number;
  genre: HarmonyGenre;
  lang: "en" | "ar";
}): {
  title: string;
  mood: string;
  key: string;
  scale: HarmonyScale;
  bpm: number;
  genre: HarmonyGenre;
  kit: ReturnType<typeof localHarmonize>["kit"];
  mixer: {
    voice: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
    lead: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
    chords: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
    bass: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
    drums: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
    harmony: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
    ambience: { volume: number; pan: number; mute: boolean; solo: boolean; reverb: number };
  };
  sections: ReturnType<typeof localHarmonize>["sections"];
  lyrics: string | null;
  vowel: VocalVowel;
  source: "preset";
} {
  const local = localHarmonize(input);
  return {
    ...local,
    key: `${input.key} ${input.scale === "major" ? "major" : input.scale === "minor" ? "minor" : input.scale}`,
    mixer: {
      voice: { volume: 0.88, pan: 0, mute: false, solo: false, reverb: 0.26 },
      lead: { volume: 0.76, pan: -0.06, mute: false, solo: false, reverb: 0.22 },
      chords: { volume: 0.64, pan: 0.12, mute: false, solo: false, reverb: 0.36 },
      bass: { volume: 0.7, pan: 0, mute: false, solo: false, reverb: 0.08 },
      drums: { volume: 0.56, pan: 0.04, mute: false, solo: false, reverb: 0.12 },
      harmony: { volume: 0.74, pan: 0, mute: false, solo: false, reverb: 0.4 },
      ambience: { volume: 0.4, pan: 0, mute: false, solo: false, reverb: 0.42 },
    },
    vowel: local.sections[0]?.harmonies.vowel ?? "ooh",
    source: "preset",
  };
}
