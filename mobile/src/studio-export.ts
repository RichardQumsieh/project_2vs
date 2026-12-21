import { encodeWav } from "./presence-model";
import { noteFrequency, type MusicArrangement } from "./music-model";

function midiHz(note: string) {
  return noteFrequency(note);
}

/** Offline mono render of the current arrangement for a shareable WAV. */
export function renderArrangementWav(arrangement: MusicArrangement, seconds = 12, sampleRate = 22050): Uint8Array {
  const length = Math.floor(seconds * sampleRate);
  const samples = new Float32Array(length);
  const beat = 60 / Math.max(48, arrangement.bpm);
  const section = arrangement.sections[1] ?? arrangement.sections[0];
  const melody = section?.melody ?? [];
  const bass = section?.bass ?? [];
  const master = arrangement.mixer.master?.mute ? 0 : (arrangement.mixer.master?.volume ?? 1);
  const leadGain = arrangement.mixer.lead?.mute ? 0 : (arrangement.mixer.lead?.volume ?? 0.7);
  const bassGain = arrangement.mixer.bass?.mute ? 0 : (arrangement.mixer.bass?.volume ?? 0.6);

  const paint = (notes: typeof melody, gain: number, harmonic: number) => {
    let t = 0;
    for (const row of notes) {
      const start = typeof row.startBeat === "number" ? row.startBeat : t;
      const dur = Math.max(0.08, row.beats * beat);
      const hz = midiHz(row.note);
      const i0 = Math.floor(start * beat * sampleRate);
      const i1 = Math.min(length, Math.floor((start * beat + dur) * sampleRate));
      for (let i = Math.max(0, i0); i < i1; i++) {
        const env = Math.min(1, (i - i0) / (0.01 * sampleRate)) * Math.max(0, 1 - (i - i0) / Math.max(1, i1 - i0));
        const phase = (2 * Math.PI * hz * i) / sampleRate;
        samples[i] += Math.sin(phase) * env * gain * (row.velocity || 0.55);
        samples[i] += Math.sin(phase * harmonic) * env * gain * 0.22 * (row.velocity || 0.55);
      }
      t = start + row.beats;
    }
  };

  paint(melody, 0.22 * leadGain * master, 2);
  paint(bass, 0.2 * bassGain * master, 1);
  let peak = 0.0001;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]!));
  const norm = Math.min(1, 0.89 / peak);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.tanh(samples[i]! * norm * 1.05);
  return encodeWav(samples, sampleRate);
}
