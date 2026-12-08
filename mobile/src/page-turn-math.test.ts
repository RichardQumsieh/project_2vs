import { describe, expect, it } from "vitest";
import { COMMIT_VELOCITY, dragTurn, pageAngle, PAGE_MAX_ANGLE, pageShade, settleTarget, spineFor, underScale, underShadow } from "./page-turn-math";

describe("page turn", () => {
  it("hinges an opening drag on the edge the finger is heading to", () => {
    expect(spineFor(40, true)).toBe(1);
    expect(spineFor(-40, true)).toBe(-1);
  });

  it("hinges a closing drag on the opposite edge so the page swings back in", () => {
    expect(spineFor(40, false)).toBe(-1);
    expect(spineFor(-40, false)).toBe(1);
  });

  it("opens in proportion to the drag and clamps", () => {
    expect(dragTurn(0, 200, 400, 1)).toBeCloseTo(0.5);
    expect(dragTurn(0, -200, 400, -1)).toBeCloseTo(0.5);
    expect(dragTurn(0, 900, 400, 1)).toBe(1);
    expect(dragTurn(0, -50, 400, 1)).toBe(0);
  });

  it("closes from chats as the finger moves away from the spine", () => {
    // Closing with a right-hand spine: the finger travels left.
    expect(dragTurn(1, -200, 400, 1)).toBeCloseTo(0.5);
    expect(dragTurn(1, 200, 400, -1)).toBeCloseTo(0.5);
  });

  it("commits on distance or a fast flick and springs back otherwise", () => {
    expect(settleTarget(0, 0.5, 0, 1)).toBe(1);
    expect(settleTarget(0, 0.1, 0, 1)).toBe(0);
    expect(settleTarget(0, 0.05, COMMIT_VELOCITY + 1, 1)).toBe(1);
    expect(settleTarget(0, 0.6, -(COMMIT_VELOCITY + 1), 1)).toBe(0);
    expect(settleTarget(1, 0.5, 0, 1)).toBe(0);
    expect(settleTarget(1, 0.9, 0, 1)).toBe(1);
    expect(settleTarget(1, 0.95, -(COMMIT_VELOCITY + 1), 1)).toBe(0);
  });

  it("rotates around the spine and shades the lifting page", () => {
    expect(pageAngle(0, 1)).toBe(0);
    expect(pageAngle(1, 1)).toBe(PAGE_MAX_ANGLE);
    expect(pageAngle(1, -1)).toBe(-PAGE_MAX_ANGLE);
    expect(pageShade(0)).toBe(0);
    expect(pageShade(1)).toBeGreaterThan(pageShade(0.5));
    expect(underScale(0)).toBeLessThan(underScale(1));
    expect(underShadow(1)).toBe(0);
  });
});
