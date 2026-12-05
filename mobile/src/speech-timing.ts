/**
 * Word timing for Sophia's spoken replies. Pure maths, no React or native code,
 * so the same clock drives the voice, the word-by-word text and the gestures.
 *
 * Device engines that report word boundaries re-sync the clock as they speak;
 * engines that do not (or a muted reply) run on the estimate alone.
 */

export type SpokenWord = {
  /** The word as written, punctuation attached. */
  text: string;
  /** Character offset of the word's first letter in the reply. */
  start: number;
  /** Character offset one past the word's last character. */
  end: number;
  /** Estimated start, ms from the beginning of speech. */
  atMs: number;
  /** Estimated length of the word itself, ms. */
  durationMs: number;
  /** A stressed word: long, shouted, emphatic or closing a clause. */
  emphasis: boolean;
};

export type SpeechTimeline = {
  text: string;
  words: SpokenWord[];
  totalMs: number;
};

/** Tuned so a 1.0 device rate lands near natural conversation, ~165 words per minute. */
const MIN_WORD_MS = 220;
const SYLLABLE_MS = 190;
const WORD_GAP_MS = 40;

const EMPHATIC = /^(really|very|so|never|always|absolutely|exactly|definitely|important|love|amazing|incredible|must|only|every|first|finally)$/i;

/** Rough syllable count; good enough to pace speech, not for linguistics. */
export function syllables(word: string): number {
  const letters = word.toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, "");
  if (!letters) {
    // Non-Latin scripts (Arabic, CJK…): pace by visible characters.
    const visible = word.replace(/[\s\p{P}]/gu, "").length;
    return Math.max(1, Math.round(visible / 2.4));
  }
  const groups = letters.replace(/e$/, "").match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

function pauseAfter(word: string): number {
  if (/[.!?…]["')\]]*$/.test(word)) return 380;
  if (/[;:]["')\]]*$/.test(word)) return 260;
  if (/[,—–]["')\]]*$/.test(word)) return 170;
  return 0;
}

function isEmphatic(word: string, index: number, words: string[]): boolean {
  const bare = word.replace(/[^\p{L}\p{N}]/gu, "");
  if (!bare) return false;
  if (bare.length >= 3 && bare === bare.toUpperCase() && /\p{Lu}/u.test(bare)) return true;
  if (/!/.test(word)) return true;
  if (EMPHATIC.test(bare)) return true;
  if (bare.length >= 9) return true;
  // The word that closes a clause carries the stress in English prosody.
  return pauseAfter(word) >= 260 && index > 0 && words.length > 3;
}

/** Splits a reply into words with their character offsets. */
export function tokenizeWords(text: string): Array<{ text: string; start: number; end: number }> {
  const words: Array<{ text: string; start: number; end: number }> = [];
  const pattern = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    words.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return words;
}

/** Estimated timeline at a device speech rate (1 = normal). */
export function estimateTimeline(text: string, rate = 1): SpeechTimeline {
  const safeRate = Number.isFinite(rate) && rate > 0 ? Math.min(2, Math.max(0.5, rate)) : 1;
  const tokens = tokenizeWords(text);
  const plain = tokens.map((token) => token.text);
  const pace = safeRate;
  let cursor = 0;
  const words: SpokenWord[] = tokens.map((token, index) => {
    const durationMs = Math.max(MIN_WORD_MS, syllables(token.text) * SYLLABLE_MS) / pace;
    const word: SpokenWord = {
      ...token,
      atMs: Math.round(cursor),
      durationMs: Math.round(durationMs),
      emphasis: isEmphatic(token.text, index, plain),
    };
    cursor += durationMs + (WORD_GAP_MS + pauseAfter(token.text)) / pace;
    return word;
  });
  return { text, words, totalMs: Math.round(cursor) };
}

/** Index of the word that contains (or follows) a character offset. */
export function wordIndexAtChar(timeline: SpeechTimeline, charIndex: number): number {
  const { words } = timeline;
  if (words.length === 0) return -1;
  for (let index = 0; index < words.length; index += 1) {
    if (charIndex < words[index].end) return index;
  }
  return words.length - 1;
}

/** Index of the word being spoken at `elapsedMs` (-1 before the first word). */
export function wordIndexAtMs(timeline: SpeechTimeline, elapsedMs: number): number {
  const { words } = timeline;
  if (words.length === 0 || elapsedMs < 0) return -1;
  let low = 0;
  let high = words.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (words[mid].atMs <= elapsedMs) low = mid;
    else high = mid - 1;
  }
  return words[low].atMs <= elapsedMs ? low : -1;
}

/** Converts a cue that names a word or a time into ms on this timeline. */
export function cueTimeMs(timeline: SpeechTimeline, cue: { atWord?: number; atMs?: number }): number {
  if (typeof cue.atWord === "number" && Number.isFinite(cue.atWord) && timeline.words.length > 0) {
    const index = Math.min(timeline.words.length - 1, Math.max(0, Math.round(cue.atWord)));
    return timeline.words[index].atMs;
  }
  if (typeof cue.atMs === "number" && Number.isFinite(cue.atMs)) {
    return Math.min(Math.max(0, timeline.totalMs), Math.max(0, cue.atMs));
  }
  return 0;
}

/**
 * The spoken clock. Starts on the estimate; each word boundary from the engine
 * moves the clock so the estimate lines up with what is really being said.
 * Drift is corrected smoothly (never jumping backwards more than one word).
 */
export class SpeechClock {
  readonly timeline: SpeechTimeline;
  private startedAt: number;
  private finishedAt: number | null = null;
  private boundaryDriven = false;

  constructor(timeline: SpeechTimeline, nowMs: number) {
    this.timeline = timeline;
    this.startedAt = nowMs;
  }

  /** The engine reached the word starting at `charIndex`. */
  boundary(charIndex: number, nowMs: number) {
    if (this.finishedAt !== null) return;
    const index = wordIndexAtChar(this.timeline, charIndex);
    if (index < 0) return;
    this.boundaryDriven = true;
    const expected = this.timeline.words[index].atMs;
    const target = nowMs - expected;
    // Small drift: glide half-way. Large drift (engine lag at start): snap.
    const drift = target - this.startedAt;
    this.startedAt += Math.abs(drift) > 600 ? drift : drift * 0.5;
  }

  /** The engine started audio later than we began the clock. */
  restart(nowMs: number) {
    if (this.finishedAt === null) this.startedAt = nowMs;
  }

  finish(nowMs: number) {
    if (this.finishedAt === null) this.finishedAt = nowMs;
  }

  get synced() {
    return this.boundaryDriven;
  }

  /** ms since speech began. Keeps running after the words end so trailing gestures and shots can settle. */
  elapsed(nowMs: number) {
    return Math.max(0, nowMs - this.startedAt);
  }

  get finished() {
    return this.finishedAt !== null;
  }

  /** Word index being spoken; the whole text once finished. */
  wordIndex(nowMs: number) {
    if (this.finishedAt !== null) return this.timeline.words.length - 1;
    return wordIndexAtMs(this.timeline, this.elapsed(nowMs));
  }

  /** True while words are still being spoken (estimate or engine). */
  speaking(nowMs: number) {
    if (this.finishedAt !== null) return false;
    // A boundary-driven engine says when it is done; give the estimate 1.5 s of slack.
    return this.elapsed(nowMs) <= this.timeline.totalMs + (this.boundaryDriven ? 1500 : 0);
  }

  /**
   * Mouth/head energy 0..1 for the current instant: syllable pulses inside
   * words, near zero in the gaps, with a lift on emphasised words.
   */
  amplitude(nowMs: number) {
    if (!this.speaking(nowMs)) return 0;
    const elapsed = this.elapsed(nowMs);
    const index = wordIndexAtMs(this.timeline, elapsed);
    if (index < 0) return 0;
    const word = this.timeline.words[index];
    const into = elapsed - word.atMs;
    if (into > word.durationMs) return 0.04;
    const count = syllables(word.text);
    const pulse = Math.abs(Math.sin((into / Math.max(1, word.durationMs)) * Math.PI * count));
    return Math.min(1, (word.emphasis ? 0.62 : 0.42) + pulse * (word.emphasis ? 0.38 : 0.34));
  }

  /** 0..1 pulse over the first ~280 ms of a stressed word, for emphasis nods. */
  emphasis(nowMs: number) {
    if (!this.speaking(nowMs)) return 0;
    const elapsed = this.elapsed(nowMs);
    const index = wordIndexAtMs(this.timeline, elapsed);
    if (index < 0 || !this.timeline.words[index].emphasis) return 0;
    const into = (elapsed - this.timeline.words[index].atMs) / 280;
    return into < 0 || into > 1 ? 0 : Math.sin(into * Math.PI);
  }
}
