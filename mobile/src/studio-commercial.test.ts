import { describe, expect, it } from "vitest";
import { roomPanGestureConfig, sceneTapGestureConfig, sceneTapShouldToggle } from "./studio-gestures";
import { assembleCreatePrompt, shouldUseWizardCompositionPlan } from "./studio-create-prompt";
import { parseMusicPreferences, startupAudioState } from "./music-prefs";
import { coldStartAmbienceCommands } from "./cold-start-audio";
import { presenceAr, presenceEn } from "./i18n-presence";

describe("studio scene tap", () => {
  it("lets a center tap toggle play only when the finger stayed still", () => {
    expect(sceneTapShouldToggle({ dx: 2, dy: 3, durationMs: 120, sheetOpen: false })).toBe(true);
    expect(sceneTapShouldToggle({ dx: 40, dy: 2, durationMs: 120, sheetOpen: false })).toBe(false);
    expect(sceneTapShouldToggle({ dx: 1, dy: 1, durationMs: 120, sheetOpen: true })).toBe(false);
  });
});

describe("studio gesture config", () => {
  it("activates room pans on horizontal travel and fails on vertical travel", () => {
    const pan = roomPanGestureConfig();
    expect(pan.activeOffsetX).toEqual([-24, 24]);
    expect(pan.failOffsetY).toEqual([-18, 18]);
    expect(sceneTapGestureConfig().maxDistance).toBe(14);
  });
});

describe("create wizard prompt", () => {
  it("assembles a structured commercial prompt", () => {
    const prompt = assembleCreatePrompt({
      idea: "Night train through rain-lit streets",
      genre: "cinematic",
      mood: "Melancholy",
      era: "Modern polished",
      instrumental: false,
      vocalStyle: "Warm Female",
      lyrics: "[Verse]\nStay with the light",
      durationMs: 60000,
      bpm: "78",
      key: "D minor",
    });
    expect(prompt).toMatch(/Night train/);
    expect(prompt).toMatch(/78 BPM/);
    expect(shouldUseWizardCompositionPlan({ idea: "plain", lyrics: "[Chorus]\nHold" })).toBe(true);
  });
});

describe("retired room ambience and removed mixer/import/voice strings", () => {
  it("ignores old ambience preference keys and keeps removed studio features out of EN and AR copy", () => {
    const parsed = parseMusicPreferences({ roomAmbienceEnabled: true, ambienceVolume: 0.18, autoRecallOnOpen: true });
    expect(parsed.roomAmbienceEnabled).toBe(false);
    expect(startupAudioState(parsed).shouldPlayAmbience).toBe(false);
    expect(coldStartAmbienceCommands({ hydrated: true, prefs: parsed })).toEqual([]);
    expect(presenceEn["studio.createTitle"]).toBe("Create song");
    for (const key of ["studio.voice", "studio.voiceTitle", "studio.recordTake", "ambient.humHold", "music.humQuick"]) {
      expect(key in presenceEn).toBe(false);
      expect(key in presenceAr).toBe(false);
    }
    expect("studio.mixer" in presenceEn).toBe(false);
    expect("studio.import" in presenceEn).toBe(false);
    expect("studio.mixer" in presenceAr).toBe(false);
    expect("studio.import" in presenceAr).toBe(false);
  });
});
