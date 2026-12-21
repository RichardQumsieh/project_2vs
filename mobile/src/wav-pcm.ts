/** Decode 16-bit PCM WAV files in pure TypeScript. No native codecs. */

export type PcmAudio = {
  sampleRate: number;
  channels: number;
  samples: Float32Array;
};

function ascii(view: DataView, offset: number, length: number) {
  let text = "";
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}

export function isWavBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  return ascii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, 4) === "RIFF"
    && ascii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 8, 4) === "WAVE";
}

export function decodeWavPcm(bytes: Uint8Array): PcmAudio {
  if (bytes.length < 44) throw new Error("wav-too-small");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(view, 0, 4) !== "RIFF" || ascii(view, 8, 4) !== "WAVE") throw new Error("not-wav");

  let offset = 12;
  let format = 1;
  let channels = 1;
  let sampleRate = 16000;
  let bits = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.length) {
    const id = ascii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (id === "fmt ") {
      format = view.getUint16(start, true);
      channels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bits = view.getUint16(start + 14, true);
    } else if (id === "data") {
      dataOffset = start;
      dataSize = Math.min(size, bytes.length - start);
      break;
    }
    offset = start + size + (size % 2);
  }

  if (dataOffset < 0) throw new Error("wav-missing-data");
  if (format !== 1) throw new Error("wav-not-pcm");
  if (bits !== 16) throw new Error("wav-not-16bit");
  if (channels < 1 || channels > 2) throw new Error("wav-bad-channels");
  if (sampleRate < 8000 || sampleRate > 48000) throw new Error("wav-bad-rate");

  const frames = Math.floor(dataSize / (2 * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let mix = 0;
    for (let c = 0; c < channels; c += 1) {
      mix += view.getInt16(dataOffset + (i * channels + c) * 2, true) / 32768;
    }
    samples[i] = mix / channels;
  }
  return { sampleRate, channels, samples };
}

export function decodePcmBuffer(data: ArrayBuffer, encoding: "int16" | "float32", channels = 1): Float32Array {
  if (encoding === "float32") {
    const input = new Float32Array(data);
    if (channels <= 1) return input;
    const frames = Math.floor(input.length / channels);
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
      let mix = 0;
      for (let c = 0; c < channels; c += 1) mix += input[i * channels + c] ?? 0;
      mono[i] = mix / channels;
    }
    return mono;
  }
  const view = new DataView(data);
  const frames = Math.floor(data.byteLength / (2 * Math.max(1, channels)));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let mix = 0;
    for (let c = 0; c < channels; c += 1) mix += view.getInt16((i * channels + c) * 2, true) / 32768;
    mono[i] = mix / channels;
  }
  return mono;
}

export function concatPcm(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const src = i * ratio;
    const left = Math.floor(src);
    const right = Math.min(samples.length - 1, left + 1);
    const frac = src - left;
    out[i] = (samples[left] ?? 0) * (1 - frac) + (samples[right] ?? 0) * frac;
  }
  return out;
}
