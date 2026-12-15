import { describe, expect, it } from "vitest";
import { clampDay, daysInMonth, parseYear, whenLabel } from "./birthday-model";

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
});
