import { describe, expect, it } from "vitest";
import { liquidEdgePath } from "./liquid-path";

const xs = (d: string) => [...d.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[1]));

describe("liquid fill", () => {
  it("starts empty on the left and fills past the right edge", () => {
    expect(Math.max(...xs(liquidEdgePath(300, 100, 0, 0)))).toBeLessThan(20);
    expect(Math.min(...xs(liquidEdgePath(300, 100, 1, 0)).filter((x) => x > 0))).toBeGreaterThan(290);
  });
  it("is a closed finite path", () => {
    const d = liquidEdgePath(300, 100, 0.5, 1.3);
    expect(d.endsWith("Z")).toBe(true);
    expect(d).not.toMatch(/NaN|Infinity/);
  });
});
