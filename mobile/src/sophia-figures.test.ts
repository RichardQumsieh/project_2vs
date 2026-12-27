import { describe, expect, it } from "vitest";
import { figureAspect, figureFileName, figuresOf, mapSophiaFigures } from "./sophia-figures";

describe("mapSophiaFigures", () => {
  it("maps a well-formed figures array", () => {
    expect(mapSophiaFigures([{ id: "fig_1", url: "/sophia/figures/fig_1", alt: "Plot of y = x^2", width: 1440, height: 900 }])).toEqual([
      { id: "fig_1", url: "/sophia/figures/fig_1", alt: "Plot of y = x^2", width: 1440, height: 900 },
    ]);
  });

  it("fills a missing url from the id and defaults missing sizes", () => {
    expect(mapSophiaFigures([{ id: "abc" }])).toEqual([{ id: "abc", url: "/sophia/figures/abc", alt: "", width: 1200, height: 800 }]);
  });

  it("turns an absolute API url into its path", () => {
    expect(mapSophiaFigures([{ id: "a1", url: "https://api.sophia-build.com/sophia/figures/a1" }])[0]?.url).toBe("/sophia/figures/a1");
  });

  it("drops entries with bad ids, foreign paths, or traversal", () => {
    expect(mapSophiaFigures([
      null,
      "x",
      { id: "" },
      { id: "../secret" },
      { id: "ok1", url: "/sophia/media/ok1/file" },
      { id: "ok2", url: "https://evil.example/steal" },
      { id: "ok3", url: "/sophia/figures/../../admin" },
      { id: "good", url: "/sophia/figures/good" },
    ]).map((f) => f.id)).toEqual(["good"]);
  });

  it("removes duplicates and caps the count", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: "f" + i }));
    expect(mapSophiaFigures([{ id: "f0" }, ...many])).toHaveLength(12);
  });

  it("returns an empty list for non-arrays", () => {
    expect(mapSophiaFigures(undefined)).toEqual([]);
    expect(mapSophiaFigures({})).toEqual([]);
  });

  it("reads figures from history lines and live turn responses", () => {
    const historyLine = { seq: 4, role: "sophia", text: "Here is the plot.", figures: [{ id: "h1", url: "/sophia/figures/h1", alt: "Histogram", width: 800, height: 600 }] };
    expect(figuresOf(historyLine).map((f) => f.id)).toEqual(["h1"]);
    const live = { reply: "Done", figures: [{ id: "l1" }] };
    expect(figuresOf(live)[0]).toMatchObject({ id: "l1", url: "/sophia/figures/l1" });
    expect(figuresOf({ reply: "no figures" })).toEqual([]);
    expect(figuresOf(null)).toEqual([]);
  });

  it("clamps aspect ratios and picks file extensions", () => {
    expect(figureAspect({ width: 1200, height: 800 })).toBe(1.5);
    expect(figureAspect({ width: 5000, height: 100 })).toBe(2.4);
    expect(figureAspect({ width: 100, height: 5000 })).toBe(0.6);
    expect(figureFileName({ id: "a b" }, "image/png")).toBe("sophia-figure-a_b.png");
    expect(figureFileName({ id: "a" }, "image/svg+xml")).toBe("sophia-figure-a.svg");
  });
});
