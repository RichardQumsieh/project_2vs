/**
 * Server-side vocal analysis & pitch correction (autotune) DSP.
 *
 * Uses ffmpeg for robust container decoding/encoding (m4a, mp3, wav, ogg, webm)
 * and pure TypeScript DSP on mono 44.1 kHz float32 PCM for:
 *  - YIN fundamental-frequency (F0) tracking with parabolic interpolation
 *  - Krumhansl-Schmuckler musical key & scale detection
 *  - Onset-envelope autocorrelation BPM estimation
 *  - Pitch-synchronous Hann overlap-add (TD-PSOLA style) autotune that snaps
 *    voiced frames toward the detected (or chosen) scale while leaving unvoiced
 *    consonants untouched.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile as fsWriteFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const AUTOTUNE_SAMPLE_RATE = 44100;
const MIN_F0_HZ = 75;
const MAX_F0_HZ = 1050;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const MAJOR_INTERVALS = [0, 2, 4, 5, 7, 9, 11] as const;
const MINOR_INTERVALS = [0, 2, 3, 5, 7, 8, 10] as const;
const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export type DetectedScale = {
  root: number;
  rootName: string;
  mode: "major" | "minor";
  label: string;
  pitchClasses: number[];
};

export type AutotuneResult = {
  samples: Float32Array;
  sampleRate: number;
  key: string;
  scale: "major" | "minor";
  bpm: number;
  durationMs: number;
  voicedRatio: number;
  avgCorrectionCents: number;
  melodySummary: string;
};

export function hzToMidi(hz: number): number {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

export function parseKeyOverride(raw?: string | null): DetectedScale | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^auto$/i.test(trimmed)) return null;
  const match = /^([A-Ga-g])([#b]?)(?:\s*(major|maj|minor|min|m))?$/i.exec(trimmed);
  if (!match) return null;
  const baseMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let root = baseMap[match[1]!.toUpperCase()] ?? 0;
  if (match[2] === "#") root = (root + 1) % 12;
  else if (match[2] === "b") root = (root + 11) % 12;
  const modeToken = (match[3] ?? "").toLowerCase();
  const mode: "major" | "minor" = modeToken === "minor" || modeToken === "min" || modeToken === "m" ? "minor" : "major";
  const intervals = mode === "minor" ? MINOR_INTERVALS : MAJOR_INTERVALS;
  const rootName = NOTE_NAMES[root]!;
  return {
    root,
    rootName,
    mode,
    label: `${rootName} ${mode}`,
    pitchClasses: intervals.map((step) => (root + step) % 12),
  };
}

/**
 * YIN F0 pitch estimator on a single mono frame.
 * Returns { hz, confidence } or null when unvoiced / silent.
 */
export function detectPitchYin(frame: Float32Array, sampleRate: number, threshold = 0.18): { hz: number; confidence: number } | null {
  const n = frame.length;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += frame[i]! * frame[i]!;
  const rms = Math.sqrt(energy / n);
  if (rms < 0.008) return null;

  const minTau = Math.max(2, Math.floor(sampleRate / MAX_F0_HZ));
  const maxTau = Math.min(Math.floor(n / 2) - 1, Math.ceil(sampleRate / MIN_F0_HZ));
  if (maxTau <= minTau + 2) return null;

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    const limit = n - tau;
    for (let i = 0; i < limit; i++) {
      const d = frame[i]! - frame[i + tau]!;
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += diff[tau]!;
    cmndf[tau] = running > 1e-12 ? (diff[tau]! * tau) / running : 1;
  }

  let bestTau = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmndf[tau]! < threshold) {
      while (tau + 1 < maxTau && cmndf[tau + 1]! < cmndf[tau]!) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }
  if (bestTau === -1) return null;

  // Parabolic interpolation around bestTau
  let refinedTau = bestTau;
  if (bestTau > minTau && bestTau < maxTau) {
    const s0 = cmndf[bestTau - 1]!;
    const s1 = cmndf[bestTau]!;
    const s2 = cmndf[bestTau + 1]!;
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      refinedTau = bestTau + (s2 - s0) / denom;
    }
  }
  if (refinedTau <= 0) return null;
  const hz = sampleRate / refinedTau;
  if (hz < MIN_F0_HZ || hz > MAX_F0_HZ) return null;
  return { hz, confidence: Math.max(0, Math.min(1, 1 - cmndf[bestTau]!)) };
}

export function detectKeyAndScale(midiNotes: number[]): DetectedScale {
  if (midiNotes.length < 3) {
    return {
      root: 0,
      rootName: "C",
      mode: "major",
      label: "C major",
      pitchClasses: MAJOR_INTERVALS.map((step) => step),
    };
  }
  const hist = new Float64Array(12);
  for (const m of midiNotes) {
    const pc = ((Math.round(m) % 12) + 12) % 12;
    hist[pc] = (hist[pc] ?? 0) + 1;
  }

  let bestScore = -Infinity;
  let bestRoot = 0;
  let bestMode: "major" | "minor" = "major";

  for (let root = 0; root < 12; root++) {
    let majScore = 0;
    let minScore = 0;
    for (let i = 0; i < 12; i++) {
      const weight = hist[(root + i) % 12] ?? 0;
      majScore += weight * KRUMHANSL_MAJOR[i]!;
      minScore += weight * KRUMHANSL_MINOR[i]!;
    }
    if (majScore > bestScore) {
      bestScore = majScore;
      bestRoot = root;
      bestMode = "major";
    }
    if (minScore > bestScore) {
      bestScore = minScore;
      bestRoot = root;
      bestMode = "minor";
    }
  }

  const intervals = bestMode === "minor" ? MINOR_INTERVALS : MAJOR_INTERVALS;
  const rootName = NOTE_NAMES[bestRoot]!;
  return {
    root: bestRoot,
    rootName,
    mode: bestMode,
    label: `${rootName} ${bestMode}`,
    pitchClasses: intervals.map((step) => (bestRoot + step) % 12),
  };
}

export function snapMidiToScale(midi: number, scalePitchClasses: readonly number[]): number {
  const nearest = Math.round(midi);
  let best = nearest;
  let bestDist = Infinity;
  for (let candidate = nearest - 2; candidate <= nearest + 2; candidate++) {
    const pc = ((candidate % 12) + 12) % 12;
    if (scalePitchClasses.includes(pc)) {
      const dist = Math.abs(candidate - midi);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
  }
  return best;
}

export function estimateBpm(samples: Float32Array, sampleRate: number): number {
  const hop = Math.round(sampleRate * 0.02); // 50 Hz envelope
  const frameCount = Math.floor(samples.length / hop);
  if (frameCount < 40) return 96;

  const env = new Float32Array(frameCount);
  let prev = 0;
  for (let f = 0; f < frameCount; f++) {
    let sum = 0;
    const base = f * hop;
    for (let i = 0; i < hop; i++) {
      const s = samples[base + i] ?? 0;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / hop);
    env[f] = Math.max(0, rms - prev);
    prev = rms;
  }

  const envRate = sampleRate / hop;
  const minLag = Math.max(1, Math.round((envRate * 60) / 165));
  const maxLag = Math.min(frameCount - 1, Math.round((envRate * 60) / 65));
  let bestLag = Math.round((envRate * 60) / 96);
  let bestCorr = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      corr += env[i]! * env[i + lag]!;
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestCorr <= 1e-6) return 96;
  return Math.max(65, Math.min(165, Math.round((envRate * 60) / bestLag)));
}

function median3(a: number, b: number, c: number): number {
  if ((a <= b && b <= c) || (c <= b && b <= a)) return b;
  if ((b <= a && a <= c) || (c <= a && a <= b)) return a;
  return c;
}

/**
 * Pure TypeScript pitch-synchronous overlap-add autotune.
 * Voiced frames are resampled gently toward the scale-snapped target pitch;
 * unvoiced frames (consonants, breaths) pass through cleanly.
 */
export function autotuneVocal(input: {
  samples: Float32Array;
  sampleRate: number;
  strength?: number;
  keyOverride?: string | null;
}): AutotuneResult {
  const { samples, sampleRate } = input;
  const strength = Math.max(0, Math.min(1, Number.isFinite(input.strength ?? 0.8) ? (input.strength ?? 0.8) : 0.8));
  const durationMs = Math.round((samples.length / sampleRate) * 1000);
  const frameSize = 2048;
  const hopSize = 512;
  const numFrames = Math.max(1, Math.floor((samples.length - frameSize) / hopSize) + 1);

  const rawMidis = new Float32Array(numFrames);
  const voicedMidis: number[] = [];

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    const slice = samples.subarray(start, Math.min(samples.length, start + frameSize));
    if (slice.length < frameSize) break;
    const pitch = detectPitchYin(slice, sampleRate);
    if (pitch) {
      const m = hzToMidi(pitch.hz);
      rawMidis[f] = m;
      voicedMidis.push(m);
    }
  }

  // Median filter to suppress single-frame octave jumps
  const smoothMidis = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    const cur = rawMidis[f]!;
    if (cur <= 0) continue;
    const prev = f > 0 && rawMidis[f - 1]! > 0 ? rawMidis[f - 1]! : cur;
    const next = f + 1 < numFrames && rawMidis[f + 1]! > 0 ? rawMidis[f + 1]! : cur;
    smoothMidis[f] = median3(prev, cur, next);
  }

  const detectedScale = parseKeyOverride(input.keyOverride) ?? detectKeyAndScale(voicedMidis);
  const bpm = estimateBpm(samples, sampleRate);
  const voicedRatio = numFrames > 0 ? voicedMidis.length / numFrames : 0;

  // Compact melody contour summary (up to 12 distinct sustained notes)
  const contourNotes: string[] = [];
  let lastNote = "";
  for (let f = 0; f < numFrames; f++) {
    if (smoothMidis[f]! <= 0) continue;
    const snapped = snapMidiToScale(smoothMidis[f]!, detectedScale.pitchClasses);
    const name = midiToNoteName(snapped);
    if (name !== lastNote) {
      contourNotes.push(name);
      lastNote = name;
      if (contourNotes.length >= 12) break;
    }
  }

  // If strength is ~0, still normalize & return analysis without altering pitch
  const out = new Float32Array(samples.length);
  const norm = new Float32Array(samples.length);
  const hann = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)));
  }

  let totalCorrectionCents = 0;
  let correctedFrames = 0;
  let prevRatio = 1;

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    const midi = smoothMidis[f]!;
    let ratio = 1;
    if (midi > 0 && strength > 0.01) {
      const targetMidi = snapMidiToScale(midi, detectedScale.pitchClasses);
      const deltaSemis = targetMidi - midi;
      // At moderate strengths (< 0.85), leave micro-vibrato (< 12 cents) slightly natural
      const effectiveStrength = Math.abs(deltaSemis) < 0.12 && strength < 0.85 ? strength * 0.55 : strength;
      const appliedSemis = deltaSemis * effectiveStrength;
      totalCorrectionCents += Math.abs(appliedSemis * 100);
      correctedFrames++;
      const desiredRatio = Math.pow(2, appliedSemis / 12);
      // Smooth ratio transition across frames to avoid phase clicks
      const alpha = strength >= 0.9 ? 0.65 : 0.35;
      ratio = Math.max(0.75, Math.min(1.33, prevRatio + (desiredRatio - prevRatio) * alpha));
      prevRatio = ratio;
    } else {
      prevRatio = 1;
    }

    const half = frameSize / 2;
    for (let i = 0; i < frameSize; i++) {
      const outIdx = start + i;
      if (outIdx >= samples.length) break;
      const w = hann[i]!;
      let sampleVal: number;
      if (Math.abs(ratio - 1) < 0.002) {
        sampleVal = samples[outIdx]!;
      } else {
        // Center-anchored linear interpolation resampling within Hann grain
        const srcPos = start + half + (i - half) * ratio;
        const idx0 = Math.floor(srcPos);
        if (idx0 >= 0 && idx0 + 1 < samples.length) {
          const frac = srcPos - idx0;
          sampleVal = samples[idx0]! * (1 - frac) + samples[idx0 + 1]! * frac;
        } else {
          sampleVal = samples[outIdx]!;
        }
      }
      out[outIdx] = (out[outIdx] ?? 0) + sampleVal * w;
      norm[outIdx] = (norm[outIdx] ?? 0) + w;
    }
  }

  // Copy tail samples if any
  for (let i = 0; i < samples.length; i++) {
    out[i] = (norm[i] ?? 0) > 1e-6 ? out[i]! / norm[i]! : samples[i]!;
  }

  // Safe peak normalization (-1 dBFS) + 15ms edge fades
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]!);
    if (a > peak) peak = a;
  }
  if (peak > 1e-4) {
    const gain = Math.min(4, 0.89 / peak);
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]! * gain));
  }
  const fadeSamples = Math.min(Math.floor(out.length / 4), Math.round(sampleRate * 0.015));
  for (let i = 0; i < fadeSamples; i++) {
    const g = i / Math.max(1, fadeSamples);
    out[i] = out[i]! * g;
    out[out.length - 1 - i] = out[out.length - 1 - i]! * g;
  }

  return {
    samples: out,
    sampleRate,
    key: detectedScale.label,
    scale: detectedScale.mode,
    bpm,
    durationMs,
    voicedRatio: Number(voicedRatio.toFixed(3)),
    avgCorrectionCents: correctedFrames > 0 ? Math.round(totalCorrectionCents / correctedFrames) : 0,
    melodySummary: contourNotes.join(" -> "),
  };
}

export function parseWavPcm(wav: Buffer): { samples: Float32Array; sampleRate: number } {
  if (wav.byteLength < 44 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Invalid WAV audio buffer.");
  }
  let offset = 12;
  let channels = 1;
  let sampleRate = AUTOTUNE_SAMPLE_RATE;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= wav.byteLength) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (id === "fmt " && bodyStart + 16 <= wav.byteLength) {
      channels = wav.readUInt16LE(bodyStart + 2);
      sampleRate = wav.readUInt32LE(bodyStart + 4);
      bitsPerSample = wav.readUInt16LE(bodyStart + 14);
    } else if (id === "data") {
      dataStart = bodyStart;
      dataSize = Math.min(size, wav.byteLength - bodyStart);
      break;
    }
    offset = bodyStart + size + (size % 2);
  }

  if (dataStart < 0 || dataSize <= 0) throw new Error("WAV buffer contains no audio data.");
  if (bitsPerSample !== 16) throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}.`);

  const frameBytes = channels * 2;
  const frameCount = Math.floor(dataSize / frameBytes);
  const samples = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      sum += wav.readInt16LE(dataStart + i * frameBytes + ch * 2) / 32768;
    }
    samples[i] = sum / Math.max(1, channels);
  }
  return { samples, sampleRate };
}

export function encodeWavPcm(samples: Float32Array, sampleRate: number): Buffer {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    buf.writeInt16LE(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

export async function transcodeToMonoWav(bytes: Buffer, filename = "take.m4a"): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "sophia-at-"));
  const safeExt = (filename.split(".").pop() ?? "m4a").replace(/[^a-zA-Z0-9]/g, "").slice(0, 6) || "m4a";
  const inPath = join(dir, `in.${safeExt}`);
  const outPath = join(dir, "out.wav");
  try {
    await fsWriteFile(inPath, bytes);
    await execFileAsync("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-i", inPath,
      "-ac", "1",
      "-ar", String(AUTOTUNE_SAMPLE_RATE),
      "-c:a", "pcm_s16le",
      outPath,
    ], { timeout: 25000 });
    return await readFile(outPath);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function polishWavToMp3(wav: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "sophia-mp3-"));
  const inPath = join(dir, "in.wav");
  const outPath = join(dir, "out.mp3");
  try {
    await fsWriteFile(inPath, wav);
    await execFileAsync("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-i", inPath,
      "-af", "highpass=f=80,acompressor=threshold=-18dB:ratio=3:attack=8:release=120",
      "-c:a", "libmp3lame",
      "-b:a", "192k",
      "-ar", "48000",
      outPath,
    ], { timeout: 25000 });
    return await readFile(outPath);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
