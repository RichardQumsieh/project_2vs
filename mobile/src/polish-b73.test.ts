import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  clampMusicStickerPosition,
  DEFAULT_MUSIC_STICKER_POS,
  musicStickerLayout,
} from "./glows-model";
import { glowsAr, glowsEn } from "./i18n-glows";
import { nextBlendQueueIndex } from "./taste-blend-queue";

describe("Build 73 polish: Blend Listen Together & draggable Glow music sticker", () => {
  it("advances Blend queue only for the host and stops at the last song", () => {
    expect(nextBlendQueueIndex(0, 3, true)).toBe(1);
    expect(nextBlendQueueIndex(1, 3, true)).toBe(2);
    expect(nextBlendQueueIndex(2, 3, true)).toBeNull();
    expect(nextBlendQueueIndex(0, 3, false)).toBeNull();
    expect(nextBlendQueueIndex(0, 0, true)).toBeNull();
  });

  it("clamps and positions the Glow photo music sticker within safe canvas bounds", () => {
    expect(clampMusicStickerPosition(0.35, 0.62)).toEqual({ x: 0.35, y: 0.62 });
    expect(clampMusicStickerPosition(-0.2, 2.5)).toEqual({ x: 0.12, y: 0.84 });
    expect(clampMusicStickerPosition(Number.NaN, Number.NaN)).toEqual(DEFAULT_MUSIC_STICKER_POS);

    const canvas = { width: 400, height: 800 };
    const topPos = musicStickerLayout({ x: 0.5, y: 0.2 }, canvas, 320, 68);
    const botPos = musicStickerLayout({ x: 0.5, y: 0.8 }, canvas, 320, 68);
    expect(topPos.left).toBe(40);
    expect(topPos.top).toBeLessThan(botPos.top);
    expect(topPos.top).toBeGreaterThanOrEqual(76);
    expect(botPos.top).toBeLessThanOrEqual(800 - 68 - 108);
  });

  it("includes EN and AR drag-to-move strings for the Glow music sticker", () => {
    expect(glowsEn["glowMusic.dragToMove"]).toBeTruthy();
    expect(glowsAr["glowMusic.dragToMove"]).toBeTruthy();
  });

  it("wires server clock sync, session card posting, and host auto-advance in Blend Listen Together", () => {
    const src = readFileSync(resolve(__dirname, "taste-blend-player.tsx"), "utf8");
    expect(src).toContain("together:ping");
    expect(src).toContain("together:pong");
    expect(src).toContain("computeClockSample");
    expect(src).toContain("estimateServerClockOffsetMs");
    expect(src).toContain("encodeTogetherPayload");
    expect(src).toContain("sendPlaintextToConversation");
    expect(src).toContain("onHostTrackEnded");
    expect(src).not.toContain("clockOffsetMs={0}");
  });
});
