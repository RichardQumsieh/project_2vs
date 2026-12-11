import { describe, expect, it } from "vitest";
import { addMonths, compareYmd, daysInMonth, describeYmd, formatHm, formatYmd, monthGrid, parseHm, parseYmd, stepTime, weekdayLabels } from "./date-time-model";

describe("date picker model", () => {
  it("parses and formats dates strictly", () => {
    expect(parseYmd("2026-12-24")).toEqual({ year: 2026, month: 12, day: 24 });
    expect(parseYmd("2026-02-29")).toBeNull();
    expect(parseYmd("2028-02-29")).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseYmd("2026-13-01")).toBeNull();
    expect(parseYmd("24/12/2026")).toBeNull();
    expect(formatYmd({ year: 2027, month: 1, day: 5 })).toBe("2027-01-05");
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(compareYmd({ year: 2026, month: 12, day: 1 }, { year: 2026, month: 11, day: 30 })).toBeGreaterThan(0);
    expect(describeYmd({ year: 2026, month: 12, day: 24 })).toBe("Thu 24 Dec 2026");
  });
  it("builds a fixed 6-week grid that starts on the chosen weekday", () => {
    const sunday = monthGrid(2026, 12, 0); // 1 Dec 2026 is a Tuesday
    expect(sunday).toHaveLength(42);
    expect(sunday.slice(0, 3)).toEqual([null, null, 1]);
    const saturday = monthGrid(2026, 12, 6);
    expect(saturday.slice(0, 4)).toEqual([null, null, null, 1]);
    expect(saturday.filter((d) => d !== null)).toHaveLength(31);
    expect(weekdayLabels(6)[0]).toBe("Sa");
    expect(addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths(2027, 1, -1)).toEqual({ year: 2026, month: 12 });
  });
  it("steps times on a 5-minute grid and wraps around midnight", () => {
    expect(parseHm("9:05")).toEqual({ hour: 9, minute: 5 });
    expect(parseHm("24:00")).toBeNull();
    expect(formatHm(stepTime({ hour: 19, minute: 32 }, "minute", 1))).toBe("19:35");
    expect(formatHm(stepTime({ hour: 19, minute: 32 }, "minute", -1))).toBe("19:30");
    expect(formatHm(stepTime({ hour: 23, minute: 55 }, "minute", 1))).toBe("00:00");
    expect(formatHm(stepTime({ hour: 0, minute: 0 }, "minute", -1))).toBe("23:55");
    expect(formatHm(stepTime({ hour: 23, minute: 10 }, "hour", 1))).toBe("00:10");
    expect(formatHm(stepTime({ hour: 0, minute: 10 }, "hour", -1))).toBe("23:10");
  });
});
