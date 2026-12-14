import { describe, expect, it } from "vitest";
import { contactActionLabel, contactAppLink, contactLookupError, contactWebLink, formatContactCode, normalizeContactCode, parseContactLink } from "./contact-qr";

const CODE = "ABCDEFGHJKMN";

describe("contact QR links", () => {
  it("builds web and app links", () => {
    expect(contactWebLink(CODE, "https://sophia.example.com/")).toBe(`https://sophia.example.com/add/${CODE}`);
    expect(contactAppLink(CODE)).toBe(`sophia://add/${CODE}`);
    expect(formatContactCode(CODE)).toBe("ABCD-EFGH-JKMN");
  });

  it("parses scanned web links, scheme links and bare codes", () => {
    expect(parseContactLink(`https://sophia.apps.grok.bot/add/${CODE}`)).toBe(CODE);
    expect(parseContactLink(`https://example.org/add/${CODE.toLowerCase()}/?x=1`)).toBe(CODE);
    expect(parseContactLink(`sophia://add/${CODE}`)).toBe(CODE);
    expect(parseContactLink(`sophia:///add/${CODE}`)).toBe(CODE);
    expect(parseContactLink(`com.sophia.messenger://add/${CODE}`)).toBe(CODE);
    expect(parseContactLink("abcd-efgh-jkmn")).toBe(CODE);
  });

  it("rejects other links, bad codes and junk", () => {
    expect(parseContactLink("https://evil.example/join?code=ABCDEFGHJKMN")).toBeNull();
    expect(parseContactLink(`https://sophia.example.com/add/${CODE}/extra`)).toBeNull();
    expect(parseContactLink(`whatsapp://add/${CODE}`)).toBeNull();
    expect(parseContactLink("javascript:alert(1)")).toBeNull();
    expect(parseContactLink("https://sophia.example.com/add/ABCDEFGHJKM0")).toBeNull();
    expect(parseContactLink("22222222-2222-4222-8222-222222222222")).toBeNull();
    expect(parseContactLink("")).toBeNull();
    expect(parseContactLink(null)).toBeNull();
    expect(normalizeContactCode("SHORT")).toBeNull();
  });

  it("labels the action and explains failures kindly", () => {
    expect(contactActionLabel({ self: false, conversationId: null })).toBe("Add");
    expect(contactActionLabel({ self: false, conversationId: "c1" })).toBe("Open chat");
    expect(contactActionLabel({ self: true, conversationId: null })).toBe("This is your own code");
    expect(contactLookupError(404)).toMatch(/no longer active/);
    expect(contactLookupError(429)).toMatch(/wait a minute/);
    expect(contactLookupError(0)).toMatch(/connection/);
  });
});
