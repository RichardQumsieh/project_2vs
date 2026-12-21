import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_AUDIO_SOURCES,
  MAX_AUDIO_VOICES,
  canBeginHum,
  clampAudioTime,
  createSerialQueue,
  recoverAudioState,
  shouldAcceptHumTake,
  stealUntilCapped,
  stealVoices,
} from "./audio-guard";
import { AMBIENT_ENGINE_HTML } from "./ambient-engine";

describe("audio voice capping and recovery", () => {
  it("steals the oldest voices once the cap is exceeded", () => {
    const voices = Array.from({ length: MAX_AUDIO_VOICES + 3 }, (_, index) => index);
    const result = stealVoices(voices);
    expect(result.stolen).toEqual([0, 1, 2]);
    expect(result.kept).toHaveLength(MAX_AUDIO_VOICES);
    expect(stealVoices([1, 2, 3]).stolen).toEqual([]);
  });

  it("clamps non-finite or past schedule times", () => {
    expect(clampAudioTime(1.2, 0.4)).toBeCloseTo(1.205);
    expect(clampAudioTime(1.2, Number.NaN)).toBeCloseTo(1.205);
    expect(clampAudioTime(Number.POSITIVE_INFINITY, 2)).toBeCloseTo(2);
  });

  it("rebuilds a closed context and resumes interrupted audio", () => {
    expect(recoverAudioState("closed")).toBe("rebuild");
    expect(recoverAudioState(null)).toBe("rebuild");
    expect(recoverAudioState("interrupted")).toBe("resume");
    expect(recoverAudioState("suspended")).toBe("resume");
    expect(recoverAudioState("running")).toBe("ok");
  });

  it("ships a limited, voice-capped engine with guarded scheduling", () => {
    expect(AMBIENT_ENGINE_HTML).toContain("createDynamicsCompressor");
    expect(AMBIENT_ENGINE_HTML).toContain("MAX_VOICES = 22");
    expect(AMBIENT_ENGINE_HTML).toContain("MAX_SOURCES = 24");
    expect(AMBIENT_ENGINE_HTML).toContain("claimVoice");
    expect(AMBIENT_ENGINE_HTML).toContain("safeTime");
    expect(AMBIENT_ENGINE_HTML).toContain("interrupted");
    expect(AMBIENT_ENGINE_HTML).toContain("rebuildContext");
    expect(AMBIENT_ENGINE_HTML).toContain("safeResume");
  });

  it("steals oldest groups until both voice and source caps hold", () => {
    const voices = Array.from({ length: 8 }, (_, index) => ({ id: index, sources: 4 }));
    const result = stealUntilCapped(voices);
    expect(result.kept.reduce((sum, voice) => sum + voice.sources, 0)).toBeLessThanOrEqual(MAX_AUDIO_SOURCES);
    expect(result.kept.length).toBeLessThanOrEqual(MAX_AUDIO_VOICES);
    expect(result.stolen[0]?.id).toBe(0);
  });

  it("serializes overlapping recorder operations", async () => {
    const enqueue = createSerialQueue();
    const order: number[] = [];
    const first = enqueue(async () => {
      order.push(1);
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push(2);
      return "a";
    });
    const second = enqueue(async () => {
      order.push(3);
      return "b";
    });
    await expect(Promise.all([first, second])).resolves.toEqual(["a", "b"]);
    expect(order).toEqual([1, 2, 3]);
  });
});

describe("hum recording guards", () => {
  it("rejects ultra-short, empty, or silent takes", () => {
    expect(shouldAcceptHumTake({ durationMs: 180, sampleCount: 4000 })).toBe(false);
    expect(shouldAcceptHumTake({ durationMs: 800, sampleCount: 20 })).toBe(false);
    expect(shouldAcceptHumTake({ durationMs: 800, sampleCount: 4000, peakRms: 0.001 })).toBe(false);
    expect(shouldAcceptHumTake({ durationMs: 640, sampleCount: 4000, peakRms: 0.08 })).toBe(true);
  });

  it("blocks overlapping hum starts", () => {
    expect(canBeginHum({ busy: false, recording: false })).toBe(true);
    expect(canBeginHum({ busy: true, recording: false })).toBe(false);
    expect(canBeginHum({ busy: false, recording: true })).toBe(false);
  });
});

describe("bundled room photos", () => {
  it("ships the four photorealistic room plates", () => {
    for (const name of ["hearth.jpg", "loft.jpg", "lounge.jpg", "observatory.jpg"]) {
      expect(existsSync(join(__dirname, "../assets/rooms", name))).toBe(true);
    }
  });
});
