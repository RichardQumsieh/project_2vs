import { describe, expect, it } from "vitest";
import { cueTimeMs, estimateTimeline, SpeechClock, syllables, tokenizeWords, wordIndexAtChar, wordIndexAtMs } from "./speech-timing";

describe("speech timing", () => {
  it("tokenizes with character offsets", () => {
    expect(tokenizeWords("  Hi there,  Sam!")).toEqual([
      { text: "Hi", start: 2, end: 4 },
      { text: "there,", start: 5, end: 11 },
      { text: "Sam!", start: 13, end: 17 },
    ]);
  });

  it("counts syllables roughly and paces non-Latin text", () => {
    expect(syllables("hello")).toBe(2);
    expect(syllables("make")).toBe(1);
    expect(syllables("incredible")).toBeGreaterThanOrEqual(3);
    expect(syllables("مرحبا")).toBeGreaterThanOrEqual(1);
  });

  it("estimates a natural pace with pauses at punctuation", () => {
    const text = "Sophia speaks at a calm and natural pace for everyone listening today.";
    const timeline = estimateTimeline(text);
    const wpm = (timeline.words.length / timeline.totalMs) * 60_000;
    expect(wpm).toBeGreaterThan(120);
    expect(wpm).toBeLessThan(210);
    const withComma = estimateTimeline("Well, okay");
    const without = estimateTimeline("Well okay");
    expect(withComma.words[1].atMs).toBeGreaterThan(without.words[1].atMs);
    // Starts are strictly increasing.
    for (let index = 1; index < timeline.words.length; index += 1) {
      expect(timeline.words[index].atMs).toBeGreaterThan(timeline.words[index - 1].atMs);
    }
  });

  it("speeds up with the rate and marks emphasis", () => {
    const slow = estimateTimeline("This is REALLY important to remember.", 0.8);
    const fast = estimateTimeline("This is REALLY important to remember.", 1.4);
    expect(fast.totalMs).toBeLessThan(slow.totalMs);
    expect(slow.words.find((word) => word.text === "REALLY")?.emphasis).toBe(true);
    expect(slow.words.find((word) => word.text === "is")?.emphasis).toBe(false);
  });

  it("maps characters and times to words", () => {
    const timeline = estimateTimeline("one two three");
    expect(wordIndexAtChar(timeline, 0)).toBe(0);
    expect(wordIndexAtChar(timeline, 4)).toBe(1);
    expect(wordIndexAtChar(timeline, 99)).toBe(2);
    expect(wordIndexAtMs(timeline, -1)).toBe(-1);
    expect(wordIndexAtMs(timeline, 0)).toBe(0);
    expect(wordIndexAtMs(timeline, timeline.words[2].atMs + 1)).toBe(2);
    expect(cueTimeMs(timeline, { atWord: 1 })).toBe(timeline.words[1].atMs);
    expect(cueTimeMs(timeline, { atWord: 50 })).toBe(timeline.words[2].atMs);
    expect(cueTimeMs(timeline, { atMs: 999_999 })).toBe(timeline.totalMs);
  });

  it("re-syncs the clock to engine word boundaries", () => {
    const timeline = estimateTimeline("alpha beta gamma delta epsilon");
    const clock = new SpeechClock(timeline, 1000);
    // The engine is 900 ms late reaching "gamma": snap.
    const gamma = timeline.words[2];
    clock.boundary(gamma.start, 1000 + gamma.atMs + 900);
    expect(clock.synced).toBe(true);
    expect(clock.wordIndex(1000 + gamma.atMs + 900 + 1)).toBe(2);
    // Small drift glides half-way rather than jumping.
    const delta = timeline.words[3];
    const before = clock.elapsed(5000);
    clock.boundary(delta.start, 1000 + 900 + delta.atMs + 100);
    expect(clock.elapsed(5000)).toBeCloseTo(before - 50, 0);
  });

  it("ends on finish, keeps time running and goes quiet", () => {
    const timeline = estimateTimeline("short reply here");
    const clock = new SpeechClock(timeline, 0);
    expect(clock.speaking(10)).toBe(true);
    expect(clock.amplitude(timeline.words[0].durationMs / 2)).toBeGreaterThan(0.3);
    clock.finish(200);
    expect(clock.speaking(300)).toBe(false);
    expect(clock.amplitude(300)).toBe(0);
    expect(clock.wordIndex(300)).toBe(2);
    expect(clock.elapsed(5000)).toBe(5000);
  });

  it("stops speaking on the estimate alone when no engine reports", () => {
    const timeline = estimateTimeline("muted performance");
    const clock = new SpeechClock(timeline, 0);
    expect(clock.speaking(timeline.totalMs - 1)).toBe(true);
    expect(clock.speaking(timeline.totalMs + 1)).toBe(false);
  });
});
