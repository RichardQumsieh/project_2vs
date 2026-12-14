import { describe, expect, it } from "vitest";
import { appContactLink, formatContactCode, normalizeContactCode } from "./contact-link";

describe("contact link page helpers", () => {
  it("normalizes codes", () => {
    expect(normalizeContactCode("abcdefghjkmn")).toBe("ABCDEFGHJKMN");
    expect(normalizeContactCode("ABCD-EFGH-JKMN")).toBe("ABCDEFGHJKMN");
    expect(normalizeContactCode("ABCDEFGHJKM0")).toBeNull();
    expect(normalizeContactCode("<script>")).toBeNull();
    expect(normalizeContactCode(undefined)).toBeNull();
  });
  it("builds the app link and display form", () => {
    expect(appContactLink("ABCDEFGHJKMN")).toBe("sophia://add/ABCDEFGHJKMN");
    expect(formatContactCode("ABCDEFGHJKMN")).toBe("ABCD-EFGH-JKMN");
  });
});
