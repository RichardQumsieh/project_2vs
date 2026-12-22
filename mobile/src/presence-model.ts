/** Pure helpers for Pulse presence, capsules and relief intent. No React Native. */

export type ReliefIntent = "lonely" | "stress" | "overwhelm" | "bored" | "none";

const RELIEF_PATTERNS: Array<{ intent: Exclude<ReliefIntent, "none">; re: RegExp }> = [
  { intent: "lonely", re: /\b(lonely|alone|nobody|no one|isolated|miss (you|them|people)|i feel empty)\b/i },
  { intent: "lonely", re: /(وحيد|وحيدة|أشعر بالوحدة|اشعر بالوحده|لا أحد معي|ما حدا معي)/u },
  { intent: "stress", re: /\b(stress|stressed|anxious|anxiety|panic|can't relax|cannot relax|on edge)\b/i },
  { intent: "stress", re: /(متوتر|متوترة|قلق|قلقة|مضغوط|مضغوطة|توتر)/u },
  { intent: "overwhelm", re: /\b(overwhelm|overwhelmed|too much|can't cope|cannot cope|burn(?:ed|t)? out|exhausted)\b/i },
  { intent: "overwhelm", re: /(مرهق|مرهقة|لا أحتمل|كثير علي|فوق طاقتي|منهك)/u },
  { intent: "bored", re: /\b(bored|boredom|nothing to do|so dull|restless)\b/i },
  { intent: "bored", re: /(مللت|أشعر بالملل|اشعر بالملل|ما في شي|زهقان)/u },
];

export function detectReliefIntent(text: string): ReliefIntent {
  const clean = text.trim();
  if (!clean) return "none";
  for (const row of RELIEF_PATTERNS) {
    if (row.re.test(clean)) return row.intent;
  }
  return "none";
}

export function formatCountdown(ms: number): { days: number; hours: number; minutes: number } {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return { days, hours, minutes };
}

export function capsuleIsLocked(unlockAt: string, now = Date.now()) {
  return new Date(unlockAt).getTime() > now;
}

/** Build a looping mono 16-bit WAV. */
export function encodeWav(samples: Float32Array, sampleRate = 22050): Uint8Array {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clipped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

