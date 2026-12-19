/**
 * Horizon (أفق): daily-refreshed, AI-curated, weather-aware events & activities
 * feed for the user's city and country, with clearly labeled cost estimates and a
 * Smart Plan builder.
 *
 * Caching: one shared edition per (cityKey, YYYY-MM-DD), stored in HorizonRepository
 * with in-memory single-flight deduplication so cost stays low across all users in a city.
 */

import { buildCostBreakdown, currencyForCountry, formatEstimatedRange, matchesBudgetFilter, type HorizonCostBreakdown } from "./horizon-costs.js";
import { fetchHorizonWeather, type BestTimeOfDay, type HorizonWeather, type WeatherFetchLike } from "./horizon-weather.js";
import { buildDirectionsUrl, createPlacesService, haversineMeters, sanitizeHttpUrl, type FetchLike, type PlaceResult } from "./places-service.js";
import type { SearchItem } from "./sophia-search.js";

export type HorizonCategory = "events" | "activities" | "food" | "day_trip" | "free" | "culture";
export type HorizonScope = "city" | "country";

export const HORIZON_CATEGORIES: readonly HorizonCategory[] = [
  "events",
  "activities",
  "food",
  "day_trip",
  "free",
  "culture",
];

export type HorizonLocalizedCopy = {
  title: string;
  summary: string;
  whyToday: string;
  neighborhood: string;
  weatherNote: string;
};

export type HorizonItem = {
  id: string;
  scope: HorizonScope;
  category: HorizonCategory;
  en: HorizonLocalizedCopy;
  ar: HorizonLocalizedCopy;
  indoor: boolean;
  bestTimeOfDay: BestTimeOfDay;
  costs: HorizonCostBreakdown;
  phone: string | null;
  website: string | null;
  menuUrl: string | null;
  openingHours: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  mapsUrl: string | null;
  photoUrl?: string | null;
  sourceUrl: string | null;
  sourceName: string | null;
  checkedAt: string;
  tags: string[];
  /** Set per-request only when optional personalisation is enabled. */
  personalMatch?: string | null;
};

export type HorizonCity = {
  cityKey: string;
  cityEn: string;
  cityAr: string;
  countryEn: string;
  countryAr: string;
  countryCode: string;
  currency: string;
  lat: number;
  lng: number;
};

export type HorizonEditionDocument = {
  date: string;
  city: HorizonCity;
  weather: HorizonWeather;
  items: HorizonItem[];
  checkedAt: string;
};

export type StoredHorizonEdition = {
  cityKey: string;
  date: string;
  mode: "ai" | "sources";
  aiCalls: number;
  generatedAt: Date;
  document: HorizonEditionDocument;
};

export type SavedHorizonItem = {
  itemId: string;
  cityKey: string;
  editionDate: string;
  item: HorizonItem;
  createdAt: string;
};

export interface HorizonRepository {
  findEdition(cityKey: string, date: string): Promise<StoredHorizonEdition | null>;
  saveEdition(edition: StoredHorizonEdition): Promise<void>;
  listSaved(userId: string): Promise<SavedHorizonItem[]>;
  saveItem(userId: string, entry: { itemId: string; cityKey: string; editionDate: string; item: HorizonItem }): Promise<SavedHorizonItem>;
  deleteSaved(userId: string, itemId: string): Promise<boolean>;
}

export type HorizonModel = (input: {
  purpose: string;
  system: string;
  user: string;
  maxTokens: number;
}) => Promise<string>;

export type LiveSearchFn = (query: string) => Promise<SearchItem[]>;

export type HorizonDeps = {
  repo: HorizonRepository;
  model?: HorizonModel | null;
  liveSearch?: LiveSearchFn | null;
  placesService?: ReturnType<typeof createPlacesService>;
  weatherFetch?: WeatherFetchLike;
  fetchImpl?: FetchLike;
  now?: () => Date;
};

export type SmartPlanStop = {
  slot: "morning" | "afternoon" | "evening";
  slotLabelEn: string;
  slotLabelAr: string;
  item: HorizonItem;
};

export type SmartPlanResult = {
  cityKey: string;
  date: string;
  currency: string;
  budget: number | null;
  stops: SmartPlanStop[];
  totalMin: number;
  totalMax: number;
  totalLabelEn: string;
  totalLabelAr: string;
  weatherNoteEn: string;
  weatherNoteAr: string;
  shareTextEn: string;
  shareTextAr: string;
  checkedAt: string;
};

/** Built-in curated city coordinates (Jordan-first + regional/global hubs). */
export const KNOWN_CITIES: readonly HorizonCity[] = [
  { cityKey: "amman,jo", cityEn: "Amman", cityAr: "عمّان", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", currency: "JOD", lat: 31.9539, lng: 35.9106 },
  { cityKey: "aqaba,jo", cityEn: "Aqaba", cityAr: "العقبة", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", currency: "JOD", lat: 29.5321, lng: 35.0063 },
  { cityKey: "petra,jo", cityEn: "Petra · Wadi Musa", cityAr: "البتراء · وادي موسى", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", currency: "JOD", lat: 30.3285, lng: 35.4444 },
  { cityKey: "irbid,jo", cityEn: "Irbid", cityAr: "إربد", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", currency: "JOD", lat: 32.5568, lng: 35.8469 },
  { cityKey: "madaba,jo", cityEn: "Madaba", cityAr: "مأدبا", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", currency: "JOD", lat: 31.7160, lng: 35.7939 },
  { cityKey: "dead-sea,jo", cityEn: "Dead Sea", cityAr: "البحر الميت", countryEn: "Jordan", countryAr: "الأردن", countryCode: "JO", currency: "JOD", lat: 31.7186, lng: 35.5877 },
  { cityKey: "dubai,ae", cityEn: "Dubai", cityAr: "دبي", countryEn: "UAE", countryAr: "الإمارات", countryCode: "AE", currency: "AED", lat: 25.2048, lng: 55.2708 },
  { cityKey: "riyadh,sa", cityEn: "Riyadh", cityAr: "الرياض", countryEn: "Saudi Arabia", countryAr: "السعودية", countryCode: "SA", currency: "SAR", lat: 24.7136, lng: 46.6753 },
  { cityKey: "cairo,eg", cityEn: "Cairo", cityAr: "القاهرة", countryEn: "Egypt", countryAr: "مصر", countryCode: "EG", currency: "EGP", lat: 30.0444, lng: 31.2357 },
  { cityKey: "london,gb", cityEn: "London", cityAr: "لندن", countryEn: "United Kingdom", countryAr: "المملكة المتحدة", countryCode: "GB", currency: "GBP", lat: 51.5072, lng: -0.1276 },
  { cityKey: "new-york,us", cityEn: "New York", cityAr: "نيويورك", countryEn: "United States", countryAr: "الولايات المتحدة", countryCode: "US", currency: "USD", lat: 40.7128, lng: -74.0060 },
  { cityKey: "san-francisco,us", cityEn: "San Francisco", cityAr: "سان فرانسيسكو", countryEn: "United States", countryAr: "الولايات المتحدة", countryCode: "US", currency: "USD", lat: 37.7749, lng: -122.4194 },
  { cityKey: "paris,fr", cityEn: "Paris", cityAr: "باريس", countryEn: "France", countryAr: "فرنسا", countryCode: "FR", currency: "EUR", lat: 48.8566, lng: 2.3522 },
  { cityKey: "lisbon,pt", cityEn: "Lisbon", cityAr: "لشبونة", countryEn: "Portugal", countryAr: "البرتغال", countryCode: "PT", currency: "EUR", lat: 38.7223, lng: -9.1393 },
  { cityKey: "rome,it", cityEn: "Rome", cityAr: "روما", countryEn: "Italy", countryAr: "إيطاليا", countryCode: "IT", currency: "EUR", lat: 41.9028, lng: 12.4964 },
  { cityKey: "berlin,de", cityEn: "Berlin", cityAr: "برلين", countryEn: "Germany", countryAr: "ألمانيا", countryCode: "DE", currency: "EUR", lat: 52.5200, lng: 13.4050 },
];

export function horizonDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function normalizeCityKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9,-]/g, "").slice(0, 80) || "amman,jo";
}

export async function resolveHorizonCity(
  input: { city?: string; lat?: number; lng?: number },
  placesService: ReturnType<typeof createPlacesService>,
): Promise<HorizonCity> {
  if (input.city?.trim()) {
    const q = input.city.trim().toLowerCase();
    const direct = KNOWN_CITIES.find(
      (c) =>
        c.cityKey === normalizeCityKey(q) ||
        c.cityEn.toLowerCase() === q ||
        c.cityAr === input.city?.trim() ||
        c.cityKey.startsWith(`${q},`),
    );
    if (direct) return direct;

    const hits = await placesService.geocode(input.city.trim(), "en");
    if (hits[0]) {
      const h = hits[0];
      const cc = h.countryCode || "US";
      const cityKey = normalizeCityKey(`${h.city},${cc}`);
      const useInputCoords =
        typeof input.lat === "number" &&
        typeof input.lng === "number" &&
        Number.isFinite(input.lat) &&
        Number.isFinite(input.lng) &&
        haversineMeters(input.lat, input.lng, h.lat, h.lng) < 50_000;
      return {
        cityKey,
        cityEn: h.city,
        cityAr: h.city,
        countryEn: h.country || "Local area",
        countryAr: h.country || "المنطقة",
        countryCode: cc,
        currency: currencyForCountry(cc),
        lat: useInputCoords ? input.lat! : h.lat,
        lng: useInputCoords ? input.lng! : h.lng,
      };
    }
    if (typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
      const cleanName = input.city.trim().split(",")[0].trim() || "Local area";
      return {
        cityKey: normalizeCityKey(`${cleanName},${input.lat.toFixed(1)},${input.lng.toFixed(1)}`),
        cityEn: cleanName,
        cityAr: cleanName,
        countryEn: "Local area",
        countryAr: "المنطقة",
        countryCode: "US",
        currency: "USD",
        lat: input.lat,
        lng: input.lng,
      };
    }
  }

  if (typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
    let best: HorizonCity | null = null;
    let bestDist = Infinity;
    for (const c of KNOWN_CITIES) {
      const d = Math.hypot(c.lat - input.lat, c.lng - input.lng);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (best && bestDist < 0.65) return best;
    return {
      cityKey: `loc:${input.lat.toFixed(2)},${input.lng.toFixed(2)}`,
      cityEn: "Near you",
      cityAr: "بالقرب منك",
      countryEn: "Nearby",
      countryAr: "بالقرب منك",
      countryCode: "JO",
      currency: "JOD",
      lat: input.lat,
      lng: input.lng,
    };
  }

  return KNOWN_CITIES[0];
}

function defaultCostsForCategory(
  category: HorizonCategory,
  currency: string,
  sourceUrl: string | null,
  sourceName: string | null,
): HorizonCostBreakdown {
  const scale = currency === "JOD" ? 1 : currency === "USD" || currency === "EUR" ? 1.4 : currency === "AED" || currency === "SAR" ? 5 : currency === "EGP" ? 45 : 1.5;
  const s = (n: number) => Math.round(n * scale);
  switch (category) {
    case "free":
      return buildCostBreakdown({ currency, entry: { min: 0, max: 0 }, transport: { min: 0, max: s(3) }, sourceUrl, sourceName });
    case "food":
      return buildCostBreakdown({ currency, entry: { min: 0, max: 0 }, meal: { min: s(5), max: s(14) }, transport: { min: s(2), max: s(5) }, sourceUrl, sourceName });
    case "culture":
      return buildCostBreakdown({ currency, entry: { min: s(2), max: s(5) }, meal: { min: s(3), max: s(8) }, transport: { min: s(2), max: s(5) }, sourceUrl, sourceName });
    case "events":
      return buildCostBreakdown({ currency, entry: { min: s(5), max: s(15) }, meal: { min: s(4), max: s(10) }, transport: { min: s(2), max: s(6) }, sourceUrl, sourceName });
    case "day_trip":
      return buildCostBreakdown({ currency, entry: { min: s(3), max: s(12) }, meal: { min: s(8), max: s(18) }, transport: { min: s(10), max: s(25) }, sourceUrl, sourceName });
    case "activities":
    default:
      return buildCostBreakdown({ currency, entry: { min: s(4), max: s(12) }, meal: { min: s(4), max: s(10) }, transport: { min: s(2), max: s(5) }, sourceUrl, sourceName });
  }
}

function buildFallbackItems(
  city: HorizonCity,
  weather: HorizonWeather,
  places: PlaceResult[],
  searchHits: SearchItem[],
  checkedAt: string,
): HorizonItem[] {
  const items: HorizonItem[] = [];
  const usedNames = new Set<string>();

  for (const place of places.slice(0, 8)) {
    const key = place.name.toLowerCase();
    if (usedNames.has(key)) continue;
    usedNames.add(key);

    const category: HorizonCategory =
      place.category === "restaurant" || place.category === "cafe"
        ? "food"
        : place.category === "park"
          ? "free"
          : place.category === "culture"
            ? "culture"
            : place.category === "events"
              ? "events"
              : "activities";

    const indoor = place.category !== "park";
    const bestTimeOfDay: BestTimeOfDay =
      place.category === "park"
        ? weather.condition === "hot" ? "evening" : "afternoon"
        : place.category === "cafe"
          ? "morning"
          : "evening";

    items.push({
      id: `p-${items.length + 1}-${place.id.replace(/[^a-z0-9]/gi, "").slice(-8).toLowerCase()}`,
      scope: "city",
      category,
      en: {
        title: place.name,
        summary: place.address
          ? `${place.categoryLabel} in ${place.address}.`
          : `Popular ${place.categoryLabel.toLowerCase()} in ${city.cityEn}.`,
        whyToday: indoor && weather.recommendation === "indoor"
          ? `Great indoor pick for today's ${weather.summaryEn.toLowerCase()}.`
          : `Fits today's ${weather.tempC}°C ${weather.summaryEn.toLowerCase()} weather.`,
        neighborhood: place.address || city.cityEn,
        weatherNote: weather.tipEn,
      },
      ar: {
        title: place.name,
        summary: place.address
          ? `${place.categoryLabel} في ${place.address}.`
          : `وجهة مميزة في ${city.cityAr}.`,
        whyToday: indoor && weather.recommendation === "indoor"
          ? `خيار داخلي ممتاز لأجواء اليوم (${weather.summaryAr}).`
          : `مناسب لطقس اليوم (${weather.tempC}°م · ${weather.summaryAr}).`,
        neighborhood: place.address || city.cityAr,
        weatherNote: weather.tipAr,
      },
      indoor,
      bestTimeOfDay,
      costs: defaultCostsForCategory(category, city.currency, place.sourceUrl, place.source === "google" ? "Google Places" : "OpenStreetMap"),
      phone: place.phone,
      website: place.website,
      menuUrl: place.menuUrl,
      openingHours: place.openingHours,
      address: place.address,
      lat: place.lat,
      lng: place.lng,
      mapsUrl: place.mapsUrl,
      photoUrl: place.photoUrl ?? null,
      sourceUrl: place.sourceUrl,
      sourceName: place.source === "google" ? "Google Places" : "OpenStreetMap",
      checkedAt,
      tags: [category, place.category, indoor ? "indoor" : "outdoor", city.cityEn.toLowerCase()],
    });
  }

  for (const hit of searchHits.slice(0, 3)) {
    const key = hit.title.toLowerCase();
    if (usedNames.has(key)) continue;
    usedNames.add(key);
    items.push({
      id: `s-${items.length + 1}`,
      scope: "city",
      category: "events",
      en: {
        title: hit.title.slice(0, 90),
        summary: hit.snippet.slice(0, 220) || `Event listing in ${city.cityEn}.`,
        whyToday: `Found in today's listings for ${city.cityEn}.`,
        neighborhood: city.cityEn,
        weatherNote: weather.tipEn,
      },
      ar: {
        title: hit.title.slice(0, 90),
        summary: hit.snippet.slice(0, 220) || `فعالية متاحة اليوم في ${city.cityAr}.`,
        whyToday: `من أحدث فعاليات ${city.cityAr} اليوم.`,
        neighborhood: city.cityAr,
        weatherNote: weather.tipAr,
      },
      indoor: weather.recommendation === "indoor",
      bestTimeOfDay: weather.bestTimeOfDay,
      costs: defaultCostsForCategory("events", city.currency, hit.url, hit.source),
      phone: null,
      website: hit.url,
      menuUrl: null,
      openingHours: null,
      address: city.cityEn,
      lat: city.lat,
      lng: city.lng,
      mapsUrl: buildDirectionsUrl(city.lat, city.lng, hit.title),
      photoUrl: null,
      sourceUrl: hit.url,
      sourceName: hit.source,
      checkedAt,
      tags: ["events", "today", city.cityEn.toLowerCase()],
    });
  }

  if (city.countryCode === "JO") {
    const jordanExtras: Array<{
      id: string;
      scope: HorizonScope;
      category: HorizonCategory;
      indoor: boolean;
      bestTimeOfDay: BestTimeOfDay;
      en: HorizonLocalizedCopy;
      ar: HorizonLocalizedCopy;
      entry: { min: number; max: number };
      meal: { min: number; max: number };
      transport: { min: number; max: number };
      lat: number;
      lng: number;
      tags: string[];
    }> = [
      {
        id: "jo-weibdeh-walk",
        scope: "city",
        category: "free",
        indoor: false,
        bestTimeOfDay: weather.condition === "hot" ? "evening" : "afternoon",
        en: {
          title: "Jabal Al-Weibdeh Art & Cafe Stroll",
          summary: "Tree-lined streets, independent galleries, Darat al Funun, and neighborhood coffee spots.",
          whyToday: "Easy, walkable, and free to explore — stop indoors whenever you want coffee.",
          neighborhood: "Jabal Al-Weibdeh, Amman",
          weatherNote: weather.tipEn,
        },
        ar: {
          title: "جولة فنية ومقاهي في جبل اللويبدة",
          summary: "شوارع هادئة ومعارض فنية مستقلة ودارة الفنون ومقاهٍ محلية مميزة.",
          whyToday: "جولة ممتعة ومجانية مع خيارات داخلية قريبة للقهوة في أي وقت.",
          neighborhood: "جبل اللويبدة، عمّان",
          weatherNote: weather.tipAr,
        },
        entry: { min: 0, max: 0 },
        meal: { min: 3, max: 8 },
        transport: { min: 2, max: 4 },
        lat: 31.9565,
        lng: 35.9154,
        tags: ["art", "coffee", "walking", "free", "culture", "amman"],
      },
      {
        id: "jo-jordan-museum",
        scope: "city",
        category: "culture",
        indoor: true,
        bestTimeOfDay: "afternoon",
        en: {
          title: "The Jordan Museum · Ras Al-Ein",
          summary: "Modern climate-controlled museum showcasing Jordan's history, Dead Sea Scrolls, and interactive exhibits.",
          whyToday: weather.recommendation === "indoor" ? "Ideal indoor escape for today's weather." : "A calm, inspiring cultural stop right in downtown Amman.",
          neighborhood: "Ras Al-Ein, Amman",
          weatherNote: weather.tipEn,
        },
        ar: {
          title: "متحف الأردن · رأس العين",
          summary: "متحف حديث ومكيّف يعرض تاريخ الأردن ومخطوطات البحر الميت ومعروضات تفاعلية.",
          whyToday: weather.recommendation === "indoor" ? "وجهة داخلية مثالية لطقس اليوم." : "محطة ثقافية هادئة وملهمة في قلب عمّان.",
          neighborhood: "رأس العين، عمّان",
          weatherNote: weather.tipAr,
        },
        entry: { min: 2, max: 5 },
        meal: { min: 4, max: 9 },
        transport: { min: 2, max: 5 },
        lat: 31.9462,
        lng: 35.9255,
        tags: ["museum", "history", "indoor", "culture", "amman"],
      },
      {
        id: "jo-madaba-nebo",
        scope: "country",
        category: "day_trip",
        indoor: false,
        bestTimeOfDay: "morning",
        en: {
          title: "Madaba Mosaics & Mount Nebo Day Trip",
          summary: "45 minutes south of Amman — ancient mosaic art, panoramic Jordan Valley views, and warm local bakeries.",
          whyToday: "Easy half-day getaway with low transport cost and iconic views.",
          neighborhood: "Madaba, Jordan",
          weatherNote: weather.tipEn,
        },
        ar: {
          title: "رحلة نهارية إلى فسيفساء مأدبا وجبل نيبو",
          summary: "٤٥ دقيقة جنوب عمّان — فن الفسيفساء العريق وإطلالة بانورامية على وادي الأردن.",
          whyToday: "رحلة نصف يوم سهلة بتكلفة مواصلات منخفضة وإطلالات رائعة.",
          neighborhood: "مأدبا، الأردن",
          weatherNote: weather.tipAr,
        },
        entry: { min: 2, max: 5 },
        meal: { min: 6, max: 14 },
        transport: { min: 8, max: 18 },
        lat: 31.7675,
        lng: 35.7253,
        tags: ["day_trip", "history", "views", "madaba", "jordan"],
      },
      {
        id: "jo-ajloun-forest",
        scope: "country",
        category: "day_trip",
        indoor: false,
        bestTimeOfDay: "morning",
        en: {
          title: "Ajloun Forest Reserve & Cable Car",
          summary: "Cool green hills, forest trails, local soap & calligraphy houses, and the Ajloun Teleferic.",
          whyToday: "A refreshing change of scenery north of Amman with crisp air.",
          neighborhood: "Ajloun, Jordan",
          weatherNote: weather.tipEn,
        },
        ar: {
          title: "محمية غابات عجلون وتلفريك عجلون",
          summary: "تلال خضراء ومسارات طبيعية وبيت الصابون وتجربة تلفريك عجلون.",
          whyToday: "تغيير منعش للأجواء شمال عمّان مع هواء نقي.",
          neighborhood: "عجلون، الأردن",
          weatherNote: weather.tipAr,
        },
        entry: { min: 4, max: 10 },
        meal: { min: 7, max: 15 },
        transport: { min: 10, max: 22 },
        lat: 32.3789,
        lng: 35.7647,
        tags: ["nature", "hiking", "day_trip", "ajloun", "jordan"],
      },
    ];

    for (const ex of jordanExtras) {
      if (usedNames.has(ex.en.title.toLowerCase())) continue;
      items.push({
        id: ex.id,
        scope: ex.scope,
        category: ex.category,
        en: ex.en,
        ar: ex.ar,
        indoor: ex.indoor,
        bestTimeOfDay: ex.bestTimeOfDay,
        costs: buildCostBreakdown({
          currency: "JOD",
          entry: ex.entry,
          meal: ex.meal,
          transport: ex.transport,
          sourceUrl: "https://www.visitjordan.com",
          sourceName: "Visit Jordan",
        }),
        phone: null,
        website: "https://www.visitjordan.com",
        menuUrl: null,
        openingHours: null,
        address: ex.en.neighborhood,
        lat: ex.lat,
        lng: ex.lng,
        mapsUrl: buildDirectionsUrl(ex.lat, ex.lng, ex.en.title),
        photoUrl: null,
        sourceUrl: "https://www.visitjordan.com",
        sourceName: "Visit Jordan",
        checkedAt,
        tags: ex.tags,
      });
    }
  }

  return items;
}

function parseAiItems(
  rawJson: string,
  city: HorizonCity,
  weather: HorizonWeather,
  places: PlaceResult[],
  checkedAt: string,
): HorizonItem[] {
  let parsed: unknown;
  try {
    const cleaned = rawJson.trim().replace(new RegExp("^" + "```" + "(?:json)?", "i"), "").replace(new RegExp("```" + "$"), "").trim();
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }
  const rawList = (parsed as { items?: unknown })?.items;
  if (!Array.isArray(rawList)) return [];

  const findMatchingPlace = (title: string, neighborhood: string): PlaceResult | undefined => {
    const tLower = title.toLowerCase().trim();
    const exact = places.find((p) => p.name.toLowerCase().trim() === tLower);
    if (exact) return exact;
    const sub = places.find((p) => {
      const n = p.name.toLowerCase().trim();
      return n.length >= 4 && (tLower.includes(n) || n.includes(tLower));
    });
    if (sub) return sub;
    const nLower = neighborhood.toLowerCase().trim();
    const titleTokens = new Set(tLower.split(/[^a-z0-9\u0600-\u06ff]+/i).filter((w) => w.length >= 3));
    let best: PlaceResult | undefined;
    let bestScore = 0;
    for (const p of places) {
      const pTokens = p.name.toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/i).filter((w) => w.length >= 3);
      let overlap = 0;
      for (const tok of pTokens) if (titleTokens.has(tok)) overlap++;
      if (overlap >= 2 || (overlap === 1 && pTokens.length === 1 && nLower && p.address?.toLowerCase().includes(nLower))) {
        if (overlap > bestScore) {
          bestScore = overlap;
          best = p;
        }
      }
    }
    return best;
  };
  const items: HorizonItem[] = [];

  for (let i = 0; i < rawList.length && items.length < 14; i++) {
    const row = rawList[i] as Record<string, unknown>;
    if (!row || typeof row !== "object") continue;
    const enObj = (row.en as Record<string, unknown>) ?? {};
    const arObj = (row.ar as Record<string, unknown>) ?? {};
    const titleEn = typeof enObj.title === "string" ? enObj.title.trim().slice(0, 100) : "";
    if (!titleEn) continue;

    const categoryRaw = typeof row.category === "string" ? row.category : "activities";
    const category: HorizonCategory = HORIZON_CATEGORIES.includes(categoryRaw as HorizonCategory)
      ? (categoryRaw as HorizonCategory)
      : "activities";
    const scope: HorizonScope = row.scope === "country" ? "country" : "city";
    const bestRaw = typeof row.bestTimeOfDay === "string" ? row.bestTimeOfDay : weather.bestTimeOfDay;
    const bestTimeOfDay: BestTimeOfDay = (["morning", "afternoon", "evening", "anytime"] as const).includes(bestRaw as BestTimeOfDay)
      ? (bestRaw as BestTimeOfDay)
      : weather.bestTimeOfDay;

    const neighborhoodEn = typeof enObj.neighborhood === "string" ? enObj.neighborhood.trim() : "";
    const matchedPlace = findMatchingPlace(titleEn, neighborhoodEn);
    const costObj = (row.costs as Record<string, unknown>) ?? {};
    const rangeOf = (val: unknown) => {
      if (!val || typeof val !== "object") return null;
      const r = val as { min?: unknown; max?: unknown };
      if (typeof r.min !== "number" && typeof r.max !== "number") return null;
      const min = typeof r.min === "number" ? r.min : (r.max as number);
      const max = typeof r.max === "number" ? r.max : min;
      return { min, max };
    };

    const sourceUrl = sanitizeHttpUrl(row.sourceUrl) ?? matchedPlace?.sourceUrl ?? null;
    const sourceName = typeof row.sourceName === "string" && row.sourceName.trim()
      ? row.sourceName.trim().slice(0, 60)
      : matchedPlace ? (matchedPlace.source === "google" ? "Google Places" : "OpenStreetMap") : null;

    const costs = buildCostBreakdown({
      currency: city.currency,
      entry: rangeOf(costObj.entry),
      meal: rangeOf(costObj.meal),
      transport: rangeOf(costObj.transport),
      sourceUrl,
      sourceName,
    });

    const rowHasValidCoords =
      typeof row.lat === "number" &&
      typeof row.lng === "number" &&
      Number.isFinite(row.lat) &&
      Number.isFinite(row.lng) &&
      haversineMeters(city.lat, city.lng, row.lat, row.lng) < 200_000;
    const lat = matchedPlace?.lat ?? (rowHasValidCoords ? (row.lat as number) : city.lat);
    const lng = matchedPlace?.lng ?? (rowHasValidCoords ? (row.lng as number) : city.lng);

    items.push({
      id: `ai-${i + 1}-${titleEn.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) || i}`,
      scope,
      category,
      en: {
        title: titleEn,
        summary: typeof enObj.summary === "string" ? enObj.summary.trim().slice(0, 260) : "",
        whyToday: typeof enObj.whyToday === "string" ? enObj.whyToday.trim().slice(0, 180) : weather.tipEn,
        neighborhood: typeof enObj.neighborhood === "string" ? enObj.neighborhood.trim().slice(0, 90) : (matchedPlace?.address || city.cityEn),
        weatherNote: typeof enObj.weatherNote === "string" ? enObj.weatherNote.trim().slice(0, 160) : weather.tipEn,
      },
      ar: {
        title: typeof arObj.title === "string" && arObj.title.trim() ? arObj.title.trim().slice(0, 100) : titleEn,
        summary: typeof arObj.summary === "string" ? arObj.summary.trim().slice(0, 260) : "",
        whyToday: typeof arObj.whyToday === "string" ? arObj.whyToday.trim().slice(0, 180) : weather.tipAr,
        neighborhood: typeof arObj.neighborhood === "string" ? arObj.neighborhood.trim().slice(0, 90) : city.cityAr,
        weatherNote: typeof arObj.weatherNote === "string" ? arObj.weatherNote.trim().slice(0, 160) : weather.tipAr,
      },
      indoor: Boolean(row.indoor),
      bestTimeOfDay,
      costs,
      phone: (typeof row.phone === "string" && row.phone.trim() ? row.phone.trim() : null) ?? matchedPlace?.phone ?? null,
      website: sanitizeHttpUrl(row.website) ?? matchedPlace?.website ?? null,
      menuUrl: sanitizeHttpUrl(row.menuUrl) ?? matchedPlace?.menuUrl ?? null,
      openingHours: (typeof row.openingHours === "string" && row.openingHours.trim() ? row.openingHours.trim() : null) ?? matchedPlace?.openingHours ?? null,
      address: (typeof row.address === "string" && row.address.trim() ? row.address.trim() : null) ?? matchedPlace?.address ?? null,
      lat,
      lng,
      mapsUrl: buildDirectionsUrl(lat, lng, titleEn),
      photoUrl: matchedPlace?.photoUrl ?? null,
      sourceUrl,
      sourceName,
      checkedAt,
      tags: Array.isArray(row.tags)
        ? row.tags.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase().trim()).slice(0, 8)
        : [category],
    });
  }

  return items;
}

const inflightEditions = new Map<string, Promise<StoredHorizonEdition>>();

export async function ensureHorizonEdition(
  deps: HorizonDeps,
  cityInput: { city?: string; lat?: number; lng?: number },
): Promise<{ edition: StoredHorizonEdition; cached: boolean }> {
  const now = deps.now ?? (() => new Date());
  const date = horizonDateKey(now());
  const placesService = deps.placesService ?? createPlacesService({ fetchImpl: deps.fetchImpl, now });
  const city = await resolveHorizonCity(cityInput, placesService);

  const existing = await deps.repo.findEdition(city.cityKey, date);
  if (existing) {
    return { edition: existing, cached: true };
  }

  const flightKey = `${city.cityKey}:${date}`;
  const running = inflightEditions.get(flightKey);
  if (running) {
    return { edition: await running, cached: true };
  }

  const task = (async (): Promise<StoredHorizonEdition> => {
    const checkedAt = now().toISOString();
    const [weather, placesRes, searchHits] = await Promise.all([
      fetchHorizonWeather(city.lat, city.lng, { fetchImpl: deps.weatherFetch ?? deps.fetchImpl, now }),
      placesService.search({ lat: city.lat, lng: city.lng, category: "all", radiusMeters: 6000, limit: 14, lang: "en" }).catch(() => ({
        provider: "osm" as const,
        fallbackUsed: false,
        cached: false,
        center: { lat: city.lat, lng: city.lng },
        areaLabel: city.cityEn,
        places: [] as PlaceResult[],
        fetchedAt: checkedAt,
      })),
      deps.liveSearch
        ? deps.liveSearch(`events activities things to do today in ${city.cityEn} ${city.countryEn} prices`).catch(() => [] as SearchItem[])
        : Promise.resolve([] as SearchItem[]),
    ]);

    let mode: "ai" | "sources" = "sources";
    let aiCalls = 0;
    let items: HorizonItem[] = [];

    if (deps.model) {
      try {
        aiCalls = 1;
        const system = [
          "You are Horizon, Sophia's daily local outing & events curator.",
          'Return ONLY valid JSON: { "items": [ ... ] } with 10 to 12 curated ideas for TODAY.',
          'Include both scope="city" (7-8 items in the city) and scope="country" (3-4 day trips or events elsewhere in the country).',
          "Cover categories: events, activities, food, day_trip, free, culture.",
          "Adapt to the live weather: emphasize indoor ideas when hot, cold, rainy, or stormy.",
          "Every item must include en and ar (Modern Standard Arabic) copy: title, summary, whyToday, neighborhood, weatherNote.",
          "Costs: provide realistic rough local-currency ranges { entry: {min,max}, meal: {min,max}, transport: {min,max} } — they will be labeled estimated.",
          "Prefer real venues from the provided OSM/Places list and real events from the web search hits; preserve their exact name, lat, lng, phone, website, openingHours, sourceUrl when present.",
          "Never include religious holiday references. Keep copy crisp, vivid, and practical.",
        ].join(" ");

        const userPayload = JSON.stringify({
          date,
          city,
          weather: {
            tempC: weather.tempC,
            highC: weather.highC,
            lowC: weather.lowC,
            condition: weather.condition,
            recommendation: weather.recommendation,
            bestTimeOfDay: weather.bestTimeOfDay,
          },
          verifiedPlaces: placesRes.places.slice(0, 12).map((p) => ({
            name: p.name,
            category: p.category,
            address: p.address,
            phone: p.phone,
            website: p.website,
            openingHours: p.openingHours,
            lat: p.lat,
            lng: p.lng,
            sourceUrl: p.sourceUrl,
          })),
          liveSearchHits: searchHits.slice(0, 6).map((h) => ({
            title: h.title,
            url: h.url,
            source: h.source,
            snippet: h.snippet,
          })),
        });

        const raw = await deps.model({
          purpose: "horizon:daily-edition",
          system,
          user: userPayload,
          maxTokens: 3200,
        });
        const parsed = parseAiItems(raw, city, weather, placesRes.places, checkedAt);
        if (parsed.length >= 4) {
          items = parsed;
          mode = "ai";
        }
      } catch {
        // Fall through to grounded source-only fallback
      }
    }

    if (items.length === 0) {
      items = buildFallbackItems(city, weather, placesRes.places, searchHits, checkedAt);
    }

    // Resolve real coordinates for any item that fell back to generic city-center coords
    const needsCoords = items
      .filter(
        (it) =>
          typeof it.lat === "number" &&
          typeof it.lng === "number" &&
          haversineMeters(city.lat, city.lng, it.lat, it.lng) < 40,
      )
      .slice(0, 6);
    if (needsCoords.length > 0) {
      await Promise.all(
        needsCoords.map(async (it) => {
          try {
            const q = `${it.en.title}, ${city.cityEn}`;
            const hits = await placesService.geocode(q, "en");
            const hit = hits.find((h) => haversineMeters(city.lat, city.lng, h.lat, h.lng) < 60_000 && haversineMeters(city.lat, city.lng, h.lat, h.lng) > 40);
            if (hit) {
              it.lat = hit.lat;
              it.lng = hit.lng;
              it.mapsUrl = buildDirectionsUrl(hit.lat, hit.lng, it.en.title);
            }
          } catch {
            // Keep existing coords
          }
        }),
      );
    }

    // Enrich items without photos using keyless Wikipedia/Wikimedia thumbnails
    if (typeof placesService.lookupWikipediaThumbnail === "function") {
      const needsPhoto = items.filter((it) => !it.photoUrl).slice(0, 6);
      if (needsPhoto.length > 0) {
        await Promise.all(
          needsPhoto.map(async (it) => {
            try {
              const titleClean = it.en.title.split("·")[0].trim();
              const thumb = await placesService.lookupWikipediaThumbnail(titleClean);
              if (thumb) it.photoUrl = thumb;
            } catch {
              // Non-fatal
            }
          }),
        );
      }
    }

    const stored: StoredHorizonEdition = {
      cityKey: city.cityKey,
      date,
      mode,
      aiCalls,
      generatedAt: now(),
      document: {
        date,
        city,
        weather,
        items,
        checkedAt,
      },
    };

    await deps.repo.saveEdition(stored);
    return stored;
  })();

  inflightEditions.set(flightKey, task);
  try {
    return { edition: await task, cached: false };
  } finally {
    inflightEditions.delete(flightKey);
  }
}

/** Optional light personalisation: boosts items matching shared user interest keywords without touching cache. */
export function applyPersonalisation(items: HorizonItem[], interestKeywords: string[]): HorizonItem[] {
  const clean = interestKeywords
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length >= 3);
  if (clean.length === 0) return items;

  const scored = items.map((item, idx) => {
    const haystack = [
      item.en.title,
      item.en.summary,
      item.category,
      ...item.tags,
    ]
      .join(" ")
      .toLowerCase();
    const matched = clean.find((kw) => haystack.includes(kw)) ?? null;
    return {
      item: matched ? { ...item, personalMatch: matched } : item,
      score: matched ? 10 : 0,
      idx,
    };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((s) => s.item);
}

/** Smart Plan builder: assembles a Morning -> Afternoon -> Evening day plan within the user's budget. */
export function buildSmartPlan(
  doc: HorizonEditionDocument,
  options: {
    budget?: number | null;
    scope?: HorizonScope | "all";
    preferIndoor?: boolean;
    interestKeywords?: string[];
  } = {},
): SmartPlanResult {
  const budget = typeof options.budget === "number" && Number.isFinite(options.budget) && options.budget >= 0
    ? options.budget
    : null;
  const preferIndoor = options.preferIndoor ?? doc.weather.recommendation === "indoor";

  let candidates = doc.items.filter((item) =>
    !options.scope || options.scope === "all" ? true : item.scope === options.scope,
  );
  if (options.interestKeywords?.length) {
    candidates = applyPersonalisation(candidates, options.interestKeywords);
  }

  const slots: Array<{ slot: "morning" | "afternoon" | "evening"; labelEn: string; labelAr: string }> = [
    { slot: "morning", labelEn: "Morning", labelAr: "الصباح" },
    { slot: "afternoon", labelEn: "Afternoon", labelAr: "بعد الظهر" },
    { slot: "evening", labelEn: "Evening", labelAr: "المساء" },
  ];

  const picked = new Set<string>();
  const stops: SmartPlanStop[] = [];
  let runningMin = 0;
  let runningMax = 0;

  for (const s of slots) {
    const remainingBudget = budget !== null ? Math.max(0, budget - runningMin) : null;
    const ranked = candidates
      .filter((item) => !picked.has(item.id))
      .filter((item) => remainingBudget === null || matchesBudgetFilter(item.costs, remainingBudget))
      .sort((a, b) => {
        const score = (x: HorizonItem) => {
          let pts = 0;
          if (x.bestTimeOfDay === s.slot) pts += 6;
          if (x.bestTimeOfDay === "anytime") pts += 2;
          if (preferIndoor && x.indoor) pts += 4;
          if (!preferIndoor && !x.indoor) pts += 2;
          if (x.personalMatch) pts += 3;
          const hasFood = stops.some((st) => st.item.category === "food");
          if (!hasFood && x.category === "food" && (s.slot === "evening" || s.slot === "morning")) pts += 3;
          return pts;
        };
        return score(b) - score(a);
      });

    const chosen = ranked[0];
    if (!chosen) continue;
    picked.add(chosen.id);
    runningMin += chosen.costs.totalMin;
    runningMax += chosen.costs.totalMax;
    stops.push({
      slot: s.slot,
      slotLabelEn: s.labelEn,
      slotLabelAr: s.labelAr,
      item: chosen,
    });
  }

  const currency = doc.city.currency;
  const totalLabelEn = formatEstimatedRange(runningMin, runningMax, currency, "en");
  const totalLabelAr = formatEstimatedRange(runningMin, runningMax, currency, "ar");

  const shareTextEn = [
    `Horizon Smart Plan · ${doc.city.cityEn} (${doc.date})`,
    `Weather: ${doc.weather.tempC}°C · ${doc.weather.summaryEn}`,
    ...stops.map((st) => `• ${st.slotLabelEn}: ${st.item.en.title} (${st.item.costs.labelEn})`),
    `Total: ${totalLabelEn}`,
  ].join("\n");

  const shareTextAr = [
    `خطة أفق الذكية · ${doc.city.cityAr} (${doc.date})`,
    `الطقس: ${doc.weather.tempC}°م · ${doc.weather.summaryAr}`,
    ...stops.map((st) => `• ${st.slotLabelAr}: ${st.item.ar.title} (${st.item.costs.labelAr})`),
    `الإجمالي: ${totalLabelAr}`,
  ].join("\n");

  return {
    cityKey: doc.city.cityKey,
    date: doc.date,
    currency,
    budget,
    stops,
    totalMin: runningMin,
    totalMax: runningMax,
    totalLabelEn,
    totalLabelAr,
    weatherNoteEn: doc.weather.tipEn,
    weatherNoteAr: doc.weather.tipAr,
    shareTextEn,
    shareTextAr,
    checkedAt: doc.checkedAt,
  };
}
