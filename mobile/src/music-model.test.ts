import { describe, expect, it } from "vitest";
import { chordTones, localMusicPreset, noteFrequency } from "./music-model";
import { AMBIENT_ENGINE_HTML, ambientEngineCommand } from "./ambient-engine";

describe("music model", () => {
  it("maps scientific pitch and chord symbols", () => {
    expect(Math.round(noteFrequency("A4"))).toBe(440);
    expect(chordTones("Am7")[0]).toMatch(/^A/);
    expect(chordTones("Cmaj7").length).toBeGreaterThanOrEqual(3);
  });

  it("builds a local playable preset for every style", () => {
    for (const style of ["humming", "piano", "lofi", "acoustic", "choir"] as const) {
      const piece = localMusicPreset(style, "en", "soft hopeful humming");
      expect(piece.melody.length).toBeGreaterThanOrEqual(4);
      expect(piece.hummingContour.length).toBeGreaterThanOrEqual(4);
      expect(piece.source).toBe("preset");
    }
    expect(localMusicPreset("humming", "ar").title).toMatch(/همهمة/);
  });
});

describe("ambient engine", () => {
  it("ships a Web Audio document with spatial rooms, formant humming, and layered scenes", () => {
    expect(AMBIENT_ENGINE_HTML).toContain("AudioContext");
    expect(AMBIENT_ENGINE_HTML).toContain("createConvolver");
    expect(AMBIENT_ENGINE_HTML).toContain("createStereoPanner");
    expect(AMBIENT_ENGINE_HTML).toContain("FORMANTS");
    expect(AMBIENT_ENGINE_HTML).toContain("startRain");
    expect(AMBIENT_ENGINE_HTML).toContain("startCafe");
    expect(AMBIENT_ENGINE_HTML).toContain("startFireplace");
    expect(AMBIENT_ENGINE_HTML).toContain("startWind");
    expect(ambientEngineCommand({ type: "playAmbient", kind: "rain" })).toContain("playAmbient");
  });
});
