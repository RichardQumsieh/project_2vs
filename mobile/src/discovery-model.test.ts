import { describe, expect, it } from "vitest";
import {
  formatRemainingMinutes,
  generateRoomCode,
  normalizeInterestsDraft,
  suggestionKindLabel,
} from "./discovery-model";

describe("discovery-model", () => {
  it("formats nearby remaining minutes cleanly", () => {
    const now = Date.UTC(2026, 11, 18, 12, 0, 0);
    expect(formatRemainingMinutes(new Date(now + 14.2 * 60_000).toISOString(), now)).toBe("15 min left");
    expect(formatRemainingMinutes(new Date(now + 30_000).toISOString(), now)).toBe("1 min left");
    expect(formatRemainingMinutes(new Date(now - 1000).toISOString(), now)).toBe("Expired");
    expect(formatRemainingMinutes(null, now)).toBe("");
  });

  it("normalizes and deduplicates comma-separated interests", () => {
    expect(normalizeInterestsDraft(" Hiking, coffee, hiking,  ")).toEqual(["hiking", "coffee"]);
  });

  it("generates 4-digit room codes and labels suggestion kinds", () => {
    expect(generateRoomCode()).toMatch(/^\d{4}$/);
    expect(suggestionKindLabel("mutual")).toBe("Mutual friends");
    expect(suggestionKindLabel("interests")).toBe("Shared interests");
    expect(suggestionKindLabel("sophia")).toBe("Sophia knows");
  });
});
