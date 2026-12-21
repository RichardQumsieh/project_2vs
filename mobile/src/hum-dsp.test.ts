import { describe, expect, it } from "vitest";
import { encodeWav } from "./presence-model";
import { decodeWavPcm, isWavBytes } from "./wav-pcm";
import { analyzePitchTrack, hzToMidi, livePitchFromBuffer, yinPitch } from "./yin-pitch";
import { detectKeyScale, formatKeyMatch, snapMelodyToScale, snapMidiToScale } from "./key-detect";
import { estimateBpm, framesToNotes, midiToNoteName } from "./hum-melody";

function sine(hz: number, seconds: number, sampleRate: number, gain = 0.42): Float32Array {
  const n = Math.floor(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = Math.sin((2 * Math.PI * hz * i) / sampleRate) * gain;
  return out;
}

function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function silence(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.floor(seconds * sampleRate));
}

describe("wav pcm decode", () => {
  it("round-trips a 16-bit mono WAV", () => {
    const samples = sine(220, 0.2, 16000);
    const wav = encodeWav(samples, 16000);
    expect(isWavBytes(wav)).toBe(true);
    const decoded = decodeWavPcm(wav);
    expect(decoded.sampleRate).toBe(16000);
    expect(decoded.samples.length).toBe(samples.length);
    expect(Math.abs((decoded.samples[40] ?? 0) - (samples[40] ?? 0))).toBeLessThan(0.002);
  });
});

describe("YIN pitch detector", () => {
  it("finds A4 from a clean 440 Hz frame", () => {
    const frame = sine(440, 0.046, 16000);
    const pitch = yinPitch(frame, 16000);
    expect(pitch).not.toBeNull();
    expect(pitch!.hz).toBeGreaterThan(430);
    expect(pitch!.hz).toBeLessThan(450);
    expect(Math.round(hzToMidi(pitch!.hz))).toBe(69);
  });

  it("tracks hummed notes and ignores silence", () => {
    const sampleRate = 16000;
    const audio = concat([
      silence(0.12, sampleRate),
      sine(196, 0.42, sampleRate),
      silence(0.1, sampleRate),
      sine(246.94, 0.42, sampleRate),
      silence(0.08, sampleRate),
    ]);
    const frames = analyzePitchTrack(audio, sampleRate);
    const voiced = frames.filter((frame) => frame.voiced);
    expect(voiced.length).toBeGreaterThan(8);
    const midis = voiced.map((frame) => Math.round(frame.midi));
    expect(midis.some((midi) => midi === 55)).toBe(true);
    expect(midis.some((midi) => midi === 59)).toBe(true);
    expect(frames.filter((frame) => frame.time < 0.08).every((frame) => !frame.voiced)).toBe(true);
  });

  it("reports live pitch and level from a ringing buffer", () => {
    const live = livePitchFromBuffer(sine(329.63, 0.05, 16000), 16000);
    expect(live.voiced).toBe(true);
    expect(Math.round(live.midi)).toBe(64);
    expect(live.level).toBeGreaterThan(0.2);
  });
});

describe("hum melody quantization", () => {
  it("turns sustained pitches into melody notes and a clamped BPM", () => {
    const sampleRate = 16000;
    const audio = concat([
      sine(220, 0.5, sampleRate),
      silence(0.08, sampleRate),
      sine(261.63, 0.5, sampleRate),
      silence(0.08, sampleRate),
      sine(329.63, 0.5, sampleRate),
    ]);
    const analysis = framesToNotes(analyzePitchTrack(audio, sampleRate));
    expect(analysis.notes.length).toBeGreaterThanOrEqual(3);
    expect(analysis.notes[0]!.midi).toBe(57);
    expect(analysis.bpm).toBeGreaterThanOrEqual(64);
    expect(analysis.bpm).toBeLessThanOrEqual(136);
    expect(midiToNoteName(57)).toBe("A3");
    expect(estimateBpm([0, 0.5, 1.0, 1.5])).toBe(120);
  });
});

describe("Krumhansl-Schmuckler key detector", () => {
  it("detects D natural minor from a hummed contour", () => {
    const notes = [
      { midi: 62, durationBeats: 1, confidence: 0.9 },
      { midi: 65, durationBeats: 1, confidence: 0.9 },
      { midi: 69, durationBeats: 1.5, confidence: 0.92 },
      { midi: 67, durationBeats: 0.5, confidence: 0.8 },
      { midi: 65, durationBeats: 1, confidence: 0.88 },
      { midi: 62, durationBeats: 2, confidence: 0.95 },
      { midi: 60, durationBeats: 1, confidence: 0.8 },
      { midi: 57, durationBeats: 1.5, confidence: 0.86 },
    ];
    const detected = detectKeyScale(notes);
    expect(detected.tonic).toBe("D");
    expect(detected.scale).toBe("minor");
    expect(detected.confidence).toBeGreaterThan(0.7);
    expect(formatKeyMatch(detected)).toMatch(/D Natural Minor/);
  });

  it("detects C major and snaps a drifted F# toward the scale", () => {
    const notes = [
      { midi: 60, durationBeats: 1 },
      { midi: 64, durationBeats: 1 },
      { midi: 67, durationBeats: 1 },
      { midi: 72, durationBeats: 2 },
      { midi: 71, durationBeats: 1 },
      { midi: 69, durationBeats: 1 },
      { midi: 67, durationBeats: 1 },
      { midi: 65, durationBeats: 1 },
    ];
    const detected = detectKeyScale(notes);
    expect(detected.tonic).toBe("C");
    expect(detected.scale).toBe("major");
    expect(snapMidiToScale(66.2, detected.tonicPc, detected.scale)).toBe(67);
    expect(snapMidiToScale(60.4, detected.tonicPc, detected.scale)).toBe(60);
    const snapped = snapMelodyToScale([{ midi: 60.4 }, { midi: 64.1 }], detected);
    expect(snapped[0]!.midi).toBe(60);
    expect(snapped[1]!.midi).toBe(64);
  });

  it("recognizes Dorian colour when the raised sixth is present", () => {
    const notes = [
      { midi: 62, durationBeats: 1.2 },
      { midi: 65, durationBeats: 1 },
      { midi: 69, durationBeats: 1 },
      { midi: 71, durationBeats: 1.4 },
      { midi: 69, durationBeats: 1 },
      { midi: 67, durationBeats: 1 },
      { midi: 65, durationBeats: 1 },
      { midi: 62, durationBeats: 2 },
    ];
    const detected = detectKeyScale(notes);
    expect(detected.tonic).toBe("D");
    expect(["dorian", "minor"]).toContain(detected.scale);
  });
});
