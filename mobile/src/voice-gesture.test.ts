import { describe, expect, it } from "vitest";
import { compactWave, meteringToLevel, voiceCancelArmed, voiceLockArmed } from "./voice-gesture";

describe("voice note gestures", () => {
  it("cancels toward the leading edge so Arabic layouts slide the other way", () => {
    expect(voiceCancelArmed(-80, false)).toBe(true);
    expect(voiceCancelArmed(80, false)).toBe(false);
    expect(voiceCancelArmed(80, true)).toBe(true);
    expect(voiceCancelArmed(-80, true)).toBe(false);
    expect(voiceLockArmed(-80)).toBe(true);
    expect(voiceLockArmed(20)).toBe(false);
  });

  it("turns microphone levels into a bounded waveform", () => {
    expect(meteringToLevel(-50)).toBe(0);
    expect(meteringToLevel(0)).toBe(1);
    const wave = compactWave([0, 0.5, 1, 0.5], 2);
    expect(wave).toHaveLength(2);
    expect(wave.every((level) => level >= 0 && level <= 1)).toBe(true);
  });
});

describe("voice recorder phases", () => {
  it("returns to idle after send, trash, slide-to-cancel and errors, including from a locked recording", async () => {
    const { nextVoicePhase } = await import("./voice-gesture");
    for (const exit of ["send", "discard", "cancel", "error"] as const) {
      expect(nextVoicePhase("locked", exit)).toBe("idle");
      expect(nextVoicePhase("holding", exit)).toBe("idle");
    }
    expect(nextVoicePhase("idle", "start")).toBe("holding");
    expect(nextVoicePhase("holding", "lock")).toBe("locked");
    expect(nextVoicePhase("locked", "release")).toBe("locked");
    expect(nextVoicePhase("holding", "release")).toBe("idle");
  });
});

describe("hold-to-record release", () => {
  it("sends when the finger is lifted after holding", async () => {
    const { voiceReleaseOutcome } = await import("./voice-gesture");
    expect(voiceReleaseOutcome({ locked: false, cancelArmed: false, heldMs: 2400, moved: false })).toBe("send");
    expect(voiceReleaseOutcome({ locked: false, cancelArmed: false, heldMs: 150, moved: true })).toBe("send");
  });
  it("cancels when slid to cancel", async () => {
    const { voiceReleaseOutcome } = await import("./voice-gesture");
    expect(voiceReleaseOutcome({ locked: false, cancelArmed: true, heldMs: 2000, moved: true })).toBe("cancel");
  });
  it("locks on a quick tap, and keeps a locked recording until its buttons decide", async () => {
    const { voiceReleaseOutcome } = await import("./voice-gesture");
    expect(voiceReleaseOutcome({ locked: false, cancelArmed: false, heldMs: 120, moved: false })).toBe("lock");
    expect(voiceReleaseOutcome({ locked: true, cancelArmed: true, heldMs: 5000, moved: true })).toBe("lock");
  });
  it("locks instead of losing the note when the touch is interrupted", async () => {
    const { voiceReleaseOutcome } = await import("./voice-gesture");
    expect(voiceReleaseOutcome({ locked: false, cancelArmed: false, heldMs: 3000, moved: false, interrupted: true })).toBe("lock");
  });
  it("tracks progress toward cancel and lock", async () => {
    const { voiceCancelProgress, voiceLockProgress } = await import("./voice-gesture");
    expect(voiceCancelProgress(-48, false)).toBeCloseTo(0.5);
    expect(voiceCancelProgress(48, true)).toBeCloseTo(0.5);
    expect(voiceCancelProgress(30, false)).toBe(0);
    expect(voiceCancelProgress(-400, false)).toBe(1);
    expect(voiceLockProgress(-32)).toBeCloseTo(0.5);
    expect(voiceLockProgress(10)).toBe(0);
  });
});
