import { describe, expect, it } from "vitest";
import {
  AUTOTUNE_PRESETS,
  VOCAL_VOICES,
  VOICE_MOODS,
  VOICE_STYLES,
  formatRecordTimer,
  friendlyVoiceError,
  livePitchMeterReading,
  validateTakeDuration,
} from "./studio-voice-model";

describe("studio voice-to-song model", () => {
  it("validates recording durations and formats timers", () => {
    expect(formatRecordTimer(0)).toBe("00:00");
    expect(formatRecordTimer(65000)).toBe("01:05");
    expect(validateTakeDuration(1200)).toBe("too_short");
    expect(validateTakeDuration(5000)).toBe("ok");
    expect(validateTakeDuration(95000)).toBe("too_long");
  });

  it("computes live pitch stability readings cleanly", () => {
    expect(livePitchMeterReading(0.02, [0.02, 0.03]).active).toBe(false);
    const steady = livePitchMeterReading(0.5, [0.5, 0.5, 0.5, 0.5]);
    expect(steady.active).toBe(true);
    expect(steady.stability).toBeGreaterThan(0.9);
    expect(steady.register).toBe("mid");
  });

  it("maps mic, short take, and quota errors to friendly EN and AR messages", () => {
    expect(friendlyVoiceError(new Error("mic"), "en")).toMatch(/microphone/i);
    expect(friendlyVoiceError(new Error("mic"), "ar")).toMatch(/الميكروفون/);
    expect(friendlyVoiceError("too short", "en")).toMatch(/2 seconds/i);
    expect(friendlyVoiceError("429 quota exceeded", "en")).toMatch(/credits|rate limit/i);
    expect(friendlyVoiceError("429 quota exceeded", "ar")).toMatch(/حد خدمة/);
  });

  it("exposes curated styles, moods, vocal voices, and autotune presets", () => {
    expect(VOICE_STYLES.length).toBeGreaterThanOrEqual(8);
    expect(VOICE_MOODS.length).toBeGreaterThanOrEqual(6);
    expect(VOCAL_VOICES.some((v) => v.id === "keep")).toBe(true);
    expect(VOCAL_VOICES.some((v) => v.id === "instrumental")).toBe(true);
    expect(AUTOTUNE_PRESETS.map((p) => p.strength)).toEqual([0, 0.5, 0.85, 1]);
  });
});
