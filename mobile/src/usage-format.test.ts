import { describe, expect, it } from "vitest";
import { chartBars, compactNumber, featureAmount, featureBars, formatDataSize, shortDay, type FeatureUsage } from "./usage-format";

const f = (over: Partial<FeatureUsage>): FeatureUsage => ({ feature: "ai:studio", label: "Studio apps", kind: "ai", calls: 1, tokens: 0, bytes: 0, ...over });

describe("usage formatting", () => {
  it("compacts numbers and sizes", () => {
    expect(compactNumber(950)).toBe("950");
    expect(compactNumber(12_400)).toBe("12.4K");
    expect(compactNumber(3_000_000)).toBe("3M");
    expect(compactNumber(250_000)).toBe("250K");
    expect(compactNumber(-5)).toBe("0");
    expect(formatDataSize(500)).toBe("500 B");
    expect(formatDataSize(1536)).toBe("1.5 KB");
    expect(formatDataSize(5 * 1024 * 1024)).toBe("5 MB");
  });

  it("describes features by their natural unit", () => {
    expect(featureAmount(f({ tokens: 1200, calls: 3 })).text).toBe("1.2K tokens · 3 calls");
    expect(featureAmount(f({ kind: "upload", bytes: 2048, calls: 1 })).text).toBe("2 KB · 1 file");
    expect(featureAmount(f({ kind: "message", calls: 4 })).text).toBe("4 sent");
    expect(featureAmount(f({ kind: "search", calls: 1 })).text).toBe("1 search");
  });

  it("normalises bars per unit", () => {
    const bars = featureBars([f({ tokens: 1000 }), f({ tokens: 250 }), f({ kind: "message", calls: 10 }), f({ kind: "upload", bytes: 5 })]);
    expect(bars.map((b) => b.fraction)).toEqual([1, 0.25, 1, 1]);
    expect(featureBars([f({ tokens: 1 }), f({ tokens: 1000 })])[0]!.fraction).toBe(0.03);
  });

  it("builds the 30-day chart", () => {
    const chart = chartBars([{ day: "2026-12-10", tokens: 0, calls: 2 }, { day: "2026-12-11", tokens: 0, calls: 4 }]);
    expect(chart.unit).toBe("actions");
    expect(chart.bars.map((b) => b.height)).toEqual([0.5, 1]);
    expect(chartBars([{ day: "x", tokens: 10, calls: 1 }]).unit).toBe("tokens");
    expect(chartBars([{ day: "x", tokens: 0, calls: 0 }]).bars[0]!.height).toBe(0);
    expect(shortDay("2026-12-11")).toBe("Dec 11");
  });
});
