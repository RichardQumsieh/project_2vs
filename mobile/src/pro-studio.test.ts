import { describe, expect, it } from "vitest";
import { localCoproduce, localArrangement } from "./music-model";
import { twinkleLeadNotes, matchPublicDomainMelody } from "./public-domain-melodies";
import { coldStartAmbienceCommands, unhydratedAudioState } from "./cold-start-audio";
import { nextRoom, roomSwipeDirection } from "./room-swipe";
import { copyrightBadge, copyrightNotice } from "./reference-music";
import { parseMusicPreferences } from "./music-prefs";
import { renderArrangementWav } from "./studio-export";
import { AMBIENT_ENGINE_HTML } from "./ambient-engine";

describe("faithful public-domain composition", () => {
  it("writes Twinkle Twinkle Little Star MIDI notes instead of Warm Midnight", () => {
    const piece = localCoproduce("en", "make twinkle twinkle little star");
    expect(piece.arrangement.title).toMatch(/Twinkle/i);
    expect(piece.arrangement.title).not.toMatch(/Warm Midnight|Little star Glow/i);
    const notes = piece.arrangement.sections[1]?.melody.map((row) => row.note) ?? [];
    expect(notes.slice(0, 14)).toEqual(twinkleLeadNotes().slice(0, 14));
    expect(matchPublicDomainMelody("Für Elise lullaby")?.id).toBe("fur-elise");
    const customA = localArrangement("en", "glass harmonica over a quiet harbor");
    const customB = localArrangement("en", "dusty radio in a cedar workshop");
    expect(customA.sections[1]?.melody.map((row) => row.note).join(" ")).not.toBe(customB.sections[1]?.melody.map((row) => row.note).join(" "));
    expect(customA.title).not.toBe("Warm Midnight");
  });
});

describe("cold-start room audio", () => {
  it("emits zero ambience start commands when unhydrated or saved off", () => {
    expect(unhydratedAudioState()).toEqual({ hydrated: false, audioEnabled: false, roomAmbienceEnabled: false, roomVolume: 0 });
    expect(coldStartAmbienceCommands({ hydrated: false, prefs: { roomAmbienceEnabled: true } })).toEqual([]);
    expect(coldStartAmbienceCommands({ hydrated: true, prefs: { roomAmbienceEnabled: false } })).toEqual([]);
    expect(coldStartAmbienceCommands({ hydrated: true, prefs: parseMusicPreferences({ roomAmbienceEnabled: false }) })).toEqual([]);
    expect(coldStartAmbienceCommands({ hydrated: true, prefs: { roomAmbienceEnabled: true, room: "loft" } })).toEqual([]);
  });
});

describe("room swipe, reference badge, export", () => {
  it("cycles rooms, formats copyright, and renders wav export", () => {
    expect(nextRoom("loft", 1)).toBe("lounge");
    expect(nextRoom("fireplace", -1)).toBe("observatory");
    expect(roomSwipeDirection(-80, 10)).toBe(1);
    expect(roomSwipeDirection(10, -80)).toBe(0);
    expect(copyrightNotice("2023", "Ludwig Göransson")).toContain("© / ℗ 2023 Ludwig Göransson");
    expect(copyrightBadge({ artist: "Ludwig Göransson", album: "Oppenheimer", year: "2023", copyright: copyrightNotice("2023", "Ludwig Göransson") }).label).toBe("Copyright · Reference Only");
    const wav = renderArrangementWav(localArrangement("en", "ode to joy"), 1, 8000);
    expect(wav.byteLength).toBeGreaterThan(44);
    expect(AMBIENT_ENGINE_HTML).toContain("createWaveShaper");
    expect(AMBIENT_ENGINE_HTML).toContain('"ensemble"');
  });
});
