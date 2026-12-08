import { describe, expect, it } from "vitest";
import { CONTROL_MIN, formatCallDuration, layoutControls } from "./call-controls-layout";

const fits = (n: number, size: number, gap: number, width: number) => n * size + (n - 1) * gap <= width - 48;

describe("call controls", () => {
  it("keeps every control on a normal phone", () => {
    const layout = layoutControls(["mic", "camera", "flip", "speaker"], 393);
    expect(layout.overflow).toEqual([]);
    expect(fits(5, layout.size, layout.gap, 393)).toBe(true);
  });

  it("never overflows the screen on narrow devices", () => {
    for (const width of [280, 320, 340, 360]) {
      const layout = layoutControls(["mic", "camera", "flip", "speaker", "pip"], width);
      const count = layout.visible.length + 1 + (layout.overflow.length ? 1 : 0);
      expect(fits(count, layout.size, layout.gap, width)).toBe(true);
      expect(layout.size).toBeGreaterThanOrEqual(CONTROL_MIN);
      expect(layout.visible.length + layout.overflow.length).toBe(5);
    }
  });

  it("formats durations", () => {
    expect(formatCallDuration(65_000)).toBe("1:05");
    expect(formatCallDuration(3_725_000)).toBe("1:02:05");
  });
});
