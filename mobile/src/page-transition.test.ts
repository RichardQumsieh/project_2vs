import { describe, expect, it } from "vitest";
import { EASE_OUT_CURVE, PUSH_MS, pageTransition, type TransitionSpec } from "./page-transition";

function slides(spec: TransitionSpec | null) {
  return spec && spec.kind === "slide" ? spec : null;
}

describe("page transitions", () => {
  it("pushes settings in from the right in about 300 ms with an ease-out curve", () => {
    const { entering, exiting } = pageTransition("forward", false);
    const enter = slides(entering)!;
    expect(enter.from).toBe("right");
    expect(enter.distance).toBe("full");
    expect(enter.duration).toBeGreaterThanOrEqual(280);
    expect(enter.duration).toBeLessThanOrEqual(320);
    expect(enter.easing).toEqual(EASE_OUT_CURVE);
    // The screen underneath drifts left a little (parallax) and dims.
    const exit = slides(exiting)!;
    expect(exit.from).toBe("left");
    expect(exit.distance).toBeLessThan(0.5);
    expect(exit.duration).toBe(PUSH_MS);
  });

  it("pops back the same way in reverse", () => {
    const forward = pageTransition("forward", false);
    const back = pageTransition("back", false);
    expect(back.exiting).toEqual(forward.entering);
    expect(back.entering).toEqual(forward.exiting);
  });

  it("uses an ease-out curve that never goes past the end (no overshoot)", () => {
    const [x1, y1, x2, y2] = EASE_OUT_CURVE;
    for (const v of [x1, y1, x2, y2]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  it("cross-fades tab switches and respects reduced motion", () => {
    expect(pageTransition("tab", false).entering.kind).toBe("fade");
    for (const direction of ["forward", "back", "tab"] as const) {
      const t = pageTransition(direction, true);
      expect(t.entering.kind).toBe("fade");
      expect(t.exiting?.kind).toBe("fade");
    }
  });
});
