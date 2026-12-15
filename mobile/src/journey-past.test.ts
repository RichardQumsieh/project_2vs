import { describe, expect, it } from "vitest";
import { journeyDays, localToday, momentTime, monthGrid, pastJourneyDates } from "./journey-model";

describe("past journeys", () => {
  it("spans a past trip from the first to the last day, in either order", () => {
    const { startsAt, endsAt } = pastJourneyDates(new Date(2025, 4, 3, 15), new Date(2025, 4, 1, 8));
    expect(startsAt.getDate()).toBe(1);
    expect(startsAt.getHours()).toBe(9);
    expect(endsAt.getDate()).toBe(3);
    expect(endsAt.getHours()).toBe(21);
    const single = pastJourneyDates(new Date(2025, 0, 5), new Date(2025, 0, 5));
    expect(single.endsAt.getTime()).toBeGreaterThan(single.startsAt.getTime());
  });

  it("builds month grids", () => {
    const weeks = monthGrid(2026, 11, 0); // December 2026 starts on a Tuesday
    expect(weeks[0]).toEqual([null, null, 1, 2, 3, 4, 5]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(monthGrid(2026, 11, 6)[0]![0]).toBeNull();
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });

  it("lists journey days and clamps memory times to the journey and the past", () => {
    const now = new Date(2026, 11, 15, 12);
    const days = journeyDays(new Date(2025, 4, 1, 9).toISOString(), new Date(2025, 4, 3, 21).toISOString(), now);
    expect(days).toHaveLength(3);
    const at = momentTime(days[0]!, 6 * 60, { startsAt: new Date(2025, 4, 1, 9).toISOString(), endsAt: new Date(2025, 4, 3, 21).toISOString() }, now);
    expect(at.getHours()).toBe(9);
    const future = momentTime(new Date(2026, 11, 15), 23 * 60, { startsAt: new Date(2026, 11, 14).toISOString(), endsAt: null }, now);
    expect(future.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(localToday(new Date(2026, 0, 2)).date).toBe("2026-01-02");
  });
});
