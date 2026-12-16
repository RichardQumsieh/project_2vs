import { describe, expect, it } from "vitest";
import { atLocal, describeWhen, quickPicks, scheduleProblem, stepClock, stepDay } from "./schedule-model";

const now = new Date(2026, 11, 16, 8, 17, 0);

describe("scheduled message times", () => {
  it("offers an hour from now, tonight and tomorrow morning", () => {
    const picks = quickPicks(now);
    expect(picks.map((p) => p.key)).toEqual(["sched.in1h", "sched.tonight", "sched.tomorrow"]);
    expect(picks[0]!.at.getHours()).toBe(9);
    expect(picks[0]!.at.getMinutes()).toBe(20);
    expect(picks[2]!.at).toEqual(new Date(2026, 11, 17, 9, 0, 0));
    expect(quickPicks(new Date(2026, 11, 16, 19, 50)).map((p) => p.key)).toEqual(["sched.in1h", "sched.tomorrow"]);
  });
  it("needs at least a minute and at most a year", () => {
    expect(scheduleProblem(new Date(now.getTime() + 20_000), now)).toBe("sched.tooSoon");
    expect(scheduleProblem(new Date(now.getTime() + 3_600_000), now)).toBeNull();
    expect(scheduleProblem(new Date(2028, 0, 1), now)).toBe("sched.tooFar");
  });
  it("steps days across months and the clock in 5 minutes", () => {
    expect(stepDay(atLocal({ year: 2026, month: 12, day: 31 }, { hour: 9, minute: 0 }), 1)).toEqual(new Date(2027, 0, 1, 9, 0));
    expect(stepClock(atLocal({ year: 2026, month: 12, day: 16 }, { hour: 9, minute: 2 }), "minute", 1).getMinutes()).toBe(5);
    expect(stepClock(atLocal({ year: 2026, month: 12, day: 16 }, { hour: 23, minute: 0 }), "hour", 1).getHours()).toBe(0);
  });
  it("describes when it will be sent", () => {
    expect(describeWhen(new Date(2026, 11, 16, 18, 30), now)).toBe("Today, 18:30");
    expect(describeWhen(new Date(2026, 11, 17, 9, 0), now)).toBe("Tomorrow, 09:00");
    expect(describeWhen(new Date(2026, 11, 24, 9, 0), now)).toMatch(/24.*09:00$/);
  });
});
