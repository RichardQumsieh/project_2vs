// Synthesises Sophia's original UI and call sounds (no samples, no third-party audio).
// Run: node scripts/synth-sounds.mjs  -> assets/sounds/*.wav (16-bit mono 22.05 kHz)
import { mkdirSync, writeFileSync } from "node:fs";

const RATE = 22050;
const out = new URL("../assets/sounds/", import.meta.url);
mkdirSync(out, { recursive: true });

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const buffer = (seconds) => new Float64Array(Math.round(seconds * RATE));
const note = (n) => 440 * 2 ** ((n - 69) / 12);

/** Soft marimba/toy-piano voice: fundamental + bright 4x partial, quick attack, exponential decay. */
function mallet(buf, start, freq, { dur = 0.45, gain = 0.5, decay = 7, bright = 0.25 } = {}) {
  const s0 = Math.round(start * RATE);
  const n = Math.round(dur * RATE);
  for (let i = 0; i < n && s0 + i < buf.length; i += 1) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.004) * Math.exp(-decay * t);
    const v = Math.sin(2 * Math.PI * freq * t) + bright * Math.exp(-decay * 3 * t) * Math.sin(2 * Math.PI * freq * 4 * t) + 0.12 * Math.sin(2 * Math.PI * freq * 2 * t);
    buf[s0 + i] += gain * env * v;
  }
}
/** Pitch sweep "bloop"/"pop". */
function sweep(buf, start, f0, f1, dur, gain, decay = 30) {
  const s0 = Math.round(start * RATE);
  let phase = 0;
  for (let i = 0; i < Math.round(dur * RATE) && s0 + i < buf.length; i += 1) {
    const t = i / RATE;
    const f = f0 * (f1 / f0) ** (t / dur);
    phase += (2 * Math.PI * f) / RATE;
    const env = Math.min(1, t / 0.003) * Math.exp(-decay * t) * Math.min(1, (dur - t) / 0.01);
    buf[s0 + i] += gain * env * Math.sin(phase);
  }
}
function fadeTail(buf, seconds = 0.01) {
  const n = Math.round(seconds * RATE);
  for (let i = 0; i < n; i += 1) buf[buf.length - 1 - i] *= i / n;
}
function save(name, buf) {
  fadeTail(buf);
  writeFileSync(new URL(name, out), wav(Array.from(buf)));
}

// --- UI (all under 150 ms) ---
{ const b = buffer(0.07); sweep(b, 0, 950, 480, 0.07, 0.55, 45); save("ui-tap.wav", b); }
{ const b = buffer(0.13); sweep(b, 0, 380, 1150, 0.12, 0.5, 14); save("ui-send.wav", b); }
{ const b = buffer(0.145); mallet(b, 0, note(88), { dur: 0.145, gain: 0.32, decay: 18, bright: 0.15 }); mallet(b, 0.035, note(95), { dur: 0.11, gain: 0.22, decay: 22, bright: 0.1 }); save("ui-open.wav", b); }
{
  // Page turn: a soft paper "fwip" (band-limited noise sweep) with a tiny low pop.
  const b = buffer(0.14);
  let lp = 0, prev = 0, seed = 7;
  for (let i = 0; i < b.length; i += 1) {
    const t = i / RATE;
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const white = seed / 0x3fffffff - 1;
    const cut = 0.08 + 0.5 * (t / 0.14);
    lp += cut * (white - lp);
    const hp = lp - prev; prev = lp;
    const env = Math.sin(Math.PI * Math.min(1, t / 0.14)) ** 2;
    b[i] = 0.9 * env * hp;
  }
  sweep(b, 0.0, 300, 180, 0.06, 0.18, 40);
  save("ui-page.wav", b);
}

// --- Calls ---
{
  // Outgoing ringback: two gentle notes, then rest (3 s loop).
  const b = buffer(3);
  mallet(b, 0.0, note(72), { dur: 0.9, gain: 0.35, decay: 3.2, bright: 0.12 });
  mallet(b, 0.32, note(79), { dur: 0.9, gain: 0.32, decay: 3.2, bright: 0.12 });
  save("call-ringback.wav", b);
}
{
  // Incoming ringtone: a bright toy-xylophone phrase (3 s loop).
  const b = buffer(3);
  const phrase = [84, 88, 91, 96, 91, 88, 91, 84];
  phrase.forEach((n, i) => mallet(b, i * 0.14, note(n), { dur: 0.5, gain: 0.34, decay: 6, bright: 0.3 }));
  [84, 88, 91, 96, 91, 88, 91, 84].forEach((n, i) => mallet(b, 1.3 + i * 0.14, note(n + (i === 7 ? 7 : 0)), { dur: 0.5, gain: 0.3, decay: 6, bright: 0.3 }));
  save("call-ringtone.wav", b);
}
{
  // Hang-up: three descending notes.
  const b = buffer(0.55);
  [79, 76, 72].forEach((n, i) => mallet(b, i * 0.11, note(n), { dur: 0.32, gain: 0.38, decay: 9, bright: 0.15 }));
  save("call-end.wav", b);
}
console.log("ok");
