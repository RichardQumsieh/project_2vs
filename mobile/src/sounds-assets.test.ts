import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

function wavSeconds(name: string) {
  const data = readFileSync(new URL(`../assets/sounds/${name}`, import.meta.url));
  expect(data.toString("ascii", 0, 4)).toBe("RIFF");
  return data.readUInt32LE(40) / data.readUInt32LE(28);
}

describe("synthesised sounds", () => {
  it("keeps UI sounds under 150 ms", () => {
    for (const name of ["ui-tap.wav", "ui-send.wav", "ui-open.wav", "ui-page.wav"]) expect(wavSeconds(name)).toBeLessThanOrEqual(0.15);
  });
  it("has loopable call tones and a short end tone", () => {
    expect(wavSeconds("call-ringback.wav")).toBeCloseTo(3, 1);
    expect(wavSeconds("call-ringtone.wav")).toBeCloseTo(3, 1);
    expect(wavSeconds("call-end.wav")).toBeLessThan(1);
  });
});
