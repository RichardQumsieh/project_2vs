import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" }, AppState: { addEventListener: vi.fn(), currentState: "active" } }));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));
vi.mock("expo-store-review", () => ({ isAvailableAsync: vi.fn(), requestReview: vi.fn() }));

import {
  freshReviewState, noteSession, parseReviewState, reviewEligible,
  REVIEW_COOLDOWN_DAYS, REVIEW_MIN_DAYS_SINCE_FIRST_USE,
} from "./review-prompt";

const DAY = 24 * 60 * 60_000;
const T0 = Date.parse("2027-01-01T09:00:00Z");

describe("in-app review prompt rules", () => {
  const ready = { firstUseAt: T0, sessions: 5, lastSessionAt: T0 + 5 * DAY, positiveMoments: 3, lastPromptAt: null };

  it("never asks during the first days of use", () => {
    expect(reviewEligible({ ...ready, firstUseAt: T0 }, T0 + (REVIEW_MIN_DAYS_SINCE_FIRST_USE - 1) * DAY)).toBe(false);
    expect(reviewEligible(freshReviewState(T0), T0)).toBe(false);
  });

  it("needs several sessions and positive moments", () => {
    expect(reviewEligible({ ...ready, sessions: 2 }, T0 + 5 * DAY)).toBe(false);
    expect(reviewEligible({ ...ready, positiveMoments: 1 }, T0 + 5 * DAY)).toBe(false);
    expect(reviewEligible(ready, T0 + 5 * DAY)).toBe(true);
  });

  it("asks at most once every 90 days", () => {
    const prompted = { ...ready, lastPromptAt: T0 + 5 * DAY };
    expect(reviewEligible(prompted, T0 + 5 * DAY + (REVIEW_COOLDOWN_DAYS - 1) * DAY)).toBe(false);
    expect(reviewEligible(prompted, T0 + 5 * DAY + REVIEW_COOLDOWN_DAYS * DAY)).toBe(true);
  });

  it("counts a new session only after a break of 30 minutes", () => {
    const state = freshReviewState(T0);
    expect(noteSession(state, T0 + 10 * 60_000).sessions).toBe(1);
    expect(noteSession(state, T0 + 31 * 60_000).sessions).toBe(2);
  });

  it("recovers from missing or corrupt saved state", () => {
    expect(parseReviewState(null, T0)).toEqual(freshReviewState(T0));
    expect(parseReviewState("{bad", T0)).toEqual(freshReviewState(T0));
  });
});
