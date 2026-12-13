/**
 * Pure helpers for Sophia's cloud voice (no React Native imports, so they are unit tested).
 *
 * The phone speaks a reply sentence by sentence: the first sentence is fetched alone so audio
 * starts fast, the next chunk is fetched while the current one plays. Lip sync follows the real
 * audio: per-character timestamps from the server become word boundaries on the original text,
 * fired against the player's actual playback position.
 */

export type SpeechChunk = { text: string; start: number };

const SENTENCE = /[^.!?؟…\n]+(?:[.!?؟…]+["')\]]*|\n+|$)/g;
const FIRST_MAX = 220;
const CHUNK_MAX = 360;
const HARD_MAX = 1_400;

function hasWords(text: string) {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Split a reply into speakable chunks with their offsets in the original text. */
export function splitForSpeech(text: string): SpeechChunk[] {
  const sentences: SpeechChunk[] = [];
  for (const match of text.matchAll(SENTENCE)) {
    const raw = match[0];
    if (!hasWords(raw)) continue;
    const lead = raw.length - raw.trimStart().length;
    sentences.push({ text: raw.trim(), start: (match.index ?? 0) + lead });
  }
  const pieces: SpeechChunk[] = [];
  for (const sentence of sentences) {
    if (sentence.text.length <= HARD_MAX) {
      pieces.push(sentence);
      continue;
    }
    let offset = 0;
    while (offset < sentence.text.length) {
      let end = Math.min(sentence.text.length, offset + HARD_MAX);
      if (end < sentence.text.length) {
        const space = sentence.text.lastIndexOf(" ", end);
        if (space > offset + 40) end = space;
      }
      const part = sentence.text.slice(offset, end);
      const lead = part.length - part.trimStart().length;
      if (hasWords(part)) pieces.push({ text: part.trim(), start: sentence.start + offset + lead });
      offset = end;
    }
  }
  const chunks: SpeechChunk[] = [];
  for (const piece of pieces) {
    const last = chunks[chunks.length - 1];
    const limit = chunks.length === 1 ? FIRST_MAX : CHUNK_MAX;
    // The first chunk stays one sentence (fast start) unless it's tiny like "Hey!".
    const joinFirst = chunks.length === 1 && last.text.length < 28;
    if (last && (chunks.length > 1 || joinFirst) && last.text.length + 1 + piece.text.length <= (joinFirst ? FIRST_MAX : limit)) {
      last.text = text.slice(last.start, piece.start + piece.text.length).trim();
    } else {
      chunks.push({ ...piece });
    }
  }
  return chunks;
}

/** Character offsets of each word in a text (runs of non-space that contain a letter or digit). */
export function wordOffsets(text: string): number[] {
  const offsets: number[] = [];
  for (const match of text.matchAll(/\S+/g)) if (hasWords(match[0])) offsets.push(match.index ?? 0);
  return offsets;
}

/** Start time (s) of each spoken word from per-grapheme timestamps, skipping [tags] and <tags>. */
export function spokenWordTimes(chars: string[], times: number[]): number[] {
  const starts: number[] = [];
  let inWord = false;
  let wordStart = 0;
  let wordHasLetters = false;
  let tag: "]" | ">" | null = null;
  const close = () => {
    if (inWord && wordHasLetters) starts.push(wordStart);
    inWord = false;
    wordHasLetters = false;
  };
  for (let i = 0; i < Math.min(chars.length, times.length); i += 1) {
    const c = chars[i];
    if (tag) {
      if (c === tag) tag = null;
      continue;
    }
    if (c === "[" || c === "<") {
      close();
      tag = c === "[" ? "]" : ">";
      continue;
    }
    if (/^\s+$/.test(c) || c === "") {
      close();
      continue;
    }
    if (!inWord) {
      inWord = true;
      wordStart = times[i];
    }
    if (hasWords(c)) wordHasLetters = true;
  }
  close();
  return starts;
}

export type BoundaryCue = { at: number; charIndex: number };

/**
 * When to report each word of a chunk, in seconds of that chunk's audio. Uses the provider's
 * timestamps (word k of the spoken text ↔ word k of the original), else spreads words over the
 * known duration, else nothing (the conductor's own estimate carries on).
 */
export function boundarySchedule(chunk: SpeechChunk, clip: { chars?: string[]; times?: number[]; duration?: number }): BoundaryCue[] {
  const offsets = wordOffsets(chunk.text);
  if (!offsets.length) return [];
  if (clip.chars?.length && clip.times?.length) {
    const spoken = spokenWordTimes(clip.chars, clip.times);
    if (spoken.length) {
      const cues: BoundaryCue[] = [];
      const ratio = spoken.length / offsets.length;
      for (let k = 0; k < offsets.length; k += 1) {
        // Same count: 1:1. Text normalization can split "3pm" into two words: map proportionally.
        const at = spoken[Math.min(spoken.length - 1, Math.round(k * ratio))];
        cues.push({ at, charIndex: chunk.start + offsets[k] });
      }
      return cues;
    }
  }
  if (clip.duration && clip.duration > 0) {
    const length = Math.max(1, chunk.text.length);
    return offsets.map((offset) => ({ at: (offset / length) * clip.duration! * 0.95, charIndex: chunk.start + offset }));
  }
  return [];
}

/** Mouth energy 0..1 from a frame of PCM samples (-1..1). Speech RMS sits around 0.05–0.3. */
export function levelFromFrames(frames: readonly number[] | undefined): number {
  if (!frames?.length) return 0;
  let sum = 0;
  const step = frames.length > 512 ? Math.floor(frames.length / 512) : 1;
  let n = 0;
  for (let i = 0; i < frames.length; i += step) {
    sum += frames[i] * frames[i];
    n += 1;
  }
  const rms = Math.sqrt(sum / Math.max(1, n));
  if (rms < 0.012) return 0;
  return Math.min(1, Math.pow(rms * 4, 0.7));
}

/** Small stable hash for client cache file names. */
export function voiceCacheKey(text: string, persona: string, emotion?: string) {
  let h = 2166136261;
  const input = persona + "|" + (emotion ?? "") + "|" + text;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36) + input.length.toString(36);
}
