import { describe, expect, it } from "vitest";
import { birthdayCells, clampDay, daysInMonth, parseYear, stepMonth, weekdayOf, whenLabel } from "./birthday-model";

describe("birthday helpers", () => {
  it("knows month lengths and clamps days", () => {
    expect(daysInMonth(2)).toBe(29);
    expect(daysInMonth(2, 2023)).toBe(28);
    expect(daysInMonth(2, 2024)).toBe(29);
    expect(clampDay(31, 4)).toBe(30);
  });
  it("parses optional years, including Arabic digits", () => {
    const now = new Date(2026, 11, 15);
    expect(parseYear("", now)).toBeNull();
    expect(parseYear("1995", now)).toBe(1995);
    expect(parseYear("١٩٩٥", now)).toBe(1995);
    expect(parseYear("2030", now)).toBe("invalid");
    expect(parseYear("95", now)).toBe("invalid");
  });
  it("labels when a birthday is", () => {
    expect(whenLabel(0).key).toBe("bday.today");
    expect(whenLabel(1).key).toBe("bday.tomorrow");
    expect(whenLabel(5)).toEqual({ key: "bday.inDays", count: 5 });
  });
  it("lays out the calendar on the right weekdays so a tap selects exactly that day", () => {
    expect(weekdayOf(2003, 2, 1)).toBe(6); // 1 Feb 2003 was a Saturday
    expect(weekdayOf(2026, 12, 16)).toBe(3); // a Wednesday
    expect(weekdayOf(2000, 1, 1)).toBe(6);
    const feb2003 = birthdayCells(2, 2003);
    expect(feb2003).toHaveLength(42);
    expect(feb2003.indexOf(1)).toBe(6);
    expect(feb2003.filter((d) => d !== null)).toHaveLength(28);
    expect(feb2003[6 + 27]).toBe(28);
    expect(birthdayCells(2, null).filter((d) => d !== null)).toHaveLength(29);
    expect(birthdayCells(3, 2003).indexOf(1)).toBe(6); // March 2003 also starts on Saturday
  });
  it("wraps the month arrows", () => {
    expect(stepMonth(1, -1)).toBe(12);
    expect(stepMonth(12, 1)).toBe(1);
    expect(stepMonth(2, 1)).toBe(3);
  });
});
