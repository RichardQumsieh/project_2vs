import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

function read(name: string) {
  return readFileSync(join(root, name), "utf8");
}

describe("no synth fallback playback remains", () => {
  it("keeps studio, controller, and generation paths off the procedural synth", () => {
    const studio = read("cozy-studio.tsx");
    const controller = read("music-controller.ts");
    const quick = read("music-quick-bar.tsx");
    const audio = read("ambient-audio.ts");
    const neural = readFileSync(join(root, "..", "..", "backend", "src", "music-neural.ts"), "utf8");

    expect(studio).not.toMatch(/playStudioSynth|playArrangement\(/);
    expect(studio).not.toMatch(/Studio Synth/);
    expect(studio).toContain("routeCenterTap");
    expect(studio).toContain("togglePlay");
    expect(controller).not.toMatch(/playArrangement\(/);
    expect(controller).not.toMatch(/localCoproduce/);
    expect(quick).not.toMatch(/playArrangementNow/);
    expect(quick).toContain("playTrackNow");
    expect(audio).toContain("Procedural synth playback is retired");
    expect(audio).not.toMatch(/emit\(\{ type: \"playArrangement\"/);
    expect(neural).not.toMatch(/Studio Synth|studio synthesizer|studioFallback/);
    expect(neural).toContain("neuralFailure");
  });
});
