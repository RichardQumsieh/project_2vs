import { describe, expect, it } from "vitest";
import {
  createVadTracker,
  stepVad,
} from "./voice-conversation";

describe("voice-conversation helpers", () => {
  it("commits speech after trailing silence and restarts silently when idle", () => {
    const t0 = 1_000;
    const tracker = createVadTracker(t0);
    expect(stepVad(tracker, 0.05, t0 + 500)).toBe("continue");
    expect(stepVad(tracker, 0.35, t0 + 1_000)).toBe("continue");
    expect(stepVad(tracker, 0.05, t0 + 1_800)).toBe("continue");
    expect(stepVad(tracker, 0.05, t0 + 2_400)).toBe("commit");

    const silent = createVadTracker(t0);
    expect(stepVad(silent, 0.04, t0 + 5_000)).toBe("continue");
    expect(stepVad(silent, 0.04, t0 + 10_500)).toBe("restart_silent");
  });
});
