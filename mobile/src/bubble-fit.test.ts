import { describe, expect, it } from "vitest";
import { bubbleContentWidth, cardFitStyle, estimatedRowWidth, fitCardWidth, sketchPreviewSize } from "./bubble-fit";

/** The old card width: sized from the screen with a fixed floor. */
function oldMediaWidth(screen: number, mine: boolean, selecting = false) {
  return Math.max(96, Math.min(232, screen * 0.78 - 24 - (mine ? 0 : 36) - (selecting ? 30 : 0)));
}
const oldStudioWidth = (screen: number, mine: boolean) => Math.max(oldMediaWidth(screen, mine) + 50, 280);

describe("bubble content width", () => {
  it("matches the bubble geometry: 78% of the row minus padding and border", () => {
    // 360 px phone: row = 336, bubble = 262.08, minus 24 padding and 2 border.
    expect(bubbleContentWidth({ rowWidth: 336, fromMe: true, hasPeerAvatar: false })).toBe(Math.floor(336 * 0.78 - 26));
  });

  it("the old sketch card was wider than the bubble on common phone widths", () => {
    for (const screen of [320, 360, 384, 393, 412]) {
      const avail = bubbleContentWidth({ rowWidth: estimatedRowWidth(screen), fromMe: true, hasPeerAvatar: false });
      expect(oldStudioWidth(screen, true)).toBeGreaterThan(avail);
    }
  });

  it("fitted cards stay inside the bubble for any phone, sender side and selection mode", () => {
    for (let screen = 240; screen <= 1200; screen += 1) {
      for (const fromMe of [true, false]) {
        for (const selecting of [false, true]) {
          const avail = bubbleContentWidth({ rowWidth: estimatedRowWidth(screen), fromMe, hasPeerAvatar: !fromMe, selecting, bubbleBorder: selecting ? 2 : 1 });
          for (const desired of [Math.max(oldMediaWidth(screen, fromMe, selecting) + 50, 280), Math.max(oldMediaWidth(screen, fromMe, selecting) + 50, 270), 250, 330]) {
            expect(fitCardWidth(desired, avail)).toBeLessThanOrEqual(avail);
          }
        }
      }
    }
  });

  it("accounts for the sender avatar and the select checkbox", () => {
    const mine = bubbleContentWidth({ rowWidth: 300, fromMe: true, hasPeerAvatar: false });
    const peer = bubbleContentWidth({ rowWidth: 300, fromMe: false, hasPeerAvatar: true });
    expect(peer).toBe(mine);
    // On a very narrow row an incoming bubble is squeezed by the avatar (78% of 150 = 117, but only 114 is left).
    const small = bubbleContentWidth({ rowWidth: 150, fromMe: false, hasPeerAvatar: true });
    expect(small).toBe(Math.floor(150 - 36 - 26));
    const selecting = bubbleContentWidth({ rowWidth: 150, fromMe: true, hasPeerAvatar: false, selecting: true, bubbleBorder: 2 });
    expect(selecting).toBe(Math.floor(150 * 0.78 - 28));
  });

  it("keeps the wanted width when there is room, and ignores an unknown limit", () => {
    expect(fitCardWidth(280, 400)).toBe(280);
    expect(fitCardWidth(280, undefined)).toBe(280);
    expect(fitCardWidth(280, 0)).toBe(280);
    expect(cardFitStyle(undefined)).toBeNull();
    expect(cardFitStyle(210)).toEqual({ maxWidth: 210, minWidth: 0 });
  });

  it("the square sketch preview fits inside the card and keeps its cap", () => {
    expect(sketchPreviewSize(282)).toBe(236);
    for (let w = 60; w <= 400; w += 1) {
      const size = sketchPreviewSize(w);
      expect(size).toBeLessThanOrEqual(w - 26);
      expect(size).toBeLessThanOrEqual(236);
    }
  });
});
