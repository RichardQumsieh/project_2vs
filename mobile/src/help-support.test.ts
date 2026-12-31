import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canSendReply, canSendTicket, faqCategories, normalizeSearch, parentView, searchFaq, statusKey, supportPushTarget } from "./help-support-model";
import { SUPPORT_EMAIL } from "./support-faq";
import { supportAr, supportEn } from "./i18n-support";

describe("help center FAQ", () => {
  it("has all ten categories in both languages", () => {
    expect(faqCategories("en")).toHaveLength(10);
    expect(faqCategories("ar").every((category) => /[\u0600-\u06FF]/.test(category.title))).toBe(true);
  });

  it("searches English and Arabic, ignoring Arabic spelling variants", () => {
    expect(searchFaq("en", "cancel subscription", null).some((entry) => entry.id === "billing-cancel")).toBe(true);
    expect(searchFaq("ar", "الغاء", null).some((entry) => entry.id === "billing-cancel")).toBe(true);
    expect(normalizeSearch("إلغاء")).toBe(normalizeSearch("الغاء"));
    expect(searchFaq("en", "headphones", "voice").length).toBeGreaterThan(0);
    expect(searchFaq("en", "zzzzqqq", null)).toHaveLength(0);
    expect(searchFaq("en", "", "routines").every((entry) => entry.category === "routines")).toBe(true);
  });

  it("filters by category", () => {
    expect(searchFaq("en", "sophia", "daily_you").every((entry) => entry.category === "daily_you")).toBe(true);
  });

  it("shows the corrected support email only", () => {
    expect(SUPPORT_EMAIL).toBe("sophia.app.team@gmail.com");
    const wrong = ["sophia", "team", "app"].join(".");
    for (const file of ["support-faq.ts", "i18n-support.ts", "help-support-screen.tsx"]) {
      expect(readFileSync(new URL(file, import.meta.url), "utf8").includes(wrong)).toBe(false);
    }
    expect(searchFaq("en", "", "privacy").some((entry) => entry.answer.includes(SUPPORT_EMAIL))).toBe(true);
  });

  it("has matching English and Arabic UI copy", () => {
    expect(Object.keys(supportAr).sort()).toEqual(Object.keys(supportEn).sort());
    expect(supportEn["support.replyWithin"]).toBe("We reply within 72 hours.");
  });
});

describe("ticket helpers", () => {
  it("validates the form", () => {
    expect(canSendTicket(null, "This is a long enough message")).toBe(false);
    expect(canSendTicket("voice", "too short")).toBe(false);
    expect(canSendTicket("voice", "Hands-free stops after a minute")).toBe(true);
    expect(canSendReply("   ")).toBe(false);
    expect(canSendReply("Thanks")).toBe(true);
  });

  it("maps statuses and back navigation", () => {
    expect(statusKey("awaiting_user")).toBe("support.statusAwaiting");
    expect(statusKey("resolved")).toBe("support.statusResolved");
    expect(parentView({ name: "home" })).toBeNull();
    expect(parentView({ name: "thread", ticketId: "x", from: "tickets" })).toEqual({ name: "tickets" });
    expect(parentView({ name: "contact" })).toEqual({ name: "home" });
  });

  it("reads support push payloads", () => {
    expect(supportPushTarget({ kind: "support_reply", ticketId: "abc" })).toEqual({ ticketId: "abc", admin: false });
    expect(supportPushTarget({ kind: "message", conversationId: "abc" })).toBeNull();
    expect(supportPushTarget({ kind: "support_admin" })).toBeNull();
  });
});
