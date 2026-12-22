import { describe, expect, it } from "vitest";
import { inferMusicIntent, parseEnsemble, parseMusicAction } from "./music-intent";
import { localArrangement, localCoproduce } from "./music-model";
import { HUM_HOLD_MS, HUM_HOLD_SLOP, createHumHold, humHoldMove, humHoldPressIn, humHoldRelease, humHoldTick } from "./hum-hold";
import { shouldAcceptHumTake } from "./audio-guard";
import { knobFromAngle, knobFromVerticalDrag, clampKnob, knobArcPath } from "./rotary-knob-math";
import { clampVocalKnobs, retuneGlideSeconds, vocalKnobsForPrompt } from "./pitch-engine";
import { DEFAULT_MUSIC_PREFS, parseMusicPreferences, rememberMusicPreference, startupAudioState } from "./music-prefs";
import { AMBIENT_ENGINE_HTML } from "./ambient-engine";
import { synthesizeAmbient } from "./presence-model";

describe("prompt-to-composition differentiation", () => {
  it("separates sleep, energetic, and counted ensembles on the fallback path", () => {
    const sleep = localCoproduce("en", "produce a softer music for sleep");
    const energy = localArrangement("en", "energetic dance beat");
    const ensemble = localArrangement("en", "add 3 flutes and 2 violins and create a music with them");
    expect(sleep.arrangement.bpm).toBeGreaterThanOrEqual(52);
    expect(sleep.arrangement.bpm).toBeLessThanOrEqual(64);
    expect(sleep.arrangement.mixer.drums.mute).toBe(true);
    expect(sleep.arrangement.sections.every((section) => section.drums.length === 0)).toBe(true);
    expect(energy.bpm).toBeGreaterThan(sleep.arrangement.bpm + 20);
    expect(ensemble.ensemble?.find((voice) => voice.instrument === "flute")?.count).toBe(3);
    expect(ensemble.ensemble?.find((voice) => voice.instrument === "violin")?.count).toBe(2);
    expect(inferMusicIntent("softer music for sleep").mood).toBe("sleep");
    expect(parseEnsemble("3 flutes and 2 violins")[0]?.count).toBe(3);
  });
});

describe("hold-to-hum gesture", () => {
  it("treats a short press as no-op and a 220ms hold as hum", () => {
    let state = humHoldPressIn(createHumHold(), 1000);
    expect(humHoldTick(state, 1000 + HUM_HOLD_MS - 1).startHum).toBe(false);
    expect(humHoldRelease(state, 1100).action).toBe("short");
    state = humHoldPressIn(createHumHold(), 2000);
    const held = humHoldTick(state, 2000 + HUM_HOLD_MS);
    expect(held.startHum).toBe(true);
    expect(held.state.phase).toBe("humming");
    expect(humHoldRelease(held.state, 2600).action).toBe("hum-release");
    const jitter = humHoldMove(humHoldPressIn(createHumHold(), 3000, 40, 80), 40 + HUM_HOLD_SLOP - 2, 80);
    expect(jitter.phase).toBe("pressing");
    expect(shouldAcceptHumTake({ durationMs: 180, sampleCount: 4000 })).toBe(false);
    expect(shouldAcceptHumTake({ durationMs: 800, sampleCount: 4000, peakRms: 0.001 })).toBe(false);
  });
});

describe("rotary knobs and AI pitch", () => {
  it("clamps drag math and maps Antares-style auto params", () => {
    expect(clampKnob(4, 0, 1)).toBe(1);
    expect(knobFromVerticalDrag(0.5, -70, 0, 1, 140)).toBeGreaterThan(0.5);
    expect(knobArcPath(36, 36, 28, 0.5, 0, 1)).toContain("A 28 28");
    expect(knobFromAngle(Math.PI * 0.75, 0, 120)).toBe(0);
    expect(knobFromAngle(Math.PI * 0.75 + Math.PI * 1.5, 0, 120)).toBe(120);
    const sleep = vocalKnobsForPrompt("softer music for sleep", { aiAuto: true });
    expect(sleep.retuneMs).toBeGreaterThanOrEqual(90);
    expect(sleep.vowel).toBe("ooh");
    const locked = clampVocalKnobs({ retuneMs: 400, flexTune: -2, aiAuto: false });
    expect(locked.retuneMs).toBe(120);
    expect(locked.flexTune).toBe(0);
    expect(retuneGlideSeconds(0, 0)).toBe(0);
    expect(retuneGlideSeconds(120, 1)).toBeGreaterThan(retuneGlideSeconds(8, 0.1));
  });
});

describe("gentle ambience and saved preferences", () => {
  it("keeps room audio off by default and bounds fallback ambience gain", () => {
    expect(DEFAULT_MUSIC_PREFS.audioEnabled).toBe(false);
    expect(DEFAULT_MUSIC_PREFS.roomAmbienceEnabled).toBe(false);
    expect(DEFAULT_MUSIC_PREFS.autoResumeMusic).toBe(false);
    const start = startupAudioState(null);
    expect(start.shouldPlayAmbience).toBe(false);
    expect(start.shouldPlayMusic).toBe(false);
    const parsed = parseMusicPreferences({ roomAmbienceEnabled: true, ambienceVolume: 0.9, autoRecallOnOpen: true });
    expect(parsed.roomAmbienceEnabled).toBe(false);
    expect(parsed.ambienceVolume).toBe(0);
    expect(startupAudioState(parsed).shouldPlayAmbience).toBe(false);
    expect(startupAudioState({ roomAmbienceEnabled: true, audioEnabled: true, autoResumeMusic: true, autoRecallOnOpen: false }).shouldPlayAmbience).toBe(false);
    expect(startupAudioState({ roomAmbienceEnabled: true, audioEnabled: true, autoResumeMusic: true, autoRecallOnOpen: false }).shouldPlayMusic).toBe(false);
    expect(parseMusicPreferences({ roomAmbienceEnabled: false, ambienceVolume: 0 }).ambienceVolume).toBe(0);
    const remembered = rememberMusicPreference(DEFAULT_MUSIC_PREFS, "I love sleep music with flutes");
    expect(remembered.favoriteMoods).toContain("sleep");
    expect(remembered.favoriteInstruments).toContain("flute");
    for (const kind of ["rain", "cafe", "fireplace", "wind"] as const) {
      const samples = synthesizeAmbient(kind, 0.25, 8000);
      const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
      expect(peak).toBeLessThanOrEqual(0.181);
    }
    expect(AMBIENT_ENGINE_HTML).toContain("makeAmbienceBus");
    expect(AMBIENT_ENGINE_HTML).toContain("playFlute");
    expect(AMBIENT_ENGINE_HTML).toContain("playBowed");
    expect(AMBIENT_ENGINE_HTML).not.toContain("playAmbient(\"rain\")");
    expect(AMBIENT_ENGINE_HTML).toContain("0.14");
  });
});

describe("top-bar and Sophia music dispatch", () => {
  it("parses play, create, twist, hum, and preference directives", () => {
    expect(parseMusicAction("play my saved music")?.action).toBe("play");
    expect(parseMusicAction("add 3 flutes and 2 violins and create a music with them")?.action).toBe("create");
    expect(parseMusicAction("make the music warmer")?.action).toBe("twist");
    expect(parseMusicAction("listen to me hum")?.action).toBe("hum");
    expect(parseMusicAction("I prefer sleep music")?.action).toBe("save_pref");
    expect(parseMusicAction("play softer music for sleep")?.action).toBe("create");
    expect(parseMusicAction("pause the music")?.action).toBe("pause");
    expect(parseMusicAction("stop the music")?.action).toBe("stop");
  });
});
