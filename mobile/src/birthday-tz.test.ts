import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { birthdayCells, calendarDate, formatBirthday, monthName, weekdayInitials, weekdayOf } from "./birthday-model";

const original = process.env.TZ;
beforeAll(() => { process.env.TZ = "Asia/Amman"; });
afterAll(() => { process.env.TZ = original; });

describe("birthday dates in Amman (UTC+3)", () => {
  it("runs in Asia/Amman", () => {
    expect(new Date(2026, 1, 1).getTimezoneOffset()).toBe(-180);
  });

  it("names the tapped day exactly, whichever zone the formatter uses", () => {
    const date = calendarDate(2, 1, 2003);
    for (const timeZone of ["UTC", "Asia/Amman", "Asia/Tokyo", "Pacific/Auckland", "America/Los_Angeles", "Pacific/Pago_Pago"]) {
      expect(new Intl.DateTimeFormat("en", { month: "long", day: "numeric", timeZone }).format(date)).toBe("February 1");
    }
    // The old way: local midnight read back in UTC (what Hermes does) lands on 31 January.
    expect(new Intl.DateTimeFormat("en", { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(2003, 1, 1))).toBe("January 31");
  });

  it("shows 1 February as 1 February", () => {
    expect(formatBirthday(2, 1, "en")).toBe("February 1");
    expect(monthName(2, "en")).toBe("February");
    expect(formatBirthday(12, 31, "en")).toBe("December 31");
    expect(formatBirthday(1, 1, "en")).toBe("January 1");
  });

  it("puts 1 February 2003 under Saturday in the grid and the header", () => {
    const cells = birthdayCells(2, 2003);
    const index = cells.indexOf(1);
    expect(index).toBe(6);
    expect(weekdayOf(2003, 2, 1)).toBe(6);
    expect(weekdayInitials("en")[index]).toBe("S");
    expect(weekdayInitials("en")).toEqual(["S", "M", "T", "W", "T", "F", "S"]);
    // The tapped cell is the saved day: the cell holds the day number itself.
    expect(cells[index]).toBe(1);
  });
});
