import { describe, expect, it } from "vitest";
import { HUM_HOLD_MS, createHumHold, humHoldPressIn, humHoldRelease, humHoldTick, humOverlayPointerEvents, sceneTapShouldToggle } from "./hum-hold";
import { humButtonOwnsTouch, roomPanGestureConfig, sceneTapGestureConfig } from "./studio-gestures";
import { assembleCreatePrompt, shouldUseWizardCompositionPlan } from "./studio-create-prompt";
import { applyFades, noiseGate, normalizePeak, parseKeyScale, pitchCorrect, processImportTake, trimSamples, waveformPeaks } from "./import-edit-math";
import { snapMidiToScale } from "./key-detect";
import { hzToMidi, midiToHz, yinPitch } from "./yin-pitch";
import { parseMusicPreferences, startupAudioState } from "./music-prefs";
import { coldStartAmbienceCommands } from "./cold-start-audio";
import { presenceEn } from "./i18n-presence";

describe("hum-only button state machine", () => {
  it("never treats a short hum-button press as play, and keeps overlays from stealing the hold", () => {
    expect(humOverlayPointerEvents()).toBe("none");
    const pressing = humHoldPressIn(createHumHold(), 1000, 20, 700);
    expect(humHoldRelease(pressing, 1100).action).toBe("short");
    const held = humHoldTick(pressing, 1000 + HUM_HOLD_MS);
    expect(held.startHum).toBe(true);
    expect(humHoldRelease(held.state, 1800).action).toBe("hum-release");
    expect(humButtonOwnsTouch("hum")).toBe(true);
    expect(humButtonOwnsTouch("scene")).toBe(false);
  });

  it("lets a center tap toggle play only when the finger stayed still", () => {
    expect(sceneTapShouldToggle({ dx: 2, dy: 3, durationMs: 120, humming: false, sheetOpen: false })).toBe(true);
    expect(sceneTapShouldToggle({ dx: 40, dy: 2, durationMs: 120, humming: false, sheetOpen: false })).toBe(false);
    expect(sceneTapShouldToggle({ dx: 1, dy: 1, durationMs: 120, humming: true, sheetOpen: false })).toBe(false);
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

describe("create wizard prompt and import edits", () => {
  it("assembles a structured commercial prompt and edits a take", () => {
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
    const samples = Float32Array.from({ length: 1600 }, (_, index) => Math.sin(index / 8) * 0.4);
    expect(waveformPeaks(samples, 8)).toHaveLength(8);
    expect(trimSamples(samples, 0.25, 0.75).length).toBeLessThan(samples.length);
    expect(normalizePeak(samples).reduce((max, sample) => Math.max(max, Math.abs(sample)), 0)).toBeGreaterThan(0.8);
    expect(applyFades(samples, 16000, 20, 20)[0]).toBe(0);
    expect(Math.abs(noiseGate(Float32Array.from([0.001, 0.4]))[0] ?? 1)).toBeLessThan(0.001);
    expect(processImportTake({ samples, sampleRate: 16000, trimStart: 0, trimEnd: 1, gain: 1, normalize: true, fadeInMs: 10, fadeOutMs: 10, noiseReduce: true }).length).toBe(samples.length);
    expect(parseKeyScale("A Natural Minor")).toEqual({ tonicPc: 9, scale: "minor" });
    const sharp = Float32Array.from({ length: 16000 }, (_, index) => Math.sin((2 * Math.PI * 466 * index) / 16000) * 0.5);
    const before = yinPitch(sharp.subarray(2000, 4048), 16000);
    const corrected = pitchCorrect(sharp, 16000, 1, "A major");
    const after = yinPitch(corrected.subarray(2000, Math.min(corrected.length - 1, 4048)), 16000);
    expect(before && after).toBeTruthy();
    const key = parseKeyScale("A major");
    const targetHz = midiToHz(snapMidiToScale(hzToMidi(before?.hz ?? 440), key.tonicPc, key.scale));
    expect(Math.abs((after?.hz ?? 0) - targetHz)).toBeLessThan(Math.abs((before?.hz ?? 0) - targetHz));
  });
});

describe("retired room ambience", () => {
  it("ignores old ambience preference keys and never emits a start command", () => {
    const parsed = parseMusicPreferences({ roomAmbienceEnabled: true, ambienceVolume: 0.18, autoRecallOnOpen: true });
    expect(parsed.roomAmbienceEnabled).toBe(false);
    expect(startupAudioState(parsed).shouldPlayAmbience).toBe(false);
    expect(coldStartAmbienceCommands({ hydrated: true, prefs: parsed })).toEqual([]);
    expect(presenceEn["studio.createTitle"]).toBe("Create song");
    expect(presenceEn["studio.playingNow"]).toBe("Playing now");
  });
});
