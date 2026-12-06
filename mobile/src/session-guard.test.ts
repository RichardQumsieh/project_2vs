import { describe, expect, it } from "vitest";
import { isSessionRejection, SESSION_MAX_AGE_SECONDS } from "./session-guard";

describe("session guard", () => {
  it("only a 401 on an authenticated, non-auth request ends the session", () => {
    expect(isSessionRejection({ path: "/me", status: 401, sentSession: true })).toBe(true);
    expect(isSessionRejection({ path: "/auth/login", status: 401, sentSession: true })).toBe(false);
    expect(isSessionRejection({ path: "/me", status: 401, sentSession: false })).toBe(false);
    expect(isSessionRejection({ path: "/me", status: 500, sentSession: true })).toBe(false);
    expect(isSessionRejection({ path: "/me", status: 0, sentSession: true })).toBe(false);
  });
  it("sessions outlive the old 7-day window", () => {
    expect(SESSION_MAX_AGE_SECONDS).toBeGreaterThan(7 * 86400);
  });
});
