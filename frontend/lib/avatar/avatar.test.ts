import { describe, expect, it } from "vitest";
import { personInitials } from "./config";

describe("person initials", () => {
  it("uses a person's name or username and falls back when both are missing", () => {
    expect(personInitials({ displayName: "Ada Lovelace", username: "ada" })).toBe("AL");
    expect(personInitials({ username: "ada" })).toBe("A");
    expect(personInitials(null)).toBe("?");
  });
});
