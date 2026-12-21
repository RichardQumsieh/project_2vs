/**
 * YIN / normalized autocorrelation pitch detector for hummed melodies.
 * Human humming sits roughly between 80 Hz and 900 Hz.
 */

export const HUM_MIN_HZ = 80;
export const HUM_MAX_HZ = 900;

export type YinOptions = {
  minHz?: number;
  maxHz?: number;
  threshold?: number;
};

export type PitchFrame = {
  time: number;
  hz: number;
  midi: number;
  rms: number;
  confidence: number;
  voiced: boolean;
};

export function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function frameRms(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i += 1) sum += (frame[i] ?? 0) ** 2;
  return Math.sqrt(sum / Math.max(1, frame.length));
}

function difference(frame: Float32Array, maxTau: number): Float32Array {
  const d = new Float32Array(maxTau + 1);
  const n = frame.length;
  for (let tau = 1; tau <= maxTau; tau += 1) {
    let sum = 0;
    const limit = n - tau;
    for (let i = 0; i < limit; i += 1) {
      const delta = (frame[i] ?? 0) - (frame[i + tau] ?? 0);
      sum += delta * delta;
    }
    d[tau] = sum;
  }
  return d;
}

function cumulativeMean(diff: Float32Array): Float32Array {
  const cmnd = new Float32Array(diff.length);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau < diff.length; tau += 1) {
    running += diff[tau] ?? 0;
    cmnd[tau] = running === 0 ? 1 : ((diff[tau] ?? 0) * tau) / running;
  }
  return cmnd;
}

function parabolicTau(cmnd: Float32Array, tau: number): number {
  const prev = cmnd[tau - 1] ?? cmnd[tau] ?? 1;
  const center = cmnd[tau] ?? 1;
  const next = cmnd[tau + 1] ?? cmnd[tau] ?? 1;
  const denom = 2 * (2 * center - next - prev);
  if (Math.abs(denom) < 1e-12) return tau;
  return tau + (next - prev) / denom * -1;
}

export function yinPitch(frame: Float32Array, sampleRate: number, options: YinOptions = {}): { hz: number; confidence: number } | null {
  const minHz = options.minHz ?? HUM_MIN_HZ;
  const maxHz = options.maxHz ?? HUM_MAX_HZ;
  const threshold = options.threshold ?? 0.15;
  if (frame.length < 32 || sampleRate <= 0) return null;

  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(Math.floor(frame.length / 2) - 1, Math.ceil(sampleRate / minHz));
  if (maxTau <= minTau + 2) return null;

  const cmnd = cumulativeMean(difference(frame, maxTau));
  let tau = -1;
  for (let i = minTau; i <= maxTau; i += 1) {
    if ((cmnd[i] ?? 1) < threshold) {
      while (i + 1 <= maxTau && (cmnd[i + 1] ?? 1) < (cmnd[i] ?? 1)) i += 1;
      tau = i;
      break;
    }
  }
  if (tau < 0) {
    let best = minTau;
    for (let i = minTau + 1; i <= maxTau; i += 1) {
      if ((cmnd[i] ?? 1) < (cmnd[best] ?? 1)) best = i;
    }
    if ((cmnd[best] ?? 1) > 0.45) return null;
    tau = best;
  }

  const refined = Math.max(minTau, Math.min(maxTau, parabolicTau(cmnd, tau)));
  const hz = sampleRate / refined;
  if (!Number.isFinite(hz) || hz < minHz || hz > maxHz) return null;
  const confidence = Math.max(0, Math.min(1, 1 - (cmnd[tau] ?? 1)));
  return { hz, confidence };
}

export function harmonicity(frame: Float32Array, sampleRate: number, hz: number): number {
  if (hz <= 0 || frame.length < 8) return 0;
  const period = sampleRate / hz;
  if (period < 2 || period >= frame.length) return 0;
  let corr = 0;
  let energyA = 0;
  let energyB = 0;
  const lag = Math.round(period);
  const limit = frame.length - lag;
  for (let i = 0; i < limit; i += 1) {
    const a = frame[i] ?? 0;
    const b = frame[i + lag] ?? 0;
    corr += a * b;
    energyA += a * a;
    energyB += b * b;
  }
  const denom = Math.sqrt(energyA * energyB);
  return denom <= 1e-12 ? 0 : Math.max(0, corr / denom);
}

export function analyzePitchTrack(
  samples: Float32Array,
  sampleRate: number,
  options: YinOptions & { frameMs?: number; hopMs?: number; rmsGate?: number } = {},
): PitchFrame[] {
  const frameMs = options.frameMs ?? 36;
  const hopMs = options.hopMs ?? 12;
  const rmsGate = options.rmsGate ?? 0.012;
  const frameSize = Math.max(64, Math.round(sampleRate * frameMs / 1000));
  const hop = Math.max(16, Math.round(sampleRate * hopMs / 1000));
  const frames: PitchFrame[] = [];

  for (let start = 0; start + frameSize <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + frameSize);
    const rms = frameRms(frame);
    const time = start / sampleRate;
    if (rms < rmsGate) {
      frames.push({ time, hz: 0, midi: 0, rms, confidence: 0, voiced: false });
      continue;
    }
    const pitch = yinPitch(frame, sampleRate, options);
    if (!pitch) {
      frames.push({ time, hz: 0, midi: 0, rms, confidence: 0, voiced: false });
      continue;
    }
    const harmonic = harmonicity(frame, sampleRate, pitch.hz);
    const voiced = pitch.confidence >= 0.45 && harmonic >= 0.35;
    frames.push({
      time,
      hz: voiced ? pitch.hz : 0,
      midi: voiced ? hzToMidi(pitch.hz) : 0,
      rms,
      confidence: voiced ? pitch.confidence * (0.55 + 0.45 * harmonic) : 0,
      voiced,
    });
  }
  return frames;
}

export function livePitchFromBuffer(samples: Float32Array, sampleRate: number): { hz: number; midi: number; level: number; voiced: boolean } {
  const level = Math.min(1, frameRms(samples) * 4.2);
  const needed = Math.max(64, Math.round(sampleRate * 0.036));
  const frame = samples.length >= needed ? samples.subarray(samples.length - needed) : samples;
  if (frameRms(frame) < 0.012) return { hz: 0, midi: 0, level, voiced: false };
  const pitch = yinPitch(frame, sampleRate);
  if (!pitch || pitch.confidence < 0.4) return { hz: 0, midi: 0, level, voiced: false };
  return { hz: pitch.hz, midi: hzToMidi(pitch.hz), level, voiced: true };
}
