/** Turn a YIN pitch track into quantized melody notes and a natural BPM. */

import { midiToHz } from "./yin-pitch";
import type { PitchFrame } from "./yin-pitch";

export type HumNote = {
  midi: number;
  startBeat: number;
  durationBeats: number;
  velocity: number;
  confidence: number;
};

export type HumAnalysis = {
  notes: HumNote[];
  bpm: number;
  durationSec: number;
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : ((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export function medianFilterMidi(frames: PitchFrame[], radius = 2): PitchFrame[] {
  return frames.map((frame, index) => {
    if (!frame.voiced) return frame;
    const window: number[] = [];
    for (let i = Math.max(0, index - radius); i <= Math.min(frames.length - 1, index + radius); i += 1) {
      const row = frames[i]!;
      if (row.voiced) window.push(row.midi);
    }
    if (!window.length) return frame;
    const midi = median(window);
    return { ...frame, midi, hz: midiToHz(midi) };
  });
}

function clampBpm(bpm: number): number {
  let next = bpm;
  while (next < 64) next *= 2;
  while (next > 136) next /= 2;
  return Math.max(64, Math.min(136, Math.round(next)));
}

export function estimateBpm(onsetTimes: number[]): number {
  if (onsetTimes.length < 2) return 88;
  const iois: number[] = [];
  for (let i = 1; i < onsetTimes.length; i += 1) {
    const gap = onsetTimes[i]! - onsetTimes[i - 1]!;
    if (gap >= 0.18 && gap <= 1.6) iois.push(gap);
  }
  if (!iois.length) return 88;
  const beat = median(iois);
  return clampBpm(60 / Math.max(0.2, beat));
}

export function framesToNotes(frames: PitchFrame[], bpmHint?: number): HumAnalysis {
  const filtered = medianFilterMidi(frames);
  const durationSec = filtered.length ? (filtered[filtered.length - 1]!.time + 0.036) : 0;
  type Segment = { midi: number; start: number; end: number; velocity: number; confidence: number };
  const segments: Segment[] = [];
  let current: Segment | null = null;

  for (const frame of filtered) {
    if (!frame.voiced) {
      if (current && frame.time - current.end > 0.07) {
        segments.push(current);
        current = null;
      }
      continue;
    }
    const midi = Math.round(frame.midi);
    if (!current) {
      current = { midi, start: frame.time, end: frame.time, velocity: frame.rms, confidence: frame.confidence };
      continue;
    }
    if (Math.abs(midi - current.midi) <= 0 && frame.time - current.end <= 0.08) {
      current.end = frame.time;
      current.velocity = Math.max(current.velocity, frame.rms);
      current.confidence = Math.max(current.confidence, frame.confidence);
    } else if (Math.abs(frame.midi - current.midi) < 0.55 && frame.time - current.end <= 0.08) {
      current.end = frame.time;
      current.velocity = Math.max(current.velocity, frame.rms);
    } else {
      segments.push(current);
      current = { midi, start: frame.time, end: frame.time, velocity: frame.rms, confidence: frame.confidence };
    }
  }
  if (current) segments.push(current);

  const sustained = segments.filter((segment) => segment.end - segment.start >= 0.08);
  const bpm = bpmHint ?? estimateBpm(sustained.map((segment) => segment.start));
  const beatSec = 60 / bpm;
  const notes: HumNote[] = sustained.map((segment) => {
    const durationBeats = Math.max(0.25, Math.round(((segment.end - segment.start + 0.04) / beatSec) * 4) / 4);
    return {
      midi: segment.midi,
      startBeat: Math.max(0, Math.round((segment.start / beatSec) * 4) / 4),
      durationBeats,
      velocity: Math.max(0.28, Math.min(1, segment.velocity * 3.4)),
      confidence: segment.confidence,
    };
  });

  return { notes, bpm, durationSec };
}

export function analyzeHumSamples(samples: Float32Array, sampleRate: number, analyze: (samples: Float32Array, sampleRate: number) => PitchFrame[]): HumAnalysis {
  return framesToNotes(analyze(samples, sampleRate));
}
