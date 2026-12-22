/** Offline helpers for the import editor: waveform peaks, trim, gain, fades, noise gate, and scale-locked pitch correction. */

import { snapMidiToScale, type DetectScale } from "./key-detect";
import { hzToMidi, midiToHz, yinPitch } from "./yin-pitch";

const NOTE_PC: Record<string, number> = {
  C: 0, "C#": 1, DB: 1, D: 2, "D#": 3, EB: 3, E: 4, F: 5, "F#": 6, GB: 6, G: 7, "G#": 8, AB: 8, A: 9, "A#": 10, BB: 10, B: 11,
};

export function parseKeyScale(label: string): { tonicPc: number; scale: DetectScale } {
  const match = /^([A-Ga-g])([#b]?)\s*(.*)$/.exec(label.trim());
  const letter = (match?.[1] ?? "A").toUpperCase();
  const accidental = match?.[2] ?? "";
  const tonicPc = NOTE_PC[`${letter}${accidental}`.toUpperCase()] ?? 9;
  const rest = (match?.[3] ?? "minor").toLowerCase();
  const scale: DetectScale = rest.includes("dorian")
    ? "dorian"
    : rest.includes("phrygian")
      ? "phrygian"
      : rest.includes("harmonic")
        ? "harmonic"
        : rest.includes("major") && !rest.includes("minor")
          ? "major"
          : "minor";
  return { tonicPc, scale };
}

function readSample(samples: Float32Array, index: number): number {
  const left = Math.max(0, Math.min(samples.length - 1, Math.floor(index)));
  const right = Math.min(samples.length - 1, left + 1);
  const frac = index - left;
  return (samples[left] ?? 0) * (1 - frac) + (samples[right] ?? 0) * frac;
}

/** Snap voiced audio toward the chosen key and scale. Strength 0 leaves the take untouched. */
export function pitchCorrect(samples: Float32Array, sampleRate: number, strength: number, keyLabel: string): Float32Array {
  const amount = Math.max(0, Math.min(1, strength));
  if (amount < 0.02 || samples.length < 64 || sampleRate <= 0) return samples.slice();
  const { tonicPc, scale } = parseKeyScale(keyLabel);
  const hop = Math.max(128, Math.round(sampleRate * 0.02));
  const frame = Math.min(samples.length, hop * 2);
  const warped: number[] = [];
  let readPos = 0;
  while (readPos < samples.length - 2) {
    const start = Math.max(0, Math.min(samples.length - frame, Math.floor(readPos)));
    const pitch = yinPitch(samples.subarray(start, start + frame), sampleRate);
    let shift = 1;
    if (pitch && pitch.confidence >= 0.48) {
      const targetHz = midiToHz(snapMidiToScale(hzToMidi(pitch.hz), tonicPc, scale));
      if (Number.isFinite(targetHz) && targetHz > 0) {
        shift = 1 + (targetHz / pitch.hz - 1) * amount;
      }
    }
    if (!Number.isFinite(shift) || shift <= 0.25) shift = 1;
    for (let i = 0; i < hop; i += 1) {
      warped.push(readSample(samples, readPos));
      readPos += shift;
    }
  }
  return Float32Array.from(warped);
}

export function waveformPeaks(samples: Float32Array, bars = 48): number[] {
  if (samples.length === 0) return Array.from({ length: bars }, () => 0.12);
  const size = Math.max(1, Math.floor(samples.length / bars));
  return Array.from({ length: bars }, (_, index) => {
    let peak = 0;
    const start = index * size;
    for (let i = 0; i < size && start + i < samples.length; i += 1) {
      peak = Math.max(peak, Math.abs(samples[start + i] ?? 0));
    }
    return Math.max(0.08, Math.min(1, peak));
  });
}

export function applyGain(samples: Float32Array, gain: number): Float32Array {
  const next = new Float32Array(samples.length);
  const g = Number.isFinite(gain) ? Math.max(0, Math.min(4, gain)) : 1;
  for (let i = 0; i < samples.length; i += 1) next[i] = Math.max(-1, Math.min(1, (samples[i] ?? 0) * g));
  return next;
}

export function normalizePeak(samples: Float32Array, target = 0.89): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
  if (peak < 0.0001) return samples.slice();
  return applyGain(samples, target / peak);
}

export function applyFades(samples: Float32Array, sampleRate: number, fadeInMs: number, fadeOutMs: number): Float32Array {
  const next = samples.slice();
  const fadeIn = Math.max(0, Math.round((fadeInMs / 1000) * sampleRate));
  const fadeOut = Math.max(0, Math.round((fadeOutMs / 1000) * sampleRate));
  for (let i = 0; i < fadeIn && i < next.length; i += 1) next[i] = (next[i] ?? 0) * (i / Math.max(1, fadeIn));
  for (let i = 0; i < fadeOut && i < next.length; i += 1) {
    const index = next.length - 1 - i;
    next[index] = (next[index] ?? 0) * (i / Math.max(1, fadeOut));
  }
  return next;
}

export function trimSamples(samples: Float32Array, startRatio: number, endRatio: number): Float32Array {
  const start = Math.max(0, Math.min(samples.length - 1, Math.floor(samples.length * Math.max(0, Math.min(0.95, startRatio)))));
  const end = Math.max(start + 1, Math.min(samples.length, Math.ceil(samples.length * Math.max(startRatio + 0.05, Math.min(1, endRatio)))));
  return samples.slice(start, end);
}

export function noiseGate(samples: Float32Array, threshold = 0.02): Float32Array {
  const next = samples.slice();
  for (let i = 0; i < next.length; i += 1) {
    if (Math.abs(next[i] ?? 0) < threshold) next[i] = (next[i] ?? 0) * 0.18;
  }
  return next;
}

export function processImportTake(input: {
  samples: Float32Array;
  sampleRate: number;
  trimStart: number;
  trimEnd: number;
  gain: number;
  normalize: boolean;
  fadeInMs: number;
  fadeOutMs: number;
  noiseReduce: boolean;
  pitchStrength?: number;
  keyScale?: string;
}): Float32Array {
  let next = trimSamples(input.samples, input.trimStart, input.trimEnd);
  if (input.noiseReduce) next = noiseGate(next);
  if ((input.pitchStrength ?? 0) > 0.01) next = pitchCorrect(next, input.sampleRate, input.pitchStrength ?? 0, input.keyScale ?? "A minor");
  next = applyGain(next, input.gain);
  if (input.normalize) next = normalizePeak(next);
  return applyFades(next, input.sampleRate, input.fadeInMs, input.fadeOutMs);
}
