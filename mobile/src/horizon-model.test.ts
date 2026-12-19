import { describe, expect, it } from "vitest";
import {
  budgetPresetsFor,
  buildDirectionsTargets,
  filterHorizonItems,
  resolveMediaUrl,
  formatDistance,
  formatHorizonItemShareText,
  formatPlaceShareText,
  type HorizonItem,
  type PlaceResult,
} from "./horizon-model";
import { dedupePlaceSummary, resolveCityKey, resolveCityLabel } from "./horizon-model";

const sampleItem: HorizonItem = {
  id: "item-1",
  scope: "city",
  category: "culture",
  en: {
    title: "The Jordan Museum",
    summary: "Modern museum in downtown Amman.",
    whyToday: "Great indoor pick.",
    neighborhood: "Ras Al-Ein",
    weatherNote: "Indoor",
  },
  ar: {
    title: "متحف الأردن",
    summary: "متحف حديث في وسط عمّان.",
    whyToday: "خيار داخلي ممتاز.",
    neighborhood: "رأس العين",
    weatherNote: "داخلي",
  },
  indoor: true,
  bestTimeOfDay: "afternoon",
  costs: {
    currency: "JOD",
    entry: { min: 2, max: 5 },
    meal: { min: 4, max: 8 },
    transport: { min: 2, max: 4 },
    totalMin: 8,
    totalMax: 17,
    isFree: false,
    estimated: true,
    labelEn: "≈ 8–17 JOD · estimated",
    labelAr: "≈ 8–17 د.أ · تقديري",
    sourceUrl: "https://example.com",
    sourceName: "OpenStreetMap",
  },
  phone: "+962 6 462 9317",
  website: "https://jordanmuseum.jo",
  menuUrl: null,
  openingHours: "09:00-17:00",
  address: "Ras Al-Ein, Amman",
  lat: 31.9462,
  lng: 35.9255,
  mapsUrl: "https://www.google.com/maps/dir/?api=1&destination=31.9462,35.9255",
  sourceUrl: "https://example.com",
  sourceName: "OpenStreetMap",
  checkedAt: "2026-12-18T10:00:00.000Z",
  tags: ["museum", "culture"],
};

describe("horizon model", () => {
  it("picks currency-appropriate budget presets", () => {
    expect(budgetPresetsFor("JOD")).toEqual([10, 25, 50]);
    expect(budgetPresetsFor("AED")).toEqual([50, 150, 300]);
    expect(budgetPresetsFor("USD")).toEqual([15, 35, 75]);
  });

  it("formats distances cleanly in EN and AR", () => {
    expect(formatDistance(450, "en")).toBe("450 m");
    expect(formatDistance(1500, "en")).toBe("1.5 km");
    expect(formatDistance(450, "ar")).toBe("450 م");
    expect(formatDistance(null, "en")).toBeNull();
  });

  it("filters by scope, category, budget and saved bookmarks", () => {
    const saved = new Set(["item-1"]);
    expect(filterHorizonItems([sampleItem], { scope: "city", category: "all", budget: 10, savedIds: saved })).toHaveLength(1);
    expect(filterHorizonItems([sampleItem], { scope: "city", category: "all", budget: 5, savedIds: saved })).toHaveLength(0);
    expect(filterHorizonItems([sampleItem], { scope: "country", category: "all", budget: "any", savedIds: saved })).toHaveLength(0);
    expect(filterHorizonItems([sampleItem], { scope: "country", category: "saved", budget: "any", savedIds: saved })).toHaveLength(1);
  });

  it("formats share text for both Horizon items and Places", () => {
    const text = formatHorizonItemShareText(sampleItem, "en");
    expect(text).toContain("The Jordan Museum");
    expect(text).toContain("≈ 8–17 JOD · estimated");
    expect(text).toContain("+962 6 462 9317");

    const place: PlaceResult = {
      id: "osm:1",
      name: "Rumi Cafe",
      category: "cafe",
      categoryLabel: "Cafe",
      lat: 31.954,
      lng: 35.911,
      distanceMeters: 300,
      address: "Weibdeh, Amman",
      phone: "+962 6 461 0000",
      website: "https://rumi.example.com",
      menuUrl: null,
      openingHours: "08:00-23:00",
      openNow: null,
      rating: null,
      ratingCount: null,
      priceLevel: null,
      priceHint: null,
      mapsUrl: "https://www.google.com/maps/dir/?api=1&destination=31.954,35.911",
      source: "osm",
      sourceUrl: null,
    };
    const pText = formatPlaceShareText(place, "en");
    expect(pText).toContain("Rumi Cafe");
    expect(pText).toContain("https://www.google.com/maps/dir/");
  });

  it("builds distinct platform directions URLs using each place's own exact lat/lng and name", () => {
    const placeA = buildDirectionsTargets(40.714512, -73.957123, "Nami Rooftop Sushi", "android");
    const placeB = buildDirectionsTargets(38.715501, -9.141234, "Fabrica Coffee Roasters", "android");

    expect(placeA.primary).not.toBe(placeB.primary);
    expect(placeA.primary).toContain("geo:40.714512,-73.957123");
    expect(placeA.primary).toContain("40.714512,-73.957123(Nami%20Rooftop%20Sushi)");
    expect(placeA.fallback).toBe("https://www.google.com/maps/dir/?api=1&destination=Nami+Rooftop+Sushi");

    expect(placeB.primary).toContain("geo:38.715501,-9.141234");
    expect(placeB.primary).toContain("Fabrica%20Coffee%20Roasters");

    const iosA = buildDirectionsTargets(40.714512, -73.957123, "Nami Rooftop Sushi", "ios");
    expect(iosA.primary).toContain("http://maps.apple.com/");
    expect(iosA.primary).toContain("daddr=40.714512%2C-73.957123");
    expect(iosA.primary).toContain("q=Nami+Rooftop+Sushi");
  });

  it("resolves relative backend photo proxy URLs and preserves https URLs", () => {
    expect(resolveMediaUrl("/places/photo?ref=places/1/photos/2&w=800", "https://api.sophia-build.com")).toBe(
      "https://api.sophia-build.com/places/photo?ref=places/1/photos/2&w=800",
    );
    expect(resolveMediaUrl("https://commons.wikimedia.org/wiki/Special:FilePath/Test.jpg", "https://api.sophia-build.com")).toBe(
      "https://commons.wikimedia.org/wiki/Special:FilePath/Test.jpg",
    );
    expect(resolveMediaUrl(null, "https://api.sophia-build.com")).toBeNull();
  });
});

describe("buildDirectionsTargets with Google place_id", () => {
  it("opens the real Google Maps Place Card with place name, address, and destination_place_id", () => {
    const androidGoogle = buildDirectionsTargets(31.9565, 35.9154, "Rumi Cafe", "android", {
      address: "Jabal Al Weibdeh, Amman",
      googlePlaceId: "ChIJAmmanCafe001",
    });
    expect(androidGoogle.primary.startsWith("https://www.google.com/maps/dir/?")).toBe(true);
    expect(androidGoogle.primary).toContain("destination_place_id=ChIJAmmanCafe001");
    expect(androidGoogle.primary).toContain("Rumi+Cafe");

    const iosOsm = buildDirectionsTargets(31.9565, 35.9154, "Weibdeh Park", "ios");
    expect(iosOsm.primary.startsWith("http://maps.apple.com/?")).toBe(true);
    expect(iosOsm.primary).toContain("ll=31.956500%2C35.915400");
    expect(iosOsm.primary).toContain("q=Weibdeh+Park");
  });
});

describe("city label & address deduplication helpers", () => {
  it("resolves city labels from both nameEn/nameAr and cityEn/cityAr without ever returning undefined", () => {
    expect(resolveCityLabel({ key: "amman-jo", nameEn: "Amman", nameAr: "عمّان", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", lat: 31.95, lng: 35.91 }, "en")).toBe("Amman");
    expect(resolveCityLabel({ key: "amman-jo", nameEn: "Amman", nameAr: "عمّان", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", lat: 31.95, lng: 35.91 }, "ar")).toBe("عمّان");
    expect(resolveCityLabel(null, "en", "Near you")).toBe("Near you");
    expect(resolveCityKey({ key: "lisbon-pt", countryEn: "Portugal", countryAr: "البرتغال", countryCode: "PT", lat: 38.7, lng: -9.1 })).toBe("lisbon-pt");
  });

  it("removes duplicated address when summary matches neighborhood or address", () => {
    expect(dedupePlaceSummary("Dirar Ben Al Azwar 57, Amman, Jordan", "Dirar Ben Al Azwar 57, Amman, Jordan")).toBeNull();
    expect(dedupePlaceSummary("Quiet art gallery with rooftop cafe.", "Dirar Ben Al Azwar 57, Amman, Jordan")).toBe("Quiet art gallery with rooftop cafe.");
  });
});
