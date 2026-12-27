import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { conciergeAr, conciergeEn } from "./i18n-concierge";
import { safeAviasalesUrl } from "./travel-links";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const panel = read("./travel-results-panel.tsx");
const room = read("./avatar-room.tsx");

describe("unified travel results panel", () => {
  it("renders one panel for travel instead of two overlapping panels", () => {
    expect(room).toContain("<TravelResultsPanel");
    // One in the Studio overlay, one inline in the chat-only thread.
    expect(room.match(/<TravelResultsPanel/g)?.length).toBe(2);
    // The travel branch and the stacked non-travel branch are mutually exclusive.
    expect(room).toContain("{travelPanelVisible ? (");
    expect(room).toContain("travelChrome");
    expect(room).toContain("cardStack");
    // The shared chrome caps height at 168; both stacks must lift that cap explicitly.
    expect(room.match(/maxHeight: stackMaxHeight/g)?.length).toBe(2);
    expect(room).not.toMatch(/maxHeight: undefined/);
    // Non-travel web results still render in the stacked column.
    expect(room).toContain("<SearchResultCards");
  });

  it("shows the travel panel inline in chat-only mode, not as an absolute overlay", () => {
    const chatOnly = room.slice(room.indexOf("  if (isChatOnly) {"), room.indexOf("{/* Bottom glassmorphic composer bar */}"));
    expect(chatOnly).toContain("<TravelResultsPanel");
    expect(chatOnly).toContain("maxHeight={chatTravelMaxHeight}");
    expect(chatOnly).not.toContain("linkChrome");
    expect(chatOnly).not.toContain("topBarTop + 56");
    // Travel bookings never fall back to the separate booking card in chat-only mode.
    expect(chatOnly).toContain("{bookingCard && !isTravelBooking(bookingCard) ? (");
    expect(chatOnly).not.toContain("{bookingCard ? (");
  });

  it("has Book first and Web insights tabs with de-duplication", () => {
    expect(panel).toContain('t("concierge.travel.tabOffers")');
    expect(panel).toContain('t("concierge.travel.tabWeb")');
    expect(panel).toContain("dedupeOffers(");
    expect(panel).toContain("dedupeWebResults(");
    expect(conciergeEn["concierge.travel.tabOffers"]).toBe("Book first");
    expect(conciergeAr["concierge.travel.tabWeb"].length).toBeGreaterThan(0);
  });

  it("shows loading skeletons, one dismiss control, and handles Android back", () => {
    expect(panel).toContain("withTiming");
    expect(panel).not.toMatch(/withSpring|withDecay/);
    expect(panel).toContain("GlassOrbs");
    expect(panel.match(/concierge\.travel\.dismiss/g)?.length).toBe(1);
    expect(panel).toContain("BackHandler.addEventListener(\"hardwareBackPress\"");
    expect(panel).toContain("<ScrollView");
    expect(panel).toContain("maxHeight");
  });

  it("opens direct Booking.com hotel links and tracked partner links, never the redirect endpoint", () => {
    const booking = "https://www.booking.com/searchresults.html?ss=Amman%2C+Jordan&checkin=2027-01-10&checkout=2027-01-12&group_adults=2";
    expect(safeAviasalesUrl(booking)).toBe(booking);
    expect(safeAviasalesUrl("https://tp.st/abc123")).toBe("https://tp.st/abc123");
    expect(safeAviasalesUrl("https://www.aviasales.com/search/AMM0101DXB1?marker=1")).toContain("aviasales.com");
    expect(safeAviasalesUrl("http://www.booking.com/searchresults.html")).toBeNull();
    expect(safeAviasalesUrl("https://booking.com.evil.example/x")).toBeNull();
    expect(safeAviasalesUrl("https://dynamicproactive.net/")).toBeNull();
  });

  it("defines every travel string in English and Arabic", () => {
    const keys = Object.keys(conciergeEn).filter((k) => k.startsWith("concierge.travel."));
    expect(keys.length).toBeGreaterThanOrEqual(16);
    for (const key of keys) {
      expect(conciergeAr[key as keyof typeof conciergeAr], key).toMatch(/\p{Script=Arabic}/u);
    }
  });
});
