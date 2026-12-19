import {
  buildCostBreakdown,
  currencyForCountry,
  formatEstimatedRange,
  matchesBudgetFilter,
  type HorizonCostBreakdown as CostBreakdown,
} from "./horizon-costs.js";
import { classifyWeather, fetchHorizonWeather, type HorizonWeather as WeatherSnapshot } from "./horizon-weather.js";
import { buildDirectionsUrl, createPlacesService, type PlaceResult } from "./places-service.js";
import type { SearchItem as SearchResultItem } from "./sophia-search.js";

export type HorizonScope = "city" | "country";
export type HorizonCategory =
  | "food"
  | "culture"
  | "outdoors"
  | "events"
  | "hidden_gem"
  | "day_trip"
  | "wellness"
  | "nightlife";

export type HorizonNeeds = {
  mood?: "any" | "calm" | "lively" | "cozy" | "outdoors";
  social?: "any" | "solo" | "date" | "friends" | "meet_people";
  time?: "any" | "quick" | "half_day" | "explore";
  preference?: "any" | "halal" | "vegetarian" | "quiet_wifi" | "accessible";
  budget?: "any" | "free" | "budget" | "moderate";
};

export type BilingualText = {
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
  indoor: boolean;
  bestTimeOfDay: "morning" | "afternoon" | "evening" | "any";
  en: BilingualText;
  ar: BilingualText;
  costs: CostBreakdown;
  tags: string[];
  placeId?: string | null;
  googlePlaceId?: string | null;
  photoUrl?: string | null;
  photos?: string[];
  rating?: number | null;
  ratingCount?: number | null;
  openNow?: boolean | null;
  distanceMeters?: number | null;
  priceLevel?: number | null;
  whyForYou?: { en: string; ar: string } | null;
  firstStep?: { en: string; ar: string } | null;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  website: string | null;
  menuUrl: string | null;
  mapsUrl: string | null;
  openingHours: string | null;
  sourceUrl: string | null;
  sourceName: string | null;
  personalScore?: number;
  personalMatch?: string | null;
};

export type HorizonEditionDocument = {
  city: {
    key: string;
    nameEn: string;
    nameAr: string;
    countryCode: string;
    countryEn: string;
    countryAr: string;
    currency: string;
    lat: number;
    lng: number;
  };
  date: string;
  weather: WeatherSnapshot;
  briefEn: string;
  briefAr: string;
  items: HorizonItem[];
  sources: Array<{ title: string; url: string; domain: string }>;
};

export type StoredHorizonEdition = {
  cityKey: string;
  date: string;
  mode: "ai" | "sources";
  aiCalls: number;
  generatedAt: Date;
  document: HorizonEditionDocument;
};

export type HidePlaceReason = "not_for_me" | "visited_wont_return" | "too_far" | "other";

export type HiddenHorizonPlace = {
  placeKey: string;
  name: string;
  category: string | null;
  reason: HidePlaceReason;
  createdAt: string;
};

export function normalizePlaceKey(input: {
  googlePlaceId?: string | null;
  placeId?: string | null;
  id?: string | null;
  name?: string | null;
}): string {
  const g = input.googlePlaceId?.trim();
  if (g) return `g:${g}`.slice(0, 120);
  const p = input.placeId?.trim();
  if (p) return p.slice(0, 120);
  const id = input.id?.trim();
  if (id) return id.slice(0, 120);
  const name = (input.name ?? "").trim().toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "-").replace(/^-|-$/g, "");
  return `name:${name || "unknown"}`.slice(0, 120);
}

export function isPlaceHidden(
  candidate: {
    id?: string | null;
    placeId?: string | null;
    googlePlaceId?: string | null;
    name?: string | null;
    en?: { title?: string | null };
  },
  hidden: HiddenHorizonPlace[],
): boolean {
  if (!hidden.length) return false;
  const keys = new Set(hidden.map((h) => h.placeKey.toLowerCase()));
  const names = new Set(hidden.map((h) => h.name.trim().toLowerCase()).filter(Boolean));
  const candidateKeys = [
    candidate.googlePlaceId ? `g:${candidate.googlePlaceId.trim()}` : null,
    candidate.googlePlaceId?.trim() ?? null,
    candidate.placeId?.trim() ?? null,
    candidate.id?.trim() ?? null,
  ].filter((x): x is string => Boolean(x));
  for (const ck of candidateKeys) {
    if (keys.has(ck.toLowerCase())) return true;
  }
  const title = (candidate.name ?? candidate.en?.title ?? "").trim().toLowerCase();
  if (title && names.has(title)) return true;
  return false;
}

export type SavedHorizonItem = {
  itemId: string;
  cityKey: string;
  editionDate: string;
  item: HorizonItem;
  createdAt: string;
};

export type HorizonRepository = {
  findEdition: (cityKey: string, date: string) => Promise<StoredHorizonEdition | null>;
  saveEdition: (edition: StoredHorizonEdition) => Promise<void>;
  listSaved: (userId: string) => Promise<SavedHorizonItem[]>;
  saveItem: (
    userId: string,
    entry: { itemId: string; cityKey: string; editionDate: string; item: HorizonItem },
  ) => Promise<SavedHorizonItem>;
  deleteSaved: (userId: string, itemId: string) => Promise<boolean>;
  listHidden?: (userId: string) => Promise<HiddenHorizonPlace[]>;
  hidePlace?: (
    userId: string,
    entry: { placeKey: string; name: string; category?: string | null; reason: HidePlaceReason },
  ) => Promise<HiddenHorizonPlace>;
  unhidePlace?: (userId: string, placeKey: string) => Promise<boolean>;
};

export type HorizonModel = (input: {
  purpose: string;
  system: string;
  user: string;
  maxTokens: number;
}) => Promise<string>;

export type LiveSearchFn = (query: string) => Promise<SearchResultItem[]>;

export type HorizonDeps = {
  repo: HorizonRepository;
  model?: HorizonModel | null;
  liveSearch?: LiveSearchFn | null;
  placesService?: ReturnType<typeof createPlacesService>;
  weatherFetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => Date;
};

export type CityPreset = {
  key: string;
  nameEn: string;
  nameAr: string;
  countryCode: string;
  countryEn: string;
  countryAr: string;
  lat: number;
  lng: number;
};

export const KNOWN_CITIES: CityPreset[] = [
  { key: "amman-jo", nameEn: "Amman", nameAr: "عمّان", countryCode: "JO", countryEn: "Jordan", countryAr: "الأردن", lat: 31.9539, lng: 35.9106 },
  { key: "aqaba-jo", nameEn: "Aqaba", nameAr: "العقبة", countryCode: "JO", countryEn: "Jordan", countryAr: "الأردن", lat: 29.5321, lng: 35.0063 },
  { key: "irbid-jo", nameEn: "Irbid", nameAr: "إربد", countryCode: "JO", countryEn: "Jordan", countryAr: "الأردن", lat: 32.5568, lng: 35.8469 },
  { key: "dubai-ae", nameEn: "Dubai", nameAr: "دبي", countryCode: "AE", countryEn: "UAE", countryAr: "الإمارات", lat: 25.2048, lng: 55.2708 },
  { key: "riyadh-sa", nameEn: "Riyadh", nameAr: "الرياض", countryCode: "SA", countryEn: "Saudi Arabia", countryAr: "السعودية", lat: 24.7136, lng: 46.6753 },
  { key: "cairo-eg", nameEn: "Cairo", nameAr: "القاهرة", countryCode: "EG", countryEn: "Egypt", countryAr: "مصر", lat: 30.0444, lng: 31.2357 },
  { key: "beirut-lb", nameEn: "Beirut", nameAr: "بيروت", countryCode: "LB", countryEn: "Lebanon", countryAr: "لبنان", lat: 33.8938, lng: 35.5018 },
  { key: "doha-qa", nameEn: "Doha", nameAr: "الدوحة", countryCode: "QA", countryEn: "Qatar", countryAr: "قطر", lat: 25.2854, lng: 51.531 },
  { key: "london-gb", nameEn: "London", nameAr: "لندن", countryCode: "GB", countryEn: "United Kingdom", countryAr: "المملكة المتحدة", lat: 51.5072, lng: -0.1276 },
  { key: "paris-fr", nameEn: "Paris", nameAr: "باريس", countryCode: "FR", countryEn: "France", countryAr: "فرنسا", lat: 48.8566, lng: 2.3522 },
  { key: "new-york-us", nameEn: "New York", nameAr: "نيويورك", countryCode: "US", countryEn: "United States", countryAr: "الولايات المتحدة", lat: 40.7128, lng: -74.006 },
  { key: "istanbul-tr", nameEn: "Istanbul", nameAr: "إسطنبول", countryCode: "TR", countryEn: "Turkey", countryAr: "تركيا", lat: 41.0082, lng: 28.9784 },
];

export function serializeCity(city: CityPreset & { currency?: string }) {
  const currency = city.currency || currencyForCountry(city.countryCode);
  return {
    ...city,
    currency,
    cityKey: city.key,
    cityEn: city.nameEn,
    cityAr: city.nameAr,
  };
}

const EDITION_CACHE_VERSION = "v2";

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function resolveCity(input: { city?: string; lat?: number; lng?: number }): CityPreset {
  const raw = (input.city ?? "").trim().toLowerCase();
  if (raw) {
    const byKey = KNOWN_CITIES.find((c) => c.key === raw);
    if (byKey) return byKey;
    const byName = KNOWN_CITIES.find(
      (c) => raw.includes(c.nameEn.toLowerCase()) || raw.includes(c.nameAr) || c.nameEn.toLowerCase().includes(raw),
    );
    if (byName) return byName;
  }
  if (typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
    let closest = KNOWN_CITIES[0]!;
    let best = Number.POSITIVE_INFINITY;
    for (const c of KNOWN_CITIES) {
      const d = distanceKm(input.lat, input.lng, c.lat, c.lng);
      if (d < best) {
        best = d;
        closest = c;
      }
    }
    if (best <= 80) {
      // Keep the city's metadata & currency, but center around the user's real area
      const areaBucket = `${input.lat.toFixed(2)},${input.lng.toFixed(2)}`;
      const isCloseToCenter = best <= 4;
      return {
        ...closest,
        key: isCloseToCenter ? closest.key : `${closest.key}@${areaBucket}`,
        lat: input.lat,
        lng: input.lng,
      };
    }
    const label = raw || `${input.lat.toFixed(2)}, ${input.lng.toFixed(2)}`;
    return {
      key: `geo-${input.lat.toFixed(2)}-${input.lng.toFixed(2)}`,
      nameEn: label,
      nameAr: label,
      countryCode: "US",
      countryEn: "",
      countryAr: "",
      lat: input.lat,
      lng: input.lng,
    };
  }
  return KNOWN_CITIES[0]!;
}

export function dateKeyUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function slugId(prefix: string, title: string, idx: number): string {
  const clean = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
  return `${prefix}-${clean || idx}`;
}

function categoryFromPlace(place: PlaceResult): HorizonCategory {
  if (place.category === "park") return "outdoors";
  if (place.category === "culture") return "culture";
  if (place.category === "restaurant" || place.category === "cafe") return "food";
  if (place.category === "bar") return "nightlife";
  if (place.category === "shopping") return "hidden_gem";
  return "hidden_gem";
}

function estimateCostsForPlace(place: PlaceResult, currency: string): CostBreakdown {
  const sourceUrl = place.website ?? place.mapsUrl;
  const sourceName = place.source === "google" ? "Google Places" : "OpenStreetMap";
  if (place.category === "park") {
    return buildCostBreakdown({ currency, entry: { min: 0, max: 0 }, transport: { min: 2, max: 4 }, sourceUrl, sourceName });
  }
  const scale = currency === "JOD" ? 1 : currency === "USD" || currency === "EUR" || currency === "GBP" ? 1.5 : 4;
  const p = place.priceLevel;
  if (p === 0) {
    return buildCostBreakdown({ currency, entry: { min: 0, max: 0 }, transport: { min: Math.round(2 * scale), max: Math.round(4 * scale) }, sourceUrl, sourceName });
  }
  if (place.category === "cafe") {
    const mealMin = p && p >= 3 ? Math.round(6 * scale) : Math.round(3 * scale);
    const mealMax = p && p >= 3 ? Math.round(12 * scale) : Math.round(7 * scale);
    return buildCostBreakdown({ currency, meal: { min: mealMin, max: mealMax }, transport: { min: Math.round(2 * scale), max: Math.round(4 * scale) }, sourceUrl, sourceName });
  }
  if (place.category === "restaurant") {
    const factor = p === 1 ? 0.7 : p === 3 ? 1.8 : p === 4 ? 2.8 : 1;
    return buildCostBreakdown({
      currency,
      meal: { min: Math.max(2, Math.round(6 * scale * factor)), max: Math.max(4, Math.round(14 * scale * factor)) },
      transport: { min: Math.round(2 * scale), max: Math.round(4 * scale) },
      sourceUrl,
      sourceName,
    });
  }
  if (place.category === "culture") {
    return buildCostBreakdown({
      currency,
      entry: { min: Math.round(1 * scale), max: Math.round(5 * scale) },
      transport: { min: Math.round(2 * scale), max: Math.round(4 * scale) },
      sourceUrl,
      sourceName,
    });
  }
  return buildCostBreakdown({
    currency,
    entry: { min: 0, max: Math.round(3 * scale) },
    meal: { min: Math.round(4 * scale), max: Math.round(10 * scale) },
    transport: { min: Math.round(2 * scale), max: Math.round(4 * scale) },
    sourceUrl,
    sourceName,
  });
}

function defaultFirstStep(place: PlaceResult, category: HorizonCategory): { en: string; ar: string } {
  if (category === "outdoors") {
    return {
      en: "Start with a 15-minute slow walk — no agenda, just fresh air.",
      ar: "ابدأ بمشي هادئ لمدة ١٥ دقيقة — بلا التزامات، فقط هواء نقي.",
    };
  }
  if (place.category === "cafe") {
    return {
      en: "Grab a warm drink and sit for 20 minutes — bring headphones or a book.",
      ar: "اطلب مشروباً دافئاً واجلس ٢٠ دقيقة بهدوء — مع كتاب أو سماعات.",
    };
  }
  if (category === "culture") {
    return {
      en: "Drop in for one quiet gallery loop and take a breath from screens.",
      ar: "زيارة قصيرة هادئة لاستكشاف المكان والابتعاد قليلاً عن الشاشات.",
    };
  }
  return {
    en: "Pick a simple dish or snack and give yourself an unhurried break.",
    ar: "اختر طبقاً بسيطاً وامنح نفسك استراحة هادئة بلا استعجال.",
  };
}

function itemFromRealPlace(place: PlaceResult, city: CityPreset, weather: WeatherSnapshot, currency: string, idx: number): HorizonItem {
  const category = categoryFromPlace(place);
  const indoor = category !== "outdoors";
  const weatherNoteEn = indoor
    ? weather.recommendation === "indoor" ? "Good indoor pick for today's weather" : "Comfortable indoor stop"
    : weather.recommendation === "outdoor" ? "Great weather to be outside" : "Best during mild hours";
  const weatherNoteAr = indoor
    ? weather.recommendation === "indoor" ? "خيار داخلي مناسب لطقس اليوم" : "مكان داخلي مريح"
    : weather.recommendation === "outdoor" ? "طقس مناسب للخروج" : "أفضل في الساعات المعتدلة";

  const bestTimeOfDay: HorizonItem["bestTimeOfDay"] =
    category === "nightlife" ? "evening" : category === "outdoors" ? (weather.bestTimeOfDay === "anytime" ? "any" : weather.bestTimeOfDay) : place.category === "cafe" ? "morning" : "afternoon";

  const distLabelEn = place.distanceMeters != null
    ? place.distanceMeters < 1000
      ? `${place.distanceMeters} m away`
      : `${(place.distanceMeters / 1000).toFixed(1)} km away`
    : city.nameEn;
  const distLabelAr = place.distanceMeters != null
    ? place.distanceMeters < 1000
      ? `على بُعد ${place.distanceMeters} م`
      : `على بُعد ${(place.distanceMeters / 1000).toFixed(1)} كم`
    : city.nameAr;

  const mapsUrl = buildDirectionsUrl(place.lat, place.lng, {
    name: place.name,
    address: place.address,
    googlePlaceId: place.googlePlaceId,
  });

  const tags = [
    category,
    place.category,
    indoor ? "indoor" : "outdoor",
    ...(place.priceLevel != null && place.priceLevel <= 1 ? ["budget"] : []),
    ...(place.openNow === true ? ["open_now"] : []),
  ];

  return {
    id: slugId("place", place.name, idx),
    scope: "city",
    category,
    indoor,
    bestTimeOfDay,
    en: {
      title: place.name,
      summary: place.address ?? `${place.category} · ${distLabelEn}`,
      whyToday: place.openNow === true ? `Open now · ${distLabelEn} · ${weatherNoteEn}.` : `${distLabelEn} · ${weatherNoteEn}.`,
      neighborhood: place.address ?? city.nameEn,
      weatherNote: weatherNoteEn,
    },
    ar: {
      title: place.name,
      summary: place.address ?? `${distLabelAr}`,
      whyToday: place.openNow === true ? `مفتوح الآن · ${distLabelAr} · ${weatherNoteAr}.` : `${distLabelAr} · ${weatherNoteAr}.`,
      neighborhood: place.address ?? city.nameAr,
      weatherNote: weatherNoteAr,
    },
    costs: estimateCostsForPlace(place, currency),
    tags,
    placeId: place.id,
    googlePlaceId: place.googlePlaceId,
    photoUrl: place.photoUrl,
    photos: place.photos,
    rating: place.rating,
    ratingCount: place.ratingCount,
    openNow: place.openNow,
    distanceMeters: place.distanceMeters,
    priceLevel: place.priceLevel,
    whyForYou: {
      en: place.openNow === true
        ? `Real nearby spot (${distLabelEn}) that's open right now.`
        : `Real nearby spot (${distLabelEn}) suited for today's weather.`,
      ar: place.openNow === true
        ? `مكان حقيقي قريب (${distLabelAr}) ومفتوح الآن.`
        : `مكان حقيقي قريب (${distLabelAr}) ومناسب لطقس اليوم.`,
    },
    firstStep: defaultFirstStep(place, category),
    lat: place.lat,
    lng: place.lng,
    phone: place.phone,
    website: place.website,
    menuUrl: place.menuUrl,
    mapsUrl,
    openingHours: place.openingHours,
    sourceUrl: place.website ?? mapsUrl,
    sourceName: place.source === "google" ? "Google Places" : "OpenStreetMap",
  };
}

function buildFallbackEdition(
  city: CityPreset,
  date: string,
  weather: WeatherSnapshot,
  places: PlaceResult[],
): HorizonEditionDocument {
  const currency = currencyForCountry(city.countryCode);
  const items: HorizonItem[] = places.slice(0, 12).map((p, i) => itemFromRealPlace(p, city, weather, currency, i));

  const briefEn =
    weather.recommendation === "indoor"
      ? `${Math.round(weather.tempC)}°C in ${city.nameEn} (${weather.summaryEn.toLowerCase()}). Real nearby indoor spots picked for comfort and budget.`
      : `${Math.round(weather.tempC)}°C in ${city.nameEn} (${weather.summaryEn.toLowerCase()}). Real nearby places worth stepping out for today.`;
  const briefAr =
    weather.recommendation === "indoor"
      ? `${Math.round(weather.tempC)}°م في ${city.nameAr} (${weather.summaryAr}). أماكن حقيقية قريبة ومناسبة لطقس اليوم وميزانيتك.`
      : `${Math.round(weather.tempC)}°م في ${city.nameAr} (${weather.summaryAr}). أماكن حقيقية قريبة تستحق الخروج إليها اليوم.`;

  return {
    city: { ...city, currency },
    date,
    weather,
    briefEn,
    briefAr,
    items,
    sources: [],
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const VALID_CATEGORIES = new Set<HorizonCategory>([
  "food", "culture", "outdoors", "events", "hidden_gem", "day_trip", "wellness", "nightlife",
]);

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" && v.trim() ? v.trim() : fallback;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function findMatchingPlace(
  raw: Record<string, unknown>,
  enTitle: string,
  places: PlaceResult[],
): PlaceResult | undefined {
  const pid = str(raw.placeId);
  if (pid) {
    const byId = places.find((p) => p.id === pid || p.googlePlaceId === pid);
    if (byId) return byId;
  }
  const needle = enTitle.toLowerCase().trim();
  if (!needle) return undefined;
  return places.find((p) => {
    const pn = p.name.toLowerCase().trim();
    return pn === needle || pn.includes(needle) || needle.includes(pn);
  });
}

function normalizeAiItems(
  rawItems: unknown,
  city: CityPreset,
  weather: WeatherSnapshot,
  places: PlaceResult[],
): HorizonItem[] {
  if (!Array.isArray(rawItems)) return [];
  const currency = currencyForCountry(city.countryCode);
  // When we have a rich pool of real places (>= 4), strictly ground EVERY item in a real place
  // so the AI can never invent fake venues.
  const strictGrounding = places.length >= 4;
  const usedPlaceIds = new Set<string>();
  const out: HorizonItem[] = [];

  for (let i = 0; i < rawItems.length && out.length < 14; i += 1) {
    const raw = rawItems[i];
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const enObj = (r.en && typeof r.en === "object" ? r.en : {}) as Record<string, unknown>;
    const arObj = (r.ar && typeof r.ar === "object" ? r.ar : {}) as Record<string, unknown>;
    const enTitle = str(enObj.title);
    if (!enTitle) continue;

    const matchedPlace = findMatchingPlace(r, enTitle, places);
    if (strictGrounding && !matchedPlace) continue;
    if (matchedPlace && usedPlaceIds.has(matchedPlace.id)) continue;
    if (matchedPlace) usedPlaceIds.add(matchedPlace.id);

    const scope: HorizonScope = r.scope === "country" && !matchedPlace ? "country" : "city";
    const catRaw = str(r.category, matchedPlace ? categoryFromPlace(matchedPlace) : "hidden_gem") as HorizonCategory;
    const category: HorizonCategory = VALID_CATEGORIES.has(catRaw) ? catRaw : "hidden_gem";
    const indoor = typeof r.indoor === "boolean" ? r.indoor : category !== "outdoors";
    const bestTimeRaw = str(r.bestTimeOfDay, "any");
    const bestTimeOfDay = (["morning", "afternoon", "evening", "any"].includes(bestTimeRaw)
      ? bestTimeRaw
      : "any") as HorizonItem["bestTimeOfDay"];

    const costsObj = (r.costs && typeof r.costs === "object" ? r.costs : {}) as Record<string, unknown>;
    const readRange = (v: unknown) => {
      if (!v || typeof v !== "object") return null;
      const o = v as Record<string, unknown>;
      const min = num(o.min);
      const max = num(o.max);
      return min !== null || max !== null ? { min: min ?? max ?? 0, max: max ?? min ?? 0 } : null;
    };

    const sourceUrl = str(r.sourceUrl) || matchedPlace?.website || null;
    const sourceName = str(r.sourceName) || (matchedPlace ? (matchedPlace.source === "google" ? "Google Places" : "OpenStreetMap") : null);

    const hasAiCost = readRange(costsObj.entry) || readRange(costsObj.meal) || readRange(costsObj.transport);
    const costs = hasAiCost
      ? buildCostBreakdown({
          currency,
          entry: readRange(costsObj.entry),
          meal: readRange(costsObj.meal),
          transport: readRange(costsObj.transport),
          sourceUrl,
          sourceName,
        })
      : matchedPlace
        ? estimateCostsForPlace(matchedPlace, currency)
        : buildCostBreakdown({ currency, sourceUrl, sourceName });

    const lat = matchedPlace?.lat ?? num(r.lat);
    const lng = matchedPlace?.lng ?? num(r.lng);
    const displayName = matchedPlace?.name ?? enTitle;
    const mapsUrl = lat !== null && lng !== null
      ? buildDirectionsUrl(lat, lng, {
          name: displayName,
          address: matchedPlace?.address ?? str(enObj.neighborhood) ?? null,
          googlePlaceId: matchedPlace?.googlePlaceId ?? null,
        })
      : null;

    const tags = Array.isArray(r.tags)
      ? r.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.toLowerCase()).slice(0, 8)
      : [category];

    const whyForYouEn = str(enObj.whyForYou) || str(enObj.whyToday);
    const whyForYouAr = str(arObj.whyForYou) || str(arObj.whyToday) || whyForYouEn;
    const firstStepEn = str(enObj.firstStep) || (matchedPlace ? defaultFirstStep(matchedPlace, category).en : "Step out for 20 minutes — no pressure.");
    const firstStepAr = str(arObj.firstStep) || (matchedPlace ? defaultFirstStep(matchedPlace, category).ar : "خطوة صغيرة: اخرج لـ ٢٠ دقيقة بلا أي ضغط.");

    out.push({
      id: slugId(scope, displayName, i),
      scope,
      category,
      indoor,
      bestTimeOfDay,
      en: {
        title: displayName,
        summary: str(enObj.summary, matchedPlace?.address ?? enTitle),
        whyToday: str(enObj.whyToday, weather.summaryEn),
        neighborhood: str(enObj.neighborhood, matchedPlace?.address ?? city.nameEn),
        weatherNote: str(enObj.weatherNote, indoor ? "Indoor" : "Outdoor"),
      },
      ar: {
        title: str(arObj.title, displayName),
        summary: str(arObj.summary, str(enObj.summary, displayName)),
        whyToday: str(arObj.whyToday, weather.summaryAr),
        neighborhood: str(arObj.neighborhood, city.nameAr),
        weatherNote: str(arObj.weatherNote, indoor ? "داخلي" : "خارجي"),
      },
      costs,
      tags,
      placeId: matchedPlace?.id ?? null,
      googlePlaceId: matchedPlace?.googlePlaceId ?? null,
      photoUrl: matchedPlace?.photoUrl ?? null,
      photos: matchedPlace?.photos ?? [],
      rating: matchedPlace?.rating ?? null,
      ratingCount: matchedPlace?.ratingCount ?? null,
      openNow: matchedPlace?.openNow ?? null,
      distanceMeters: matchedPlace?.distanceMeters ?? null,
      priceLevel: matchedPlace?.priceLevel ?? null,
      whyForYou: whyForYouEn ? { en: whyForYouEn, ar: whyForYouAr } : null,
      firstStep: { en: firstStepEn, ar: firstStepAr },
      lat,
      lng,
      phone: matchedPlace?.phone ?? (str(r.phone) || null),
      website: matchedPlace?.website ?? (str(r.website) || null),
      menuUrl: matchedPlace?.menuUrl ?? (str(r.menuUrl) || null),
      mapsUrl,
      openingHours: matchedPlace?.openingHours ?? (str(r.openingHours) || null),
      sourceUrl: sourceUrl ?? mapsUrl,
      sourceName,
    });
  }

  // Backfill remaining slots from verified real places so Today always has rich, grounded picks with photos
  if (places.length > 0 && out.length < Math.min(10, places.length)) {
    for (let i = 0; i < places.length && out.length < 10; i += 1) {
      const p = places[i]!;
      if (usedPlaceIds.has(p.id)) continue;
      usedPlaceIds.add(p.id);
      out.push(itemFromRealPlace(p, city, weather, currency, out.length));
    }
  }

  return out;
}

async function fetchNearbyVerifiedPlaces(
  placesService: ReturnType<typeof createPlacesService>,
  city: CityPreset,
  publicOrigin?: string | null,
): Promise<PlaceResult[]> {
  // Fetch a diverse mix of real nearby places (cafes, food, parks, culture) in parallel
  const [general, cafes, parks, culture] = await Promise.all([
    placesService.search({ lat: city.lat, lng: city.lng, category: "all", radiusMeters: 5500, limit: 10, publicOrigin }).catch(() => ({ places: [] as PlaceResult[] })),
    placesService.search({ lat: city.lat, lng: city.lng, category: "cafe", radiusMeters: 5500, limit: 6, publicOrigin }).catch(() => ({ places: [] as PlaceResult[] })),
    placesService.search({ lat: city.lat, lng: city.lng, category: "park", radiusMeters: 7000, limit: 4, publicOrigin }).catch(() => ({ places: [] as PlaceResult[] })),
    placesService.search({ lat: city.lat, lng: city.lng, category: "culture", radiusMeters: 7000, limit: 4, publicOrigin }).catch(() => ({ places: [] as PlaceResult[] })),
  ]);

  const merged: PlaceResult[] = [];
  const seen = new Set<string>();
  const addPool = (pool: PlaceResult[]) => {
    for (const p of pool) {
      const key = p.googlePlaceId ?? `${p.name.toLowerCase()}:${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(p);
    }
  };
  addPool(general.places);
  addPool(cafes.places);
  addPool(culture.places);
  addPool(parks.places);

  // Prefer places with real photos & higher ratings first
  merged.sort((a, b) => {
    const photoDiff = (b.photoUrl ? 1 : 0) - (a.photoUrl ? 1 : 0);
    if (photoDiff !== 0) return photoDiff;
    const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
    if (Math.abs(ratingDiff) > 0.2) return ratingDiff;
    return (a.distanceMeters ?? 99999) - (b.distanceMeters ?? 99999);
  });

  return merged.slice(0, 22);
}

/**
 * Returns today's Horizon edition for a city/area, generating and caching it once per day.
 */
export async function ensureHorizonEdition(
  deps: HorizonDeps,
  input: { city?: string; lat?: number; lng?: number; forceRefresh?: boolean; publicOrigin?: string | null },
): Promise<{ edition: StoredHorizonEdition; cached: boolean }> {
  const placesService = deps.placesService ?? createPlacesService();
  let city = resolveCity(input);
  if (
    typeof input.lat === "number" &&
    typeof input.lng === "number" &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lng) &&
    city.key.startsWith("geo-") &&
    placesService.reverseGeocode
  ) {
    const rev = await placesService.reverseGeocode(input.lat, input.lng, "en").catch(() => null);
    if (rev?.city) {
      const slug = rev.city.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "local";
      const cc = (rev.countryCode || "US").toUpperCase();
      city = {
        key: `${slug}-${cc.toLowerCase()}`,
        nameEn: rev.city,
        nameAr: rev.city,
        countryCode: cc,
        countryEn: rev.country || "",
        countryAr: rev.country || "",
        lat: input.lat,
        lng: input.lng,
      };
    }
  }
  const date = dateKeyUtc(deps.now?.() ?? new Date());
  const cacheCityKey = `${EDITION_CACHE_VERSION}:${city.key}`;

  if (!input.forceRefresh) {
    const existing = await deps.repo.findEdition(cacheCityKey, date);
    if (existing) return { edition: existing, cached: true };
  }

  const [weatherRaw, verifiedPlaces, liveItems] = await Promise.all([
    fetchHorizonWeather(city.lat, city.lng, { fetchImpl: deps.weatherFetch }),
    fetchNearbyVerifiedPlaces(placesService, city, input.publicOrigin),
    deps.liveSearch
      ? deps.liveSearch(`things to do in ${city.nameEn} ${city.countryEn} today events cafes parks`).catch(() => [])
      : Promise.resolve([] as SearchResultItem[]),
  ]);

  const weather = weatherRaw ?? classifyWeather({
    tempC: 22,
    feelsLikeC: 22,
    highC: 25,
    lowC: 15,
    windKmh: 10,
    precipChance: 10,
    weatherCode: 1,
  });

  const currency = currencyForCountry(city.countryCode);
  let mode: "ai" | "sources" = "sources";
  let aiCalls = 0;
  let document: HorizonEditionDocument | null = null;

  if (deps.model) {
    try {
      const system = [
        "You are Sophia Horizon, a warm, practical city companion that helps people actually get out the door today.",
        "Return ONLY valid JSON matching the exact schema requested.",
        "CRITICAL GROUNDING RULE: When verifiedPlaces are provided, EVERY item MUST use an exact placeId and exact place name from verifiedPlaces — NEVER invent fictional venues.",
        "Be price-aware (include free and budget-friendly options alongside moderate ones), weather-aware, and include a one-line 'whyForYou' and an easy 'firstStep' action for every item.",
        "All costs are estimates in local currency. Provide crisp bilingual English (en) and natural Modern Standard Arabic (ar).",
        "Never mention religious holidays or fasting.",
      ].join(" ");

      const userPayload = JSON.stringify({
        date,
        city: { nameEn: city.nameEn, nameAr: city.nameAr, countryEn: city.countryEn, currency },
        weather: {
          tempC: weather.tempC,
          highC: weather.highC,
          lowC: weather.lowC,
          condition: weather.condition,
          recommendation: weather.recommendation,
          bestTimeOfDay: weather.bestTimeOfDay,
        },
        verifiedPlaces: verifiedPlaces.map((p: PlaceResult) => ({
          placeId: p.id,
          name: p.name,
          category: p.category,
          address: p.address,
          priceLevel: p.priceLevel,
          rating: p.rating,
          openNow: p.openNow,
          distanceMeters: p.distanceMeters,
        })),
        liveWebSnippets: liveItems.slice(0, 6).map((s: SearchResultItem) => ({ title: s.title, url: s.url, snippet: s.snippet.slice(0, 180) })),
        outputSchema: {
          briefEn: "1-2 sentences setting the tone for today based on weather and nearby options",
          briefAr: "Arabic equivalent",
          items: [
            {
              placeId: "exact placeId from verifiedPlaces",
              scope: "city",
              category: "food|culture|outdoors|events|hidden_gem|wellness|nightlife",
              indoor: true,
              bestTimeOfDay: "morning|afternoon|evening|any",
              en: {
                title: "exact place name",
                summary: "1 crisp sentence",
                whyToday: "weather + timing fit",
                whyForYou: "1 warm line on who/what mood this fits best",
                firstStep: "1 tiny low-pressure action to start",
                neighborhood: "area",
                weatherNote: "short weather fit label",
              },
              ar: {
                title: "Arabic title",
                summary: "Arabic summary",
                whyToday: "Arabic why today",
                whyForYou: "Arabic why for you",
                firstStep: "Arabic first step",
                neighborhood: "Arabic area",
                weatherNote: "Arabic weather fit",
              },
              costs: { entry: { min: 0, max: 0 }, meal: { min: 3, max: 7 }, transport: { min: 2, max: 4 } },
              tags: ["calm", "solo", "budget", "coffee", "indoor"],
            },
          ],
        },
        instructions: "Curate 8 to 12 real verifiedPlaces with diverse moods (calm, cozy, lively, outdoors), social fits (solo, friends, date), and prices (free/budget/moderate).",
      });

      aiCalls += 1;
      const raw = await deps.model({ purpose: "horizon:daily-edition", system, user: userPayload, maxTokens: 3200 });
      const parsed = extractJsonObject(raw);
      const items = parsed ? normalizeAiItems(parsed.items, city, weather, verifiedPlaces) : [];
      if (items.length >= 3) {
        mode = "ai";
        document = {
          city: { ...city, currency },
          date,
          weather,
          briefEn: str(parsed?.briefEn, `${Math.round(weather.tempC)}°C in ${city.nameEn} — curated real places around you.`),
          briefAr: str(parsed?.briefAr, `${Math.round(weather.tempC)}°م في ${city.nameAr} — أماكن حقيقية مختارة حولك اليوم.`),
          items,
          sources: liveItems.slice(0, 6).map((s: SearchResultItem) => ({ title: s.title, url: s.url, domain: s.source })),
        };
      }
    } catch {
      // Fall back to grounded verified places edition below
    }
  }

  if (!document) {
    document = buildFallbackEdition(city, date, weather, verifiedPlaces);
  }

  const stored: StoredHorizonEdition = {
    cityKey: cacheCityKey,
    date,
    mode,
    aiCalls,
    generatedAt: deps.now?.() ?? new Date(),
    document,
  };
  await deps.repo.saveEdition(stored);

  return { edition: stored, cached: false };
}

/**
 * Scores & tailors items on the 5 Core Experience (CX) Needs + allowed Sophia memory interests:
 * 1. Budget/price, 2. Mood/energy, 3. Social context, 4. Time/distance, 5. Preferences/dietary.
 */
export function applyPersonalisation(
  items: HorizonItem[],
  interestKeywords: string[],
  needs?: HorizonNeeds,
  hiddenPlaces?: HiddenHorizonPlace[],
): HorizonItem[] {
  const visibleItems = hiddenPlaces?.length ? items.filter((it) => !isPlaceHidden(it, hiddenPlaces)) : items;
  const dislikedCategories = new Map<string, number>();
  for (const h of hiddenPlaces ?? []) {
    if (h.reason === "not_for_me" && h.category) {
      const c = h.category.toLowerCase();
      dislikedCategories.set(c, (dislikedCategories.get(c) ?? 0) + 1);
    }
  }
  const needles = interestKeywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 3);
  const hasNeeds = Boolean(
    needs &&
      ((needs.mood && needs.mood !== "any") ||
        (needs.social && needs.social !== "any") ||
        (needs.time && needs.time !== "any") ||
        (needs.preference && needs.preference !== "any") ||
        (needs.budget && needs.budget !== "any")),
  );

  if (needles.length === 0 && !hasNeeds && dislikedCategories.size === 0) return visibleItems;

  return visibleItems
    .map((item) => {
      const hay = `${item.en.title} ${item.en.summary} ${item.category} ${item.tags.join(" ")}`.toLowerCase();
      let score = 0;
      const dislikedCount = dislikedCategories.get(item.category.toLowerCase()) ?? 0;
      if (dislikedCount > 0) score -= Math.min(3, dislikedCount * 1.5);
      const reasonsEn: string[] = [];
      const reasonsAr: string[] = [];

      // 1. Memory interests
      let matchedKeyword: string | null = null;
      for (const n of needles) {
        if (hay.includes(n)) {
          score += 2;
          if (!matchedKeyword) matchedKeyword = n;
          if (reasonsEn.length === 0) {
            reasonsEn.push(`matches your interest in ${n}`);
            reasonsAr.push(`يناسب اهتمامك بـ ${n}`);
          }
        }
      }

      // 2. Budget CX need
      if (needs?.budget === "free") {
        if (item.costs.isFree || item.costs.totalMin === 0) {
          score += 4;
          reasonsEn.push("free entry");
          reasonsAr.push("دخول مجاني");
        } else {
          score -= 2;
        }
      } else if (needs?.budget === "budget") {
        if (item.costs.totalMin <= 8 || item.priceLevel === 1) {
          score += 3;
          reasonsEn.push("easy on the wallet");
          reasonsAr.push("سعر اقتصادي");
        }
      } else if (needs?.budget === "moderate") {
        if (item.costs.totalMin <= 20) score += 2;
      }

      // 3. Mood / energy CX need
      if (needs?.mood === "calm" || needs?.mood === "cozy") {
        if (item.category === "culture" || item.tags.includes("cafe") || item.tags.includes("calm") || item.indoor) {
          score += 3;
          reasonsEn.push(needs.mood === "calm" ? "calm pace" : "cozy atmosphere");
          reasonsAr.push(needs.mood === "calm" ? "أجواء هادئة" : "أجواء دافئة ومريحة");
        }
      } else if (needs?.mood === "lively") {
        if (item.category === "nightlife" || item.category === "events" || item.category === "food") {
          score += 3;
          reasonsEn.push("lively energy");
          reasonsAr.push("طاقة وحيوية");
        }
      } else if (needs?.mood === "outdoors") {
        if (!item.indoor || item.category === "outdoors") {
          score += 4;
          reasonsEn.push("fresh air outdoors");
          reasonsAr.push("هواء نقي في الخارج");
        }
      }

      // 4. Social CX need
      if (needs?.social === "solo") {
        if (item.tags.includes("cafe") || item.category === "culture" || item.category === "outdoors") {
          score += 3;
          reasonsEn.push("comfortable solo");
          reasonsAr.push("مريح للذهاب بمفردك");
        }
      } else if (needs?.social === "friends" || needs?.social === "meet_people") {
        if (item.category === "food" || item.category === "events" || item.category === "nightlife" || item.tags.includes("cafe")) {
          score += 3;
          reasonsEn.push(needs.social === "meet_people" ? "social setting" : "great with friends");
          reasonsAr.push(needs.social === "meet_people" ? "أجواء اجتماعية" : "ممتاز مع الأصدقاء");
        }
      } else if (needs?.social === "date") {
        if (item.category === "food" || item.category === "culture" || item.tags.includes("cafe")) {
          score += 3;
          reasonsEn.push("nice setting for two");
          reasonsAr.push("أجواء جميلة لشخصين");
        }
      }

      // 5. Time / distance CX need
      if (needs?.time === "quick") {
        if ((item.distanceMeters ?? 9999) <= 2500) {
          score += 4;
          reasonsEn.push("close by for a quick stop");
          reasonsAr.push("قريب جداً لزيارة سريعة");
        }
      } else if (needs?.time === "half_day") {
        if (item.category === "culture" || item.category === "outdoors" || item.category === "food") score += 2;
      }

      // 6. Preferences / dietary / accessibility CX need
      if (needs?.preference && needs.preference !== "any") {
        if (needs.preference === "quiet_wifi" && (item.tags.includes("cafe") || item.indoor)) {
          score += 3;
          reasonsEn.push("good spot to sit with Wi-Fi");
          reasonsAr.push("مكان هادئ للجلوس والعمل");
        } else if (needs.preference === "halal" && (item.category === "food" || item.tags.includes("halal"))) {
          score += 2;
          reasonsEn.push("halal-friendly dining");
          reasonsAr.push("خيارات حلال");
        } else if (needs.preference === "vegetarian" && (hay.includes("veg") || item.category === "food" || item.tags.includes("cafe"))) {
          score += 2;
          reasonsEn.push("vegetarian-friendly");
          reasonsAr.push("خيارات نباتية");
        } else if (needs.preference === "accessible" && item.indoor) {
          score += 2;
          reasonsEn.push("easy indoor access");
          reasonsAr.push("وصول ميسّر");
        }
      }

      const whyForYou =
        reasonsEn.length > 0
          ? {
              en: `Picked for you: ${reasonsEn.slice(0, 2).join(" · ")}.`,
              ar: `مختار لك: ${reasonsAr.slice(0, 2).join(" · ")}.`,
            }
          : item.whyForYou ?? null;

      return { ...item, personalScore: score, personalMatch: matchedKeyword, whyForYou };
    })
    .sort((a, b) => (b.personalScore ?? 0) - (a.personalScore ?? 0));
}

export type SmartPlanSlot = {
  slot: "morning" | "afternoon" | "evening";
  item: HorizonItem;
};

export type SmartPlanResult = {
  stops: SmartPlanSlot[];
  slots: SmartPlanSlot[];
  totalMin: number;
  totalMax: number;
  totalLabelEn: string;
  totalLabelAr: string;
  currency: string;
  weatherSummaryEn: string;
  weatherSummaryAr: string;
};

/**
 * Builds a weather- and budget-aware 3-slot day plan from the current edition.
 */
export function buildSmartPlan(
  doc: HorizonEditionDocument,
  options: { budget?: number | null; scope?: "all" | "city" | "country"; preferIndoor?: boolean; interestKeywords?: string[] },
): SmartPlanResult {
  const wantIndoor = options.preferIndoor ?? doc.weather.recommendation === "indoor";
  const items = options.interestKeywords?.length ? applyPersonalisation(doc.items, options.interestKeywords) : doc.items;
  const pool = items.filter((item) => {
    if (options.scope && options.scope !== "all" && item.scope !== options.scope) return false;
    return true;
  });

  const ranked = [...pool].sort((a, b) => {
    const scoreA = (a.indoor === wantIndoor ? 3 : 0) + (a.personalScore ?? 0) - a.costs.totalMin * 0.05;
    const scoreB = (b.indoor === wantIndoor ? 3 : 0) + (b.personalScore ?? 0) - b.costs.totalMin * 0.05;
    return scoreB - scoreA;
  });

  const used = new Set<string>();
  const slots: SmartPlanSlot[] = [];
  let runningMin = 0;
  let runningMax = 0;

  for (const slot of ["morning", "afternoon", "evening"] as const) {
    const remainingBudget =
      typeof options.budget === "number" && options.budget >= 0 ? Math.max(0, options.budget - runningMin) : null;
    const candidate =
      ranked.find((item) => {
        if (used.has(item.id)) return false;
        if (remainingBudget !== null && !matchesBudgetFilter(item.costs, remainingBudget)) return false;
        return item.bestTimeOfDay === slot || item.bestTimeOfDay === "any";
      }) ??
      ranked.find((item) => {
        if (used.has(item.id)) return false;
        if (remainingBudget !== null && !matchesBudgetFilter(item.costs, remainingBudget)) return false;
        return true;
      });

    if (candidate) {
      used.add(candidate.id);
      runningMin += candidate.costs.totalMin;
      runningMax += candidate.costs.totalMax;
      slots.push({ slot, item: candidate });
    }
  }

  return {
    stops: slots,
    slots,
    totalMin: runningMin,
    totalMax: runningMax,
    totalLabelEn: formatEstimatedRange(runningMin, runningMax, doc.city.currency, "en"),
    totalLabelAr: formatEstimatedRange(runningMin, runningMax, doc.city.currency, "ar"),
    currency: doc.city.currency,
    weatherSummaryEn: doc.weather.summaryEn,
    weatherSummaryAr: doc.weather.summaryAr,
  };
}
