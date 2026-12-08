import { describe, expect, it } from "vitest";
import { friendlyCodeMessage, friendlySophiaError, isMissingRoute, isRouteMissing, SERVER_OUT_OF_DATE } from "./sophia-errors";

describe("friendly Sophia errors", () => {
  it("gives each server code its own message", () => {
    const codes = [
      "config_missing_key", "config_invalid_key", "model_auth_failed", "model_not_found",
      "model_rate_limited_or_no_credits", "model_unreachable", "model_bad_response", "db_schema_missing", "sophia_internal",
    ];
    const messages = codes.map((code) => friendlyCodeMessage(code));
    expect(messages.every((message) => typeof message === "string" && message.length > 10)).toBe(true);
    expect(new Set(messages).size).toBe(codes.length);
  });

  it("falls back to the server wording for an unknown code", () => {
    expect(friendlyCodeMessage("something_new", "server said so")).toBe("server said so");
    expect(friendlyCodeMessage(null)).toBeNull();
  });

  it("explains an API error by code, then by status, never as a bare 500", () => {
    expect(friendlySophiaError({ status: 503, code: "db_schema_missing", message: "x" })).toMatch(/prisma db push/);
    expect(friendlySophiaError({ status: 502, code: "model_auth_failed", message: "x" })).toMatch(/rejected/);
    expect(friendlySophiaError({ status: 500, message: "Internal Server Error" })).toMatch(/diagnostics/);
    expect(friendlySophiaError({ status: 401, message: "Unauthorized" })).toMatch(/Sign in/);
    expect(friendlySophiaError({ status: 0, message: "Can’t reach Sophia at api.example.com." })).toMatch(/Can’t reach/);
    expect(friendlySophiaError(new Error("Request failed (400)"))).toMatch(/could not reply/);
    expect(friendlySophiaError(undefined)).toMatch(/could not reply/);
  });

  it("never shows a bare reason phrase, and names an out-of-date server for a missing route", () => {
    expect(friendlySophiaError({ status: 404, message: "Not Found" })).toBe(SERVER_OUT_OF_DATE);
    expect(friendlySophiaError({ status: 404, message: "x", code: "route_missing" })).toBe(SERVER_OUT_OF_DATE);
    expect(friendlySophiaError({ status: 404, message: "That Sophia chat was not found." })).toBe("That Sophia chat was not found.");
    for (const status of [400, 403, 404, 408, 413, 422, 429, 500, 502, 503, 504]) {
      const text = friendlySophiaError({ status, message: "Not Found" });
      expect(text).not.toMatch(/^(Not Found|Request failed)/);
      expect(text.length).toBeGreaterThan(20);
    }
    expect(friendlySophiaError(new Error("Not Found"))).not.toBe("Not Found");
    expect(isRouteMissing({ status: 404, message: "Not Found" })).toBe(true);
    expect(isRouteMissing({ status: 404, message: "That media was not found." })).toBe(false);
    expect(isRouteMissing({ status: 500, message: "Not Found" })).toBe(false);
    expect(isMissingRoute(404, { message: "Route POST:/sophia/chat/turn not found", error: "Not Found", statusCode: 404 })).toBe(true);
    expect(isMissingRoute(404, { error: "x", code: "route_missing" })).toBe(true);
    expect(isMissingRoute(404, { error: "That Sophia chat was not found." })).toBe(false);
    expect(isMissingRoute(500, { error: "Not Found" })).toBe(false);
  });
});

