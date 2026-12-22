import { describe, expect, it } from "vitest";
import {
  abEngine,
  emptyTransport,
  formatTimecode,
  loadTransport,
  neuralTrackFileName,
  pauseTransport,
  persistNeuralSongFields,
  playTransport,
  seekTransport,
  setTransportLoop,
  stemMixGains,
  synthShouldMute,
  tickTransport,
  waveformBars,
} from "./neural-audio-model";
import { STUDIO_PRESETS, VOCAL_STYLES, visibleStudioCopyIsProfessional } from "./studio-presets";
import { presenceEn } from "./i18n-presence";
import { defaultMixer } from "./music-model";

describe("neural audio player state", () => {
  it("loads base64 masters, mutes the synth, and supports seek, loop, and A/B", () => {
    let state = loadTransport(emptyTransport(), { uri: "file://sophia-tracks/take.mp3", trackId: "take", durationMs: 30000 });
    expect(state.loaded).toBe(true);
    expect(state.uri).toContain("sophia-tracks");
    state = playTransport(state);
    expect(state.isPlaying).toBe(true);
    expect(synthShouldMute("neural", state.isPlaying)).toBe(true);
    expect(synthShouldMute("studio", true)).toBe(false);
    state = seekTransport(state, 14000);
    expect(state.positionMs).toBe(14000);
    expect(formatTimecode(state.positionMs)).toBe("0:14");
    expect(formatTimecode(30000)).toBe("0:30");
    state = setTransportLoop(state, true);
    state = tickTransport({ ...state, positionMs: 29900 }, 200);
    expect(state.positionMs).toBe(0);
    expect(state.isPlaying).toBe(true);
    state = pauseTransport(state);
    expect(state.isPlaying).toBe(false);
    expect(abEngine("studio", true)).toBe("neural");
    expect(abEngine("neural", true)).toBe("neural");
    expect(abEngine("neural", false)).toBe("neural");
  });

  it("mixes imported and vocal stems with mute/solo and persists saved MP3 URIs", () => {
    const mixer = defaultMixer();
    mixer.import = { ...mixer.import, volume: 0.5, mute: false, solo: false };
    mixer.voice = { ...mixer.voice, volume: 0.8, mute: true, solo: false };
    const mixed = stemMixGains({ mixer, hasImport: true, hasVocal: true });
    expect(mixed.import).toBeGreaterThan(0);
    expect(mixed.vocal).toBe(0);
    mixer.import = { ...mixer.import, solo: true };
    mixer.lead = { ...mixer.lead, solo: false };
    const soloed = stemMixGains({ mixer, hasImport: true, hasVocal: true });
    expect(soloed.import).toBeGreaterThan(0);
    expect(neuralTrackFileName("Night Session!")).toBe("Night_Session_.mp3");
    expect(persistNeuralSongFields({ neuralUri: "file://sophia-tracks/song.mp3", modelId: "music_v2_5" })).toEqual({
      neuralUri: "file://sophia-tracks/song.mp3",
      engine: "neural",
      modelId: "music_v2_5",
    });
    expect(waveformBars("cinematic", 8)).toHaveLength(8);
  });
});

describe("pro studio presets", () => {
  it("advertises commercial presets and keeps nursery copy out of visible studio text", () => {
    expect(STUDIO_PRESETS.map((preset) => preset.labelKey)).toEqual([
      "ambient.preset.cinematic",
      "ambient.preset.rnb",
      "ambient.preset.orchestral",
      "ambient.preset.worship",
      "ambient.preset.lofi",
      "ambient.preset.ballad",
      "ambient.preset.sleep",
      "ambient.preset.synthwave",
    ]);
    expect(VOCAL_STYLES).toHaveLength(5);
    const visible = [
      presenceEn["ambient.coproducePlaceholder"],
      presenceEn["ambient.lyricsPlaceholder"],
      ...STUDIO_PRESETS.map((preset) => `${preset.prompt} ${presenceEn[preset.labelKey]}`),
    ].join("\n");
    expect(visibleStudioCopyIsProfessional(visible)).toBe(true);
    expect(visible).not.toMatch(/twinkle|nursery|lullaby|little star/i);
    expect(presenceEn["ambient.preset.cinematic"]).toBe("Cinematic Score");
    expect(presenceEn["ambient.engineNeural"]).toContain("music_v2_5");
  });
});
