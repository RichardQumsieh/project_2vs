import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { estimatedPositionMs, isSmoothAdvance, onPlayerClock, playerClockSample, publishClock, publishClockSeek } from "./player-clock";

const root = join(__dirname, "..");
const read = (name: string) => readFileSync(join(root, name), "utf8");

describe("playback clock", () => {
  it("extrapolates position while playing and holds it while paused", () => {
    publishClock(10000, 200000, true, 1000);
    expect(estimatedPositionMs(playerClockSample(), 1400)).toBe(10400);
    publishClock(10000, 200000, false, 1000);
    expect(estimatedPositionMs(playerClockSample(), 5000)).toBe(10000);
    publishClock(199900, 200000, true, 1000);
    expect(estimatedPositionMs(playerClockSample(), 3000)).toBe(200000);
  });

  it("treats routine ticks as smooth and seeks or restarts as jumps", () => {
    expect(isSmoothAdvance(10000, 10400)).toBe(true);
    expect(isSmoothAdvance(10000, 200000)).toBe(false);
    expect(isSmoothAdvance(200000, 0)).toBe(false);
  });

  it("bumps seekSeq on user seeks so the scrubber snaps to the target", () => {
    const before = playerClockSample().seekSeq;
    let seen = 0;
    const off = onPlayerClock((s) => { seen = s.seekSeq; });
    publishClockSeek(200000 - 1, 240000, true);
    off();
    expect(playerClockSample().seekSeq).toBe(before + 1);
    expect(seen).toBe(before + 1);
    expect(playerClockSample().positionMs).toBe(199999);
  });
});

describe("Build 71 smoothness and hide mini video", () => {
  it("routes clock ticks to the clock instead of re-rendering the studio", () => {
    const runtime = read("player/player-runtime.ts");
    const studio = read("cozy-studio.tsx");
    const transport = read("studio-transport.tsx");
    expect(runtime).toContain("publishClock(");
    expect(runtime).toContain("if (structural) emit();");
    expect(runtime).toContain("HISTORY_WRITE_MS");
    expect(studio).toContain("sameStudioPlayerView");
    expect(studio).not.toContain("onSeekPreview");
    expect(transport).toContain("onPlayerClock");
    expect(transport).toContain("Easing.linear");
    expect(transport).not.toContain("onSeekPreview(target)");
  });

  it("removes the Hide video button so YouTube embeds stay visible per YouTube policy", () => {
    const studio = read("cozy-studio.tsx");
    const panel = read("studio-now-playing-panel.tsx");
    expect(studio).not.toContain('t("studio.hideVideo")');
    expect(panel).not.toContain('t("studio.hideVideo")');
    expect(panel).not.toContain('t("studio.showVideo")');
  });
});
