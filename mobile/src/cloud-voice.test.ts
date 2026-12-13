import { describe, expect, it } from "vitest";
import { boundarySchedule, levelFromFrames, splitForSpeech, spokenWordTimes, voiceCacheKey, wordOffsets } from "./cloud-voice";

describe("splitForSpeech", () => {
  it("keeps the first sentence alone so audio starts fast, and groups the rest", () => {
    const text = "I found three places near you. The first is quiet. The second is busy but fun. The third opens late.";
    const chunks = splitForSpeech(text);
    expect(chunks[0].text).toBe("I found three places near you.");
    expect(chunks.length).toBe(2);
    expect(chunks[1].text).toBe("The first is quiet. The second is busy but fun. The third opens late.");
    for (const chunk of chunks) expect(text.slice(chunk.start, chunk.start + chunk.text.length)).toBe(chunk.text);
  });

  it("joins a tiny opener to the next sentence", () => {
    const chunks = splitForSpeech("Hey! Good to see you again today.");
    expect(chunks[0].text).toBe("Hey! Good to see you again today.");
  });

  it("splits Arabic on its question mark and skips emoji-only runs", () => {
    const chunks = splitForSpeech("مرحبا، كيف حالك؟ أنا هنا لمساعدتك اليوم. 😊");
    expect(chunks.map((c) => c.text)).toEqual(["مرحبا، كيف حالك؟ أنا هنا لمساعدتك اليوم."]);
  });

  it("hard-splits very long sentences under the server limit", () => {
    const long = Array.from({ length: 400 }, () => "word").join(" ");
    for (const chunk of splitForSpeech(long)) expect(chunk.text.length).toBeLessThanOrEqual(1400);
  });

  it("returns nothing for text without words", () => {
    expect(splitForSpeech("  🎉 ... ")).toEqual([]);
  });
});

describe("lip sync from real timestamps", () => {
  it("reads word start times and skips speech tags", () => {
    const spoken = "Hi [pause] there friend";
    const chars = [...spoken];
    const times = chars.map((_, i) => i * 0.1);
    expect(spokenWordTimes(chars, times).map((t) => Math.round(t * 10))).toEqual([0, 11, 17]);
  });

  it("maps spoken words onto the original text offsets", () => {
    const chunk = { text: "Hi there friend", start: 10 };
    const chars = [..."Hi there friend"];
    const times = chars.map((_, i) => i * 0.05);
    const cues = boundarySchedule(chunk, { chars, times });
    expect(cues.map((c) => c.charIndex)).toEqual([10, 13, 19]);
    expect(cues[1].at).toBeCloseTo(0.15);
    expect(wordOffsets(chunk.text)).toEqual([0, 3, 9]);
  });

  it("spreads words over the duration when there are no timestamps", () => {
    const cues = boundarySchedule({ text: "one two", start: 0 }, { duration: 1 });
    expect(cues.length).toBe(2);
    expect(cues[1].at).toBeGreaterThan(0.4);
    expect(boundarySchedule({ text: "one two", start: 0 }, {})).toEqual([]);
  });

  it("turns PCM frames into a mouth level", () => {
    expect(levelFromFrames([])).toBe(0);
    expect(levelFromFrames(new Array(256).fill(0.001))).toBe(0);
    const loud = levelFromFrames(Array.from({ length: 256 }, (_, i) => Math.sin(i / 3) * 0.3));
    expect(loud).toBeGreaterThan(0.5);
    expect(loud).toBeLessThanOrEqual(1);
  });

  it("keys the client cache by text, persona and emotion", () => {
    expect(voiceCacheKey("hi", "masculine")).toBe(voiceCacheKey("hi", "masculine"));
    expect(voiceCacheKey("hi", "masculine", "sad")).not.toBe(voiceCacheKey("hi", "masculine"));
  });
});
