import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rtlEn, rtlAr } from "./i18n-rtl";

const src = __dirname;
const read = (file: string) => readFileSync(join(src, file), "utf8");

/** Phrases that point at features removed from the 3D studio and the app. */
const REMOVED_EN = [
  /rainy/i,
  /\brain\b/i,
  /\bsnow/i,
  /weather/i,
  /scene/i,
  /change the studio/i,
  /room photo/i,
  /hum[- ]to[- ]sing/i,
  /voice[- ]to[- ]song/i,
  /wake[- ]word/i,
  /hold to talk/i,
  /tap to talk/i,
];
const REMOVED_AR = [/ممطر/, /ماطر/, /مطر/, /ثلج/, /الطقس/, /مشهد/, /تغيير الاستوديو/, /مطولاً للتحدث/];

describe("studio composer hint mentions only real features", () => {
  const hints: Record<string, string> = {
    "en sophia": rtlEn["character.emptySophia"],
    "en oscar": rtlEn["character.emptyOscar"],
    "ar sophia": rtlAr["character.emptySophia"],
    "ar oscar": rtlAr["character.emptyOscar"],
  };

  for (const [name, text] of Object.entries(hints)) {
    it(`${name} hint has no removed-feature phrase`, () => {
      expect(text.length).toBeGreaterThan(10);
      for (const pattern of name.startsWith("en") ? REMOVED_EN : REMOVED_AR) {
        expect(text, `${name}: ${pattern}`).not.toMatch(pattern);
      }
    });
  }

  it("keeps the gendered wording the character tests rely on", () => {
    expect(rtlEn["character.emptySophia"]).toContain("ask her");
    expect(rtlEn["character.emptyOscar"]).toContain("ask him");
  });
});

describe("capability showcase does not promise studio scenes", () => {
  it("describes themes only, in English and Arabic", () => {
    const copy = read("i18n-capabilities.ts");
    const look = copy.split("\n").filter((line) => line.includes('"capabilities.look.'));
    expect(look.length).toBe(6);
    for (const line of look) {
      for (const pattern of [...REMOVED_EN, ...REMOVED_AR]) expect(line, pattern.source).not.toMatch(pattern);
    }
  });
});

describe("dead copy for removed features is gone", () => {
  it("drops unused strings for hold-to-talk, humming and the old scene panel", () => {
    const all = ["i18n-en.ts", "i18n-ar.ts", "i18n-presence.ts", "i18n-rtl.ts"].map(read).join("\n");
    for (const key of ["voice.hold", "ambient.mixMusic", "ambient.musicTitle", "ambient.promptPlaceholder", "avatarRoom.sayHelloAskHer", "avatarRoom.changeTheStudioScene"]) {
      expect(all, key).not.toContain(`"${key}"`);
    }
    expect(all).not.toContain('"scenePanel.');
  });

  it("keeps the Music Studio room names", () => {
    const presence = read("i18n-presence.ts");
    for (const room of ["fireplace", "loft", "lounge", "observatory"]) {
      expect(presence).toContain(`"ambient.room.${room}"`);
    }
  });
});

describe("the model is not offered a studio scene tool", () => {
  it("has no set_studio_scene in tools, prompt rules or capability map", () => {
    const backend = join(src, "..", "..", "backend", "src");
    for (const file of ["sophia-tools.ts", "sophia-prompt.ts", "sophia-agent-loop.ts"]) {
      expect(readFileSync(join(backend, file), "utf8"), file).not.toContain("set_studio_scene");
    }
    expect(read("character-capabilities.ts")).not.toContain("set_studio_scene");
  });
});
