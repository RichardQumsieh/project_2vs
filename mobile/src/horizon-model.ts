/**
 * Pure models, filters, budget presets and share formatters for Horizon (أفق)
 * and Places search. Kept free of React Native imports so they are unit-tested.
 */

export type HorizonCategory = "events" | "activities" | "food" | "day_trip" | "free" | "culture";
export type HorizonScope = "city" | "country";
export type BestTimeOfDay = "morning" | "afternoon" | "evening" | "anytime";

export type PlaceCategory =
  | "all"
  | "restaurant"
  | "cafe"
  | "bar"
  | "coworking"
  | "events"
  | "gym"
  | "park"
  | "pharmacy"
  | "culture"
  | "shopping";

export const PLACE_CATEGORIES: readonly PlaceCategory[] = [
  "all",
  "restaurant",
  "cafe",
  "bar",
  "coworking",
  "events",
  "gym",
  "park",
  "pharmacy",
  "culture",
  "shopping",
];

export const HORIZON_CATEGORIES: readonly HorizonCategory[] = [
  "events",
  "activities",
  "food",
  "day_trip",
  "free",
  "culture",
];

export type CostRange = { min: number; max: number };

export type HorizonCostBreakdown = {
  currency: string;
  entry: CostRange | null;
  meal: CostRange | null;
  transport: CostRange | null;
  totalMin: number;
  totalMax: number;
  isFree: boolean;
  estimated: true;
  labelEn: string;
  labelAr: string;
  sourceUrl: string | null;
  sourceName: string | null;
};

export type HorizonWeather = {
  tempC: number;
  feelsLikeC: number;
  highC: number;
  lowC: number;
  windKmh: number;
  precipChance: number;
  weatherCode: number;
  condition: "clear" | "partly_cloudy" | "cloudy" | "rain" | "storm" | "hot" | "cold" | "windy";
  recommendation: "indoor" | "outdoor" | "mixed";
  bestTimeOfDay: BestTimeOfDay;
  summaryEn: string;
  summaryAr: string;
  tipEn: string;
  tipAr: string;
  fetchedAt: string;
};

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

export type HorizonEditionResponse = {
  date: string;
  cityKey: string;
  mode: "ai" | "sources";
  cached: boolean;
  personalised: boolean;
  generatedAt: string;
  document: {
    date: string;
    city: HorizonCity;
    weather: HorizonWeather;
    items: HorizonItem[];
    checkedAt: string;
  };
  savedIds: string[];
  cities: HorizonCity[];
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

export type PlaceResult = {
  id: string;
  name: string;
  category: PlaceCategory;
  categoryLabel: string;
  lat: number;
  lng: number;
  distanceMeters: number | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  menuUrl: string | null;
  openingHours: string | null;
  openNow: boolean | null;
  rating: number | null;
  ratingCount: number | null;
  priceLevel: number | null;
  priceHint: string | null;
  photoUrl?: string | null;
  photos?: string[];
  mapsUrl: string;
  source: "google" | "osm";
  sourceUrl: string | null;
};

export type PlacesSearchResponse = {
  provider: "google" | "osm";
  fallbackUsed: boolean;
  cached: boolean;
  center: { lat: number; lng: number } | null;
  areaLabel: string | null;
  areaNotFound?: boolean;
  places: PlaceResult[];
  fetchedAt: string;
};

export type GeocodeHit = {
  label: string;
  city: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
};

export type BudgetFilter = "any" | "free" | number;

export function budgetPresetsFor(currency: string): number[] {
  const c = currency.toUpperCase();
  if (c === "JOD" || c === "BHD" || c === "KWD" || c === "OMR") return [10, 25, 50];
  if (c === "AED" || c === "SAR" || c === "QAR") return [50, 150, 300];
  if (c === "EGP") return [300, 800, 1500];
  return [15, 35, 75];
}

export function formatDistance(meters: number | null, lang: "en" | "ar"): string | null {
  if (meters === null || !Number.isFinite(meters) || meters < 0) return null;
  if (meters < 1000) return lang === "ar" ? `${Math.round(meters)} م` : `${Math.round(meters)} m`;
  const km = (meters / 1000).toFixed(meters < 10_000 ? 1 : 0);
  return lang === "ar" ? `${km} كم` : `${km} km`;
}

export function formatCheckedTime(iso: string, lang: "en" | "ar"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleTimeString(lang === "ar" ? "ar" : "en", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso.slice(11, 16);
  }
}

export function filterHorizonItems(
  items: HorizonItem[],
  options: {
    scope: HorizonScope;
    category: HorizonCategory | "all" | "saved";
    budget: BudgetFilter;
    savedIds: ReadonlySet<string>;
  },
): HorizonItem[] {
  return items.filter((item) => {
    if (options.category === "saved") {
      if (!options.savedIds.has(item.id)) return false;
    } else {
      if (item.scope !== options.scope) return false;
      if (options.category !== "all" && item.category !== options.category) return false;
    }
    if (options.budget === "free") {
      return item.costs.isFree || (item.costs.entry?.max ?? 0) === 0;
    }
    if (typeof options.budget === "number") {
      return item.costs.totalMin <= options.budget;
    }
    return true;
  });
}

export function formatHorizonItemShareText(item: HorizonItem, lang: "en" | "ar"): string {
  const copy = lang === "ar" ? item.ar : item.en;
  const cost = lang === "ar" ? item.costs.labelAr : item.costs.labelEn;
  const lines = [
    `${copy.title} — ${copy.neighborhood}`,
    copy.summary,
    cost,
    item.phone ? `☎ ${item.phone}` : null,
    item.mapsUrl ? item.mapsUrl : null,
  ].filter(Boolean);
  return lines.join("\n");
}

export function formatPlaceShareText(place: PlaceResult, lang: "en" | "ar"): string {
  const lines = [
    `${place.name} (${place.categoryLabel})`,
    place.address,
    place.openingHours ? `${lang === "ar" ? "الأوقات" : "Hours"}: ${place.openingHours}` : null,
    place.phone ? `☎ ${place.phone}` : null,
    place.website ? place.website : null,
    place.mapsUrl,
  ].filter(Boolean);
  return lines.join("\n");
}

export type PlacesSortMode = "relevance" | "distance" | "rating";

/**
 * Builds platform-specific directions URLs pinned to the exact coordinates and
 * place label so every place opens its real location on Android, iOS, and web.
 */
export function buildDirectionsTargets(
  lat: number,
  lng: number,
  name?: string | null,
  platform: "android" | "ios" | "web" = "android",
): { primary: string; fallback: string } {
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  const label = (name ?? "").trim().replace(/[()]/g, "");
  const fallback = `https://www.google.com/maps/dir/?api=1&destination=${latStr},${lngStr}`;
  if (platform === "android") {
    const q = label ? `${latStr},${lngStr}(${encodeURIComponent(label)})` : `${latStr},${lngStr}`;
    return { primary: `geo:${latStr},${lngStr}?q=${q}`, fallback };
  }
  if (platform === "ios") {
    const params = new URLSearchParams({ daddr: `${latStr},${lngStr}` });
    if (label) params.set("q", label);
    return { primary: `http://maps.apple.com/?${params.toString()}`, fallback };
  }
  return { primary: fallback, fallback };
}

export function resolveMediaUrl(url: string | null | undefined, apiBase: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/")) return `${apiBase.replace(/\/$/, "")}${trimmed}`;
  return null;
}
