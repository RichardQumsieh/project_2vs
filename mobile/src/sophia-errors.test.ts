import { describe, expect, it } from "vitest";
import { friendlyCodeMessage, friendlySophiaError } from "./sophia-errors";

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
});
