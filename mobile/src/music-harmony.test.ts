import { describe, expect, it } from "vitest";
import { anchorHumMelody, localHumArrangement, writeSatbHarmony } from "./music-harmony";
import { snapMelodyToScale, detectKeyScale } from "./key-detect";

const MELODY = [
  { midi: 62, startBeat: 0, durationBeats: 1, velocity: 0.7 },
  { midi: 65, startBeat: 1, durationBeats: 1, velocity: 0.66 },
  { midi: 69, startBeat: 2, durationBeats: 1.5, velocity: 0.74 },
  { midi: 62, startBeat: 4, durationBeats: 2, velocity: 0.72 },
];

describe("mobile hum fallback and pitch anchoring", () => {
  it("keeps a short passing tone that resolves into the key", () => {
    const anchored = anchorHumMelody([
      { midi: 62, startBeat: 0, durationBeats: 1, velocity: 0.7 },
      { midi: 61, startBeat: 1, durationBeats: 0.5, velocity: 0.5 },
      { midi: 62, startBeat: 1.5, durationBeats: 1, velocity: 0.7 },
    ], "D", "minor");
    expect(anchored[1]!.midi).toBe(61);
    const detected = detectKeyScale(MELODY);
    const snapped = snapMelodyToScale([
      { midi: 62, startBeat: 0, durationBeats: 1 },
      { midi: 61, startBeat: 1, durationBeats: 0.5 },
      { midi: 62, startBeat: 1.5, durationBeats: 1 },
    ], { ...detected, tonicPc: 2, scale: "minor" });
    expect(snapped[1]!.midi).toBe(61);
  });

  it("builds a full five-section fallback with SATB and an unmuted harmony track", () => {
    const arrangement = localHumArrangement({
      melody: MELODY,
      key: "D",
      scale: "minor",
      bpm: 88,
      genre: "classical",
      lang: "en",
    });
    expect(arrangement.sections.map((section) => section.id)).toEqual(["intro", "verse", "chorus", "bridge", "outro"]);
    expect(arrangement.mixer.harmony.mute).toBe(false);
    expect(arrangement.mixer.harmony.volume).toBeGreaterThanOrEqual(0.7);
    expect(arrangement.sections.every((section) => section.harmonies.soprano.length > 0 && section.harmonies.bass.length > 0)).toBe(true);
    expect(arrangement.sections[1]!.melody.length).toBeGreaterThanOrEqual(MELODY.length);
    const satb = writeSatbHarmony(arrangement.sections[1]!.melody, arrangement.sections[1]!.chords, 8, "aah");
    expect(satb.soprano.length).toBe(arrangement.sections[1]!.melody.length);
  });
});
