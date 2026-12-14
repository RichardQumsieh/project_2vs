import { describe, expect, it } from "vitest";
import { clearAfterFor, expiryFor, expiryLabel, STATUS_PRESETS, STATUS_TEXT_MAX, statusLabel, truncateStatus, visibleStatus } from "./profile-status";

// Wednesday 14:00 local time.
const NOW = new Date(2026, 11, 16, 14, 0, 0);

describe("profile status", () => {
  it("computes clear-after times in local time", () => {
    expect(expiryFor("never", NOW)).toBeNull();
    expect(expiryFor("1h", NOW)!.getTime() - NOW.getTime()).toBe(60 * 60 * 1000);
    expect(expiryFor("4h", NOW)!.getTime() - NOW.getTime()).toBe(4 * 60 * 60 * 1000);
    const today = expiryFor("today", NOW)!;
    expect(today.getDate()).toBe(16);
    expect(today.getHours()).toBe(23);
    const week = expiryFor("week", NOW)!;
    expect(week.getDay()).toBe(0);
    expect(week.getDate()).toBe(20);
    // A Sunday rolls to next Sunday; every expiry stays within the server's 8-day limit.
    const sunday = new Date(2026, 11, 20, 10, 0, 0);
    expect(expiryFor("week", sunday)!.getDate()).toBe(27);
    expect(expiryFor("week", sunday)!.getTime() - sunday.getTime()).toBeLessThan(8 * 24 * 60 * 60 * 1000);
    // Five minutes to midnight, "today" becomes an hour rather than a few seconds.
    const late = new Date(2026, 11, 16, 23, 55, 0);
    expect(expiryFor("today", late)!.getTime() - late.getTime()).toBe(60 * 60 * 1000);
  });

  it("hides expired and empty statuses", () => {
    expect(visibleStatus(null)).toBeNull();
    expect(visibleStatus({ text: " ", emoji: null, expiresAt: null }, NOW)).toBeNull();
    expect(visibleStatus({ text: "Lunch", emoji: "🍽️", expiresAt: new Date(NOW.getTime() - 1000).toISOString() }, NOW)).toBeNull();
    expect(visibleStatus({ text: "Lunch", emoji: "🍽️", expiresAt: new Date(NOW.getTime() + 1000).toISOString() }, NOW)?.text).toBe("Lunch");
  });

  it("formats and truncates without splitting emoji", () => {
    expect(statusLabel({ text: "On vacation", emoji: "🌴", expiresAt: null })).toBe("🌴 On vacation");
    expect(statusLabel({ text: "", emoji: "🎧", expiresAt: null })).toBe("🎧");
    expect(truncateStatus("Hello world, this is long", 10)).toBe("Hello wor…");
    expect(truncateStatus("😀😀😀😀😀", 3)).toBe("😀😀…");
    expect(truncateStatus("short", 10)).toBe("short");
    expect(statusLabel({ text: "a".repeat(40), emoji: "✨", expiresAt: null }, { max: 12 })).toBe("✨ " + "a".repeat(11) + "…");
  });

  it("describes when a status clears", () => {
    expect(expiryLabel(null, NOW)).toBe("");
    expect(expiryLabel(new Date(NOW.getTime() + 45 * 60 * 1000).toISOString(), NOW)).toBe("Clears in 45 min");
    expect(expiryLabel(new Date(2026, 11, 16, 18, 0).toISOString(), NOW, "en-US")).toBe("Clears at 6:00 PM");
    expect(expiryLabel(new Date(2026, 11, 20, 23, 59).toISOString(), NOW, "en-US")).toBe("Clears Sunday");
  });

  it("maps an expiry back to a choice for editing", () => {
    expect(clearAfterFor(null, NOW)).toBe("never");
    expect(clearAfterFor(expiryFor("1h", NOW)!.toISOString(), NOW)).toBe("1h");
    expect(clearAfterFor(expiryFor("4h", NOW)!.toISOString(), NOW)).toBe("4h");
    expect(clearAfterFor(expiryFor("today", NOW)!.toISOString(), NOW)).toBe("today");
    expect(clearAfterFor(expiryFor("week", NOW)!.toISOString(), NOW)).toBe("week");
  });

  it("ships presets that fit the server limits", () => {
    for (const preset of STATUS_PRESETS) expect(preset.text.length).toBeLessThanOrEqual(STATUS_TEXT_MAX);
  });
});
