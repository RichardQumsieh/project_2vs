import { describe, expect, it } from "vitest";
import {
  canonicalUrl,
  dedupeOffers,
  dedupeWebResults,
  formatOfferPrice,
  initialTravelTab,
  isTravelBooking,
  looksLikeTravelRequest,
  travelPanelMaxHeight,
} from "./travel-results-model";

const offer = (id: string, title: string, url: string | null, providerLabel = "Aviasales Hotels") => ({
  id, title, providerLabel, handoffUrl: url, priceCents: null, currency: "USD", priceLabel: "See live prices",
});

describe("travel results model", () => {
  it("treats tracking params, www and trailing slashes as the same link", () => {
    expect(canonicalUrl("https://www.Booking.com/hotel/jo/x.html/?aid=1&label=abc&utm_source=x")).toBe("booking.com/hotel/jo/x.html");
    expect(canonicalUrl("javascript:alert(1)")).toBeNull();
  });

  it("de-duplicates offers while keeping affiliate order", () => {
    const list = dedupeOffers([
      offer("a", "Hotels in Amman, Jordan", "https://hotels-api.aviasales.com/v1/redirect?destination=-970362&marker=1"),
      offer("b", "Hotels in Amman, Jordan", "https://hotels-api.aviasales.com/v1/redirect?destination=-970362&marker=2"),
      offer("c", "Hotels in Ammanford, United Kingdom", "https://hotels-api.aviasales.com/v1/redirect?destination=-2588244"),
    ]);
    expect(list.map((o) => o.id)).toEqual(["a", "c"]);
  });

  it("de-duplicates web results and drops ones that repeat an offer link", () => {
    const offers = [offer("a", "x", "https://example.com/hotels?marker=9")];
    const web = dedupeWebResults([
      { title: "A", url: "https://example.com/hotels", source: "example.com", snippet: "" },
      { title: "B", url: "https://guide.test/amman", source: "guide.test", snippet: "" },
      { title: "B again", url: "https://www.guide.test/amman/", source: "guide.test", snippet: "" },
    ], offers);
    expect(web.map((w) => w.title)).toEqual(["B"]);
  });

  it("formats prices consistently and keeps provider labels when there is no price", () => {
    expect(formatOfferPrice({ priceCents: 12000, currency: "usd", priceLabel: "x" })).toBe("USD 120");
    expect(formatOfferPrice({ priceCents: 4550, currency: "JOD", priceLabel: "x" })).toBe("JOD 45.50");
    expect(formatOfferPrice({ priceCents: 123456, currency: "USD", priceLabel: "x" })).toBe("USD 1,234.56");
    expect(formatOfferPrice({ priceCents: null, currency: "USD", priceLabel: "See live prices" })).toBe("See live prices");
  });

  it("shows affiliate offers first", () => {
    expect(initialTravelTab(2, 5)).toBe("offers");
    expect(initialTravelTab(0, 5)).toBe("web");
  });

  it("only hotels and flights use the unified panel", () => {
    expect(isTravelBooking({ category: "hotel" })).toBe(true);
    expect(isTravelBooking({ category: "flight" })).toBe(true);
    expect(isTravelBooking({ category: "ride" })).toBe(false);
    expect(isTravelBooking(null)).toBe(false);
  });

  it("sizes the panel to the space above the composer", () => {
    expect(travelPanelMaxHeight({ screenHeight: 900, top: 110, composerHeight: 180, bottomInset: 24 })).toBe(570);
    expect(travelPanelMaxHeight({ screenHeight: 400, top: 110, composerHeight: 200, bottomInset: 24 })).toBe(220);
  });

  it("recognises hotel and flight requests in English and Arabic", () => {
    expect(looksLikeTravelRequest("find me a hotel in Amman")).toBe(true);
    expect(looksLikeTravelRequest("cheap flights to Dubai")).toBe(true);
    expect(looksLikeTravelRequest("ابحث عن فندق في عمان")).toBe(true);
    expect(looksLikeTravelRequest("play some music")).toBe(false);
  });
});
