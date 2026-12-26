import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AMBIENT_ENGINE_HTML } from "./ambient-engine";
import { coldStartAmbienceCommands } from "./cold-start-audio";
import { startupAudioState } from "./music-prefs";

const root = join(__dirname);

function read(name: string) {
  return readFileSync(join(root, name), "utf8");
}

describe("startup path never plays room ambience", () => {
  it("does not start rain, fireplace, cafe, or wind on launch", () => {
    expect(coldStartAmbienceCommands({ hydrated: true, prefs: { roomAmbienceEnabled: true, room: "loft" } })).toEqual([]);
    expect(startupAudioState({ roomAmbienceEnabled: true, audioEnabled: true }).shouldPlayAmbience).toBe(false);

    const app = readFileSync(join(root, "..", "App.tsx"), "utf8");
    const audio = read("ambient-audio.ts");
    const controller = read("music-controller.ts");
    const sounds = read("sounds.ts");

    expect(app).toContain("bootMusicRuntime");
    expect(app).not.toMatch(/playAmbient|synthesizeAmbient|startRain|fireplace\.wav|rain\.wav/);
    // The retired ambient WebView host is no longer mounted, so no idle Web Audio context runs.
    expect(app).not.toContain("AmbientHost");
    expect(audio).not.toContain("createAudioPlayer");
    expect(audio).not.toContain("synthesizeAmbient");
    expect(controller).toContain("stopAmbient()");
    expect(controller).not.toMatch(/playAmbient\(/);
    expect(sounds).not.toMatch(/rain|fireplace|crackle|ambience/);
    const studio = read("cozy-studio.tsx");
    expect(studio).not.toMatch(/Hold to hum|Hands-free Hum|Hold a little longer|studio\.humHint/);
    expect(studio).not.toMatch(/playAmbient|synthesizeAmbient|startRain/);

    expect(AMBIENT_ENGINE_HTML).not.toContain("startRain");
    expect(AMBIENT_ENGINE_HTML).not.toContain("startFireplace");
    expect(AMBIENT_ENGINE_HTML).not.toContain("hearthCrackle");
    expect(AMBIENT_ENGINE_HTML).not.toContain("loopNoise");
    expect(AMBIENT_ENGINE_HTML).toContain("function playAmbient(_kind)");
    expect(AMBIENT_ENGINE_HTML).not.toMatch(/air\.loop = true/);
  });
});
