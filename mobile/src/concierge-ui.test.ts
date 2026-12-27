import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { conciergeAr, conciergeEn } from "./i18n-concierge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const cards = read("./concierge-cards.tsx");
const money = read("./money-overview-screen.tsx");
const room = read("./avatar-room.tsx");
const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

describe("concierge UI, copy & guardrails", () => {
  it("has 1:1 matching English and Arabic copy with identical placeholders", () => {
    expect(Object.keys(conciergeAr).sort()).toEqual(Object.keys(conciergeEn).sort());
    for (const key of Object.keys(conciergeEn) as (keyof typeof conciergeEn)[]) {
      expect(placeholders(conciergeAr[key]), key).toEqual(placeholders(conciergeEn[key]));
      expect(conciergeAr[key].trim().length, key).toBeGreaterThan(0);
      expect(conciergeAr[key], key).toMatch(/\p{Script=Arabic}/u);
    }
  });

  it("uses GlassOrbs texture and withTiming easing only (no springs)", () => {
    expect(cards).toContain("GlassOrbs");
    expect(money).toContain("GlassOrbs");
    expect(cards).toContain("withTiming");
    expect(money).toContain("withTiming");
    expect(cards).not.toMatch(/withSpring|withDecay/);
    expect(money).not.toMatch(/withSpring|withDecay/);
  });

  it("mirrors directional icons for Arabic RTL", () => {
    expect(cards).toContain('dirIcon("arrow-forward")');
    expect(cards).not.toMatch(/name="arrow-forward"/);
  });

  it("wires explicit PaymentConfirmSheet and MoneyOverviewPanel in AvatarRoom", () => {
    expect(room).toContain("PaymentConfirmSheet");
    expect(room).toContain("BookingOptionsCard");
    expect(room).toContain("MoneyOverviewPanel");
    expect(room).toContain("confirmConciergePayment");
  });

  it("shows Aviasales cached-price flights with a Book button that opens the affiliate link", () => {
    expect(cards).toContain('t("concierge.booking.book")');
    expect(cards).toContain('t("concierge.booking.recentPrice")');
    expect(cards).toContain('t("concierge.booking.aviasalesNote")');
    expect(cards).toContain("if (bookUrl) void openExternalUrl(bookUrl);");
    expect(conciergeEn["concierge.booking.book"]).toBe("Book");
  });

  it("only opens https Aviasales links from flight cards", () => {
    // The link allow-list lives in the pure travel-links module (shared with the travel panel).
    const links = readFileSync(new URL("./travel-links.ts", import.meta.url), "utf8");
    expect(links).toContain('if (parsed.protocol !== "https:") return null;');
    expect(links).toContain("aviasales");
    expect(cards).toContain('from "./travel-links"');
    expect(cards).toContain("safeAviasalesUrl(opt.handoffUrl)");
    expect(cards).toContain("const bookUrl = affiliateOption ? safeAviasalesUrl(opt.handoffUrl) : null;");
  });
});
