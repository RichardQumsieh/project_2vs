import { describe, expect, it } from "vitest";
import { chordTones, localArrangement, localCoproduce, localMusicPreset, noteFrequency, scaleNotes } from "./music-model";
import { AMBIENT_ENGINE_HTML, ambientEngineCommand } from "./ambient-engine";
import { capPixelRatio, createOrbit, orbitCamera, shouldDrawFrame, stepOrbit } from "./cozy-room-math";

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

  it("builds multi-section classical and modern arrangements with scale pads", () => {
    const modern = localArrangement("en", "modern melancholic R&B beat at 86 BPM");
    expect(modern.genre).toBe("modern");
    expect(modern.bpm).toBe(86);
    expect(modern.sections.map((section) => section.id)).toEqual(["intro", "verse", "chorus", "bridge", "outro"]);
    const classical = localCoproduce("en", "classical Chopin-style nocturne with cello and piano");
    expect(classical.arrangement.genre).toBe("classical");
    expect(scaleNotes("A minor", "minor").length).toBeGreaterThanOrEqual(7);
    expect(localArrangement("ar").title).toMatch(/ليل|نوكتورن|دافئ/);
  });
});

describe("ambient engine", () => {
  it("ships a lookahead Web Audio studio with six tracks and short reverb", () => {
    expect(AMBIENT_ENGINE_HTML).toContain("AudioContext");
    expect(AMBIENT_ENGINE_HTML).toContain("createConvolver");
    expect(AMBIENT_ENGINE_HTML).toContain("createStereoPanner");
    expect(AMBIENT_ENGINE_HTML).toContain("playArrangement");
    expect(AMBIENT_ENGINE_HTML).toContain("0.62");
    expect(AMBIENT_ENGINE_HTML).toContain("setInterval(scheduler, 25)");
    expect(AMBIENT_ENGINE_HTML).toContain("playPiano");
    expect(AMBIENT_ENGINE_HTML).toContain("playChoir");
    expect(AMBIENT_ENGINE_HTML).toContain("createDynamicsCompressor");
    expect(AMBIENT_ENGINE_HTML).toContain("makeVocalBus");
    expect(AMBIENT_ENGINE_HTML).toContain("\"harmony\"");
    expect(AMBIENT_ENGINE_HTML).toContain("FORMANTS");
    expect(AMBIENT_ENGINE_HTML).not.toContain("setInterval(function () {\n      if (!ctx) return;\n      var osc");
    expect(ambientEngineCommand({ type: "playAmbient", kind: "rain" })).toContain("playAmbient");
  });
});

describe("cozy room math", () => {
  it("caps pixel ratio and damps orbit without springs", () => {
    expect(capPixelRatio(3)).toBe(1.5);
    expect(capPixelRatio(1)).toBe(1);
    const orbit = createOrbit();
    orbit.targetYaw = 1;
    stepOrbit(orbit, 0.016, 0, false);
    expect(orbit.yaw).toBeGreaterThan(0.18);
    expect(orbit.yaw).toBeLessThan(1);
    const cam = orbitCamera(orbit);
    expect(cam.z).toBeGreaterThan(0);
    expect(shouldDrawFrame(100, 0, true)).toBe(false);
    expect(shouldDrawFrame(100, 0, false)).toBe(true);
  });
});
