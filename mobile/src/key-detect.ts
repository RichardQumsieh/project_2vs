/**
 * Krumhansl-Schmuckler key and scale detection from a hummed melody.
 * Weighted pitch-class histograms are correlated against tonal and modal profiles.
 */

export const DETECT_SCALES = ["major", "minor", "harmonic", "dorian", "phrygian"] as const;
export type DetectScale = (typeof DETECT_SCALES)[number];

export type MelodyPitch = {
  midi: number;
  durationBeats?: number;
  confidence?: number;
};

export type KeyDetection = {
  tonic: string;
  tonicPc: number;
  scale: DetectScale;
  confidence: number;
  score: number;
  label: string;
  chroma: number[];
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

const PROFILES: Record<DetectScale, number[]> = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
  harmonic: [6.20, 2.40, 3.40, 5.20, 2.50, 3.60, 2.40, 5.00, 3.70, 2.50, 2.40, 4.10],
  dorian: [6.10, 2.40, 3.70, 5.10, 2.50, 3.80, 2.60, 5.00, 2.70, 4.20, 3.50, 2.60],
  phrygian: [6.20, 4.40, 2.50, 5.10, 2.40, 3.70, 2.50, 5.00, 3.80, 2.60, 3.40, 2.70],
};

export const SCALE_STEPS: Record<DetectScale, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

const SCALE_LABEL: Record<DetectScale, string> = {
  major: "Major",
  minor: "Natural Minor",
  harmonic: "Harmonic Minor",
  dorian: "Dorian",
  phrygian: "Phrygian",
};

function rotate(profile: number[], tonic: number): number[] {
  return profile.map((_, index) => profile[(index - tonic + 12) % 12]!);
}

function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i += 1) {
    sumA += a[i] ?? 0;
    sumB += b[i] ?? 0;
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = (a[i] ?? 0) - meanA;
    const db = (b[i] ?? 0) - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const denom = Math.sqrt(denA * denB);
  return denom <= 1e-12 ? 0 : num / denom;
}

export function pitchClassHistogram(notes: MelodyPitch[]): number[] {
  const chroma = Array.from({ length: 12 }, () => 0);
  for (const note of notes) {
    if (!Number.isFinite(note.midi)) continue;
    const pc = ((Math.round(note.midi) % 12) + 12) % 12;
    const weight = Math.max(0.15, note.durationBeats ?? 1) * Math.max(0.2, note.confidence ?? 1);
    chroma[pc] = (chroma[pc] ?? 0) + weight;
  }
  return chroma;
}

export function detectKeyScale(notes: MelodyPitch[]): KeyDetection {
  const chroma = pitchClassHistogram(notes);
  const total = chroma.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return { tonic: "A", tonicPc: 9, scale: "minor", confidence: 0, score: 0, label: "A Natural Minor", chroma };
  }

  let best: KeyDetection | null = null;
  for (const scale of DETECT_SCALES) {
    for (let tonic = 0; tonic < 12; tonic += 1) {
      const score = pearson(chroma, rotate(PROFILES[scale], tonic));
      if (!best || score > best.score) {
        const tonicName = NOTE_NAMES[tonic]!;
        best = {
          tonic: tonicName,
          tonicPc: tonic,
          scale,
          confidence: 0,
          score,
          label: `${tonicName} ${SCALE_LABEL[scale]}`,
          chroma,
        };
      }
    }
  }

  const winner = best!;
  const confidence = Math.max(0, Math.min(0.99, (winner.score + 1) / 2));
  return { ...winner, confidence };
}

export function scalePitchClasses(tonicPc: number, scale: DetectScale): number[] {
  return SCALE_STEPS[scale].map((step) => (tonicPc + step) % 12);
}

export function snapMidiToScale(midi: number, tonicPc: number, scale: DetectScale): number {
  const allowed = new Set(scalePitchClasses(tonicPc, scale));
  const rounded = Math.round(midi);
  if (allowed.has(((rounded % 12) + 12) % 12)) return rounded;
  let best = rounded;
  let bestDist = 99;
  for (let delta = -2; delta <= 2; delta += 1) {
    const candidate = rounded + delta;
    const pc = ((candidate % 12) + 12) % 12;
    if (!allowed.has(pc)) continue;
    const dist = Math.abs(midi - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function snapMelodyToScale<T extends { midi: number; startBeat?: number; durationBeats?: number }>(notes: T[], detection: KeyDetection): T[] {
  const allowed = new Set(scalePitchClasses(detection.tonicPc, detection.scale));
  return notes.map((note, index) => {
    const rounded = Math.round(note.midi);
    const pc = ((rounded % 12) + 12) % 12;
    if (allowed.has(pc)) return { ...note, midi: rounded };
    const previous = notes[index - 1];
    const next = notes[index + 1];
    const beat = ((note.startBeat ?? 0) % 4 + 4) % 4;
    const strong = beat < 0.2 || Math.abs(beat - 2) < 0.2;
    const stepwise = Boolean(
      previous && next
      && Math.abs(rounded - Math.round(previous.midi)) <= 2
      && Math.abs(Math.round(next.midi) - rounded) <= 2
      && allowed.has(((Math.round(next.midi) % 12) + 12) % 12),
    );
    if (!strong && stepwise && (note.durationBeats ?? 1) <= 0.75) return { ...note, midi: rounded };
    return { ...note, midi: snapMidiToScale(note.midi, detection.tonicPc, detection.scale) };
  });
}

export function formatKeyMatch(detection: KeyDetection): string {
  return `${detection.label} · ${Math.round(detection.confidence * 100)}% match`;
}

export function musicScaleFromDetect(scale: DetectScale): "major" | "minor" | "dorian" | "cinematic" | "pentatonic" | "harmonic" | "phrygian" {
  if (scale === "harmonic") return "harmonic";
  if (scale === "phrygian") return "phrygian";
  return scale;
}
