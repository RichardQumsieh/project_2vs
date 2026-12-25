import { describe, expect, it } from "vitest";
import { canStartAppPageTurn, isInAppTurnEdgeZone, PAGE_EDGE_ZONE_PX } from "./page-turn-math";

describe("PageDeck edge-zone gesture guard", () => {
  it("allows LTR swipes only inside the 24px left edge strip", () => {
    expect(PAGE_EDGE_ZONE_PX).toBe(24);
    expect(isInAppTurnEdgeZone(0, 390, false)).toBe(true);
    expect(isInAppTurnEdgeZone(24, 390, false)).toBe(true);
    expect(isInAppTurnEdgeZone(25, 390, false)).toBe(false);
    expect(isInAppTurnEdgeZone(195, 390, false)).toBe(false);
    expect(isInAppTurnEdgeZone(380, 390, false)).toBe(false);
  });

  it("allows RTL swipes only inside the 24px right edge strip", () => {
    expect(isInAppTurnEdgeZone(390, 390, true)).toBe(true);
    expect(isInAppTurnEdgeZone(366, 390, true)).toBe(true);
    expect(isInAppTurnEdgeZone(365, 390, true)).toBe(false);
    expect(isInAppTurnEdgeZone(10, 390, true)).toBe(false);
  });

  it("blocks swipes from tool screens like Sketch to 3D when canTurnFromApp is false", () => {
    expect(canStartAppPageTurn({ canTurnFromApp: false, absoluteX: 8, width: 390, rtl: false })).toBe(false);
    expect(canStartAppPageTurn({ canTurnFromApp: true, absoluteX: 120, width: 390, rtl: false })).toBe(false);
    expect(canStartAppPageTurn({ canTurnFromApp: true, absoluteX: 12, width: 390, rtl: false })).toBe(true);
  });
});
