import { describe, expect, it } from "vitest";
import { COLLAPSED_LINES, collapsedHeight, collapsePlan, mightCollapse } from "./collapsible-text-model";

describe("See more / See less", () => {
  it("only measures messages that could be long", () => {
    expect(mightCollapse("hello")).toBe(false);
    expect(mightCollapse("x".repeat(300))).toBe(true);
    expect(mightCollapse(Array(11).fill("line").join("\n"))).toBe(true);
  });

  it("folds past 12 lines or 600 characters", () => {
    expect(collapsePlan(12, 200).collapsible).toBe(false);
    expect(collapsePlan(13, 200)).toEqual({ collapsible: true, visibleLines: COLLAPSED_LINES });
    expect(collapsePlan(12, 700).collapsible).toBe(true);
    expect(collapsePlan(8, 700).collapsible).toBe(false);
  });

  it("measures the folded height to a line edge", () => {
    const lines = Array.from({ length: 14 }, (_, i) => ({ y: i * 22, height: 22 }));
    expect(collapsedHeight(lines, 10)).toBe(220);
    expect(collapsedHeight([], 10)).toBe(0);
  });
});
