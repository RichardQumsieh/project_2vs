/**
 * Places search near the user or a chosen area worldwide.
 *
 * Provider strategy:
 * - Default (free, keyless): OpenStreetMap Overpass API (with multi-mirror failover) for
 *   nearby POIs, Photon (with Nominatim fallback) for worldwide geocoding & POI fallback,
 *   and Wikimedia Commons / Wikidata / Wikipedia for keyless place photos.
 * - Optional upgrade: when GOOGLE_PLACES_API_KEY is configured, uses Google Places API (New)
 *   for richer metadata (ratings, opening hours, phone, price level, proxied photos),
 *   automatically falling back to OSM if Google fails or is rate-limited.
 * - Server-side TTL caching and polite per-host throttling protect upstream usage policies.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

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

export type PlacesSortMode = "relevance" | "distance" | "rating";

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
  photoUrl: string | null;
  photos: string[];
  mapsUrl: string;
  source: "google" | "osm";
  sourceUrl: string | null;
};

export type GeocodeHit = {
  label: string;
  city: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
  kind?: string;
};

export type PlacesSearchInput = {
  lat?: number;
  lng?: number;
  query?: string;
  area?: string;
  category?: PlaceCategory;
  radiusMeters?: number;
  sort?: PlacesSortMode;
  lang?: "en" | "ar";
  limit?: number;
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

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PlacesServiceDeps = {
  googleApiKey?: string | null;
  /** Secret used to HMAC-sign /places/photo proxy URLs so the Google API key stays server-side. */
  photoSigningSecret?: string | null;
  fetchImpl?: FetchLike;
  now?: () => Date;
  cacheTtlMs?: number;
  geocodeCacheTtlMs?: number;
  /** Minimum delay between upstream requests to the same host (0 in unit tests). */
  politeIntervalMs?: number;
  userAgent?: string;
  /** Override Overpass mirror URLs (useful in tests). */
  overpassMirrors?: readonly string[];
};

export const SOPHIA_USER_AGENT = "SophiaMessenger/1.0 (+https://sophia-build.com)";
export const DEFAULT_OVERPASS_MIRRORS: readonly string[] = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
];

const DEFAULT_RADIUS = 3000;
const MAX_RADIUS = 25_000;
const DEFAULT_LIMIT = 24;
const MAX_CACHE_ENTRIES = 256;
const GOOGLE_PHOTO_REF_RE = /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/;

const CATEGORY_LABELS: Record<PlaceCategory, { en: string; ar: string }> = {
  all: { en: "Place", ar: "مكان" },
  restaurant: { en: "Restaurant", ar: "مطعم" },
  cafe: { en: "Cafe", ar: "مقهى" },
  bar: { en: "Bar & Lounge", ar: "بار ولاونج" },
  coworking: { en: "Coworking & Meeting Room", ar: "مساحة عمل وغرفة اجتماعات" },
  events: { en: "Events & Venue", ar: "فعاليات ومناسبات" },
  gym: { en: "Gym & Fitness", ar: "نادي رياضي" },
  park: { en: "Park & Outdoors", ar: "حديقة ومتنزه" },
  pharmacy: { en: "Pharmacy", ar: "صيدلية" },
  culture: { en: "Culture & Arts", ar: "ثقافة وفنون" },
  shopping: { en: "Shopping", ar: "تسوق" },
};

const GOOGLE_TYPES: Record<PlaceCategory, string[]> = {
  all: ["restaurant", "cafe", "bar", "park", "gym", "museum", "event_venue"],
  restaurant: ["restaurant", "meal_takeaway", "bakery"],
  cafe: ["cafe", "coffee_shop", "tea_house"],
  bar: ["bar", "pub", "wine_bar", "night_club"],
  coworking: ["corporate_office", "library", "cafe", "convention_center"],
  events: ["event_venue", "performing_arts_theater", "concert_hall", "cultural_center", "stadium"],
  gym: ["gym", "fitness_center", "sports_club"],
  park: ["park", "national_park", "garden", "hiking_area"],
  pharmacy: ["pharmacy", "drugstore"],
  culture: ["museum", "art_gallery", "historical_landmark", "cultural_center"],
  shopping: ["shopping_mall", "market", "book_store"],
};

const OVERPASS_FILTERS: Record<PlaceCategory, string[]> = {
  all: [
    '["amenity"~"restaurant|cafe|bar|pub|events_venue|theatre|cinema|arts_centre|conference_centre"]',
    '["leisure"~"park|fitness_centre|garden"]',
    '["tourism"~"museum|gallery|attraction"]',
    '["office"="coworking"]',
  ],
  restaurant: ['["amenity"~"restaurant|fast_food|food_court"]'],
  cafe: ['["amenity"~"cafe|ice_cream"]'],
  bar: ['["amenity"~"bar|pub|nightclub|biergarten"]'],
  coworking: [
    '["office"="coworking"]',
    '["amenity"~"coworking_space|conference_centre|library"]',
    '["amenity"="cafe"]["internet_access"~"wlan|yes"]',
  ],
  events: [
    '["amenity"~"events_venue|theatre|arts_centre|community_centre|conference_centre|cinema|music_venue"]',
    '["tourism"~"attraction|museum|gallery"]',
  ],
  gym: ['["leisure"~"fitness_centre|sports_centre|swimming_pool"]'],
  park: ['["leisure"~"park|garden|nature_reserve|playground"]'],
  pharmacy: ['["amenity"="pharmacy"]'],
  culture: ['["tourism"~"museum|gallery|artwork|viewpoint"]', '["historic"~"monument|castle|archaeological_site|ruins"]'],
  shopping: ['["shop"~"mall|department_store|books|supermarket|gift"]', '["amenity"="marketplace"]'],
};

const PHOTON_FALLBACK_QUERIES: Record<PlaceCategory, Array<{ q: string; osmTag?: string }>> = {
  all: [
    { q: "restaurant", osmTag: "amenity:restaurant" },
    { q: "cafe", osmTag: "amenity:cafe" },
    { q: "park", osmTag: "leisure:park" },
    { q: "museum", osmTag: "tourism:museum" },
  ],
  restaurant: [{ q: "restaurant", osmTag: "amenity:restaurant" }],
  cafe: [{ q: "cafe", osmTag: "amenity:cafe" }, { q: "coffee", osmTag: "amenity:cafe" }],
  bar: [{ q: "bar", osmTag: "amenity:bar" }, { q: "pub", osmTag: "amenity:pub" }],
  coworking: [{ q: "coworking", osmTag: "office:coworking" }, { q: "library", osmTag: "amenity:library" }],
  events: [{ q: "theatre", osmTag: "amenity:theatre" }, { q: "cinema", osmTag: "amenity:cinema" }],
  gym: [{ q: "gym", osmTag: "leisure:fitness_centre" }],
  park: [{ q: "park", osmTag: "leisure:park" }, { q: "garden", osmTag: "leisure:garden" }],
  pharmacy: [{ q: "pharmacy", osmTag: "amenity:pharmacy" }],
  culture: [{ q: "museum", osmTag: "tourism:museum" }, { q: "gallery", osmTag: "tourism:gallery" }],
  shopping: [{ q: "mall", osmTag: "shop:mall" }, { q: "market", osmTag: "amenity:marketplace" }],
};

const STOP_WORDS = new Set([
  "the", "a", "an", "with", "near", "me", "my", "around", "best", "good", "top",
  "nice", "cool", "great", "places", "place", "to", "go", "and", "or", "for", "of",
]);

const AREA_KINDS = new Set([
  "city", "town", "village", "suburb", "district", "borough", "county", "state",
  "country", "municipality", "quarter", "neighbourhood", "locality", "island",
]);

const CATEGORY_ONLY_WORDS = new Set([
  "restaurant", "restaurants", "cafe", "cafes", "coffee", "bar", "bars", "pub", "pubs",
  "park", "parks", "gym", "gyms", "museum", "museums", "coworking", "pharmacy", "shopping",
  "food", "sushi", "pizza", "burger", "burgers", "brunch", "rooftop", "wifi", "quiet",
  "events", "venue", "venues", "hotel", "hotels", "bakery", "cocktail", "cocktails",
]);

export function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * Builds a universal directions URL pinned to the exact coordinates of a place.
 * Always embeds exact lat,lng so every place routes to its own real spot rather
 * than a generic city center or ambiguous name search.
 */
export function buildDirectionsUrl(lat: number, lng: number, _name?: string): string {
  const dest = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  const params = new URLSearchParams({ api: "1", destination: dest });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function isValidGooglePhotoRef(ref: string): boolean {
  return GOOGLE_PHOTO_REF_RE.test(ref);
}

export function signGooglePhotoRef(ref: string, maxWidth: number, secret: string): string {
  return createHmac("sha256", secret).update(`${ref}:${maxWidth}`).digest("hex").slice(0, 32);
}

export function verifyGooglePhotoSignature(ref: string, maxWidth: number, sig: string, secret: string): boolean {
  if (!sig || !secret || !isValidGooglePhotoRef(ref)) return false;
  const expected = signGooglePhotoRef(ref, maxWidth, secret);
  if (sig.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

export function buildGooglePhotoProxyUrl(ref: string, maxWidth: number, secret?: string | null): string | null {
  if (!isValidGooglePhotoRef(ref)) return null;
  const w = Math.min(1200, Math.max(200, Math.round(maxWidth)));
  const qs = new URLSearchParams({ ref, w: String(w) });
  if (secret) qs.set("sig", signGooglePhotoRef(ref, w, secret));
  return `/places/photo?${qs.toString()}`;
}

export function sanitizeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function wikimediaFileUrl(fileRef: string, width = 640): string | null {
  const clean = fileRef.trim().replace(/^File:/i, "").replace(/^Image:/i, "").trim();
  if (!clean || clean.includes("/") || clean.length > 220) return null;
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(clean)}?width=${width}`;
}

export function extractOsmDirectPhotoUrls(tags: Record<string, string>): string[] {
  const out: string[] = [];
  const push = (url: string | null) => {
    if (url && !out.includes(url)) out.push(url);
  };

  if (tags.wikimedia_commons) {
    const val = tags.wikimedia_commons.trim();
    if (/^File:/i.test(val) || /\.(jpe?g|png|webp)$/i.test(val)) {
      push(wikimediaFileUrl(val));
    }
  }

  for (const key of ["image", "image:0", "photo"]) {
    const raw = tags[key]?.trim();
    if (!raw) continue;
    if (/^File:/i.test(raw)) {
      push(wikimediaFileUrl(raw));
      continue;
    }
    const url = sanitizeHttpUrl(raw);
    if (url && (url.startsWith("https://") || url.startsWith("http://"))) {
      // Accept direct image URLs or Wikimedia Commons Special:FilePath / upload.wikimedia.org
      if (
        /\.(jpe?g|png|webp)(\?.*)?$/i.test(url) ||
        url.includes("upload.wikimedia.org/") ||
        url.includes("commons.wikimedia.org/wiki/Special:FilePath/")
      ) {
        push(url.replace(/^http:\/\//i, "https://"));
      }
    }
  }

  return out;
}

export function priceHintFromLevel(level: number | null, lang: "en" | "ar" = "en"): string | null {
  if (level === null || level < 0 || level > 4) return null;
  if (level === 0) return lang === "ar" ? "مجاني (تقديري)" : "Free (estimated)";
  const enHints = ["", "≈ Budget-friendly (estimated)", "≈ Moderate (estimated)", "≈ Upscale (estimated)", "≈ Luxury (estimated)"];
  const arHints = ["", "≈ اقتصادي (تقديري)", "≈ متوسط التكلفة (تقديري)", "≈ راقٍ (تقديري)", "≈ فاخر (تقديري)"];
  return (lang === "ar" ? arHints : enHints)[level] ?? null;
}

function googlePriceLevelToNumber(value: unknown): number | null {
  switch (value) {
    case "PRICE_LEVEL_FREE": return 0;
    case "PRICE_LEVEL_INEXPENSIVE": return 1;
    case "PRICE_LEVEL_MODERATE": return 2;
    case "PRICE_LEVEL_EXPENSIVE": return 3;
    case "PRICE_LEVEL_VERY_EXPENSIVE": return 4;
    default: return null;
  }
}

function inferCategoryFromOsmTags(tags: Record<string, string>, requested: PlaceCategory): PlaceCategory {
  if (requested !== "all") return requested;
  const amenity = tags.amenity ?? "";
  const leisure = tags.leisure ?? "";
  const tourism = tags.tourism ?? "";
  const office = tags.office ?? "";
  const shop = tags.shop ?? "";
  if (office === "coworking" || amenity === "coworking_space" || amenity === "conference_centre") return "coworking";
  if (amenity === "bar" || amenity === "pub" || amenity === "nightclub" || amenity === "biergarten") return "bar";
  if (amenity === "restaurant" || amenity === "fast_food" || amenity === "food_court") return "restaurant";
  if (amenity === "cafe" || amenity === "ice_cream") return "cafe";
  if (amenity === "pharmacy") return "pharmacy";
  if (leisure === "fitness_centre" || leisure === "sports_centre") return "gym";
  if (leisure === "park" || leisure === "garden" || leisure === "nature_reserve") return "park";
  if (amenity === "events_venue" || amenity === "theatre" || amenity === "arts_centre" || amenity === "cinema") return "events";
  if (tourism === "museum" || tourism === "gallery" || tags.historic) return "culture";
  if (shop) return "shopping";
  return "all";
}

function inferCategoryFromGoogleTypes(types: string[], requested: PlaceCategory): PlaceCategory {
  if (requested !== "all") return requested;
  const set = new Set(types);
  if (set.has("bar") || set.has("pub") || set.has("wine_bar") || set.has("night_club")) return "bar";
  if (set.has("cafe") || set.has("coffee_shop")) return "cafe";
  if (set.has("restaurant") || set.has("bakery")) return "restaurant";
  if (set.has("pharmacy") || set.has("drugstore")) return "pharmacy";
  if (set.has("gym") || set.has("fitness_center")) return "gym";
  if (set.has("park") || set.has("garden")) return "park";
  if (set.has("event_venue") || set.has("performing_arts_theater") || set.has("concert_hall")) return "events";
  if (set.has("museum") || set.has("art_gallery") || set.has("cultural_center")) return "culture";
  if (set.has("corporate_office") || set.has("library") || set.has("convention_center")) return "coworking";
  if (set.has("shopping_mall") || set.has("market")) return "shopping";
  return "all";
}

function formatOsmAddress(tags: Record<string, string>): string | null {
  const parts = [
    tags["addr:housenumber"] && tags["addr:street"]
      ? `${tags["addr:housenumber"]} ${tags["addr:street"]}`
      : tags["addr:street"],
    tags["addr:suburb"] || tags["addr:neighbourhood"] || tags["addr:district"],
    tags["addr:city"],
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** Splits free-text queries like "rooftop sushi in Brooklyn, NY" into query + area. */
export function splitQueryAndArea(rawQuery: string): { query: string; extractedArea: string | null } {
  const trimmed = rawQuery.trim();
  if (!trimmed) return { query: "", extractedArea: null };
  const match = trimmed.match(/^(.+?)\s+(?:in|near|around)\s+([\p{L}0-9.,'\s-]{2,80})$/iu);
  if (match) {
    const left = match[1].trim();
    const right = match[2].trim();
    if (left.length >= 2 && right.length >= 2 && !CATEGORY_ONLY_WORDS.has(right.toLowerCase())) {
      return { query: left, extractedArea: right };
    }
  }
  return { query: trimmed, extractedArea: null };
}

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^\p{L}0-9]+/u)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function inferCategoryHintFromTokens(tokens: string[]): PlaceCategory | null {
  const set = new Set(tokens);
  if (set.has("bar") || set.has("bars") || set.has("pub") || set.has("cocktail") || set.has("cocktails") || set.has("lounge")) return "bar";
  if (set.has("cafe") || set.has("cafes") || set.has("coffee") || set.has("espresso") || set.has("matcha") || set.has("tea")) return "cafe";
  if (set.has("coworking") || set.has("meeting") || set.has("workspace") || set.has("library")) return "coworking";
  if (set.has("park") || set.has("parks") || set.has("garden") || set.has("hike")) return "park";
  if (set.has("museum") || set.has("museums") || set.has("gallery") || set.has("art")) return "culture";
  if (set.has("gym") || set.has("fitness") || set.has("yoga")) return "gym";
  if (set.has("pharmacy")) return "pharmacy";
  if (set.has("sushi") || set.has("pizza") || set.has("burger") || set.has("restaurant") || set.has("dinner") || set.has("brunch") || set.has("ramen") || set.has("italian") || set.has("mexican") || set.has("thai") || set.has("steak") || set.has("seafood")) return "restaurant";
  return null;
}

function scoreOsmElementForQuery(tokens: string[], name: string, tags: Record<string, string>): number {
  if (tokens.length === 0) return 1;
  const nameLower = name.toLowerCase();
  const haystack = [
    nameLower,
    tags.name,
    tags["name:en"],
    tags["name:ar"],
    tags.cuisine,
    tags.amenity,
    tags.leisure,
    tags.tourism,
    tags.shop,
    tags.description,
    tags["addr:suburb"],
    tags["addr:street"],
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let score = 0;
  for (const tok of tokens) {
    if (nameLower.includes(tok)) {
      score += 3;
      continue;
    }
    if (haystack.includes(tok)) {
      score += 2;
      continue;
    }
    if ((tok === "wifi" || tok === "laptop" || tok === "work") && /wlan|yes|free/i.test(tags.internet_access ?? "")) {
      score += 2;
      continue;
    }
    if ((tok === "rooftop" || tok === "patio" || tok === "terrace" || tok === "outdoor") && /yes|rooftop|terrace|garden/i.test(tags.outdoor_seating ?? "")) {
      score += 2;
      continue;
    }
    if (tok === "quiet" && (tags.amenity === "cafe" || tags.amenity === "library" || tags.office === "coworking")) {
      score += 1;
      continue;
    }
    if (tok === "coffee" && tags.amenity === "cafe") {
      score += 1.5;
      continue;
    }
    if ((tok === "bar" || tok === "cocktail" || tok === "drinks") && (tags.amenity === "bar" || tags.amenity === "pub")) {
      score += 1.5;
      continue;
    }
  }
  return score;
}

function rankPlaces(
  places: Array<{ place: PlaceResult; textScore: number }>,
  sort: PlacesSortMode,
  limit: number,
): PlaceResult[] {
  const sorted = [...places].sort((a, b) => {
    if (sort === "distance") {
      return (a.place.distanceMeters ?? 999_999) - (b.place.distanceMeters ?? 999_999);
    }
    if (sort === "rating") {
      const aR = a.place.rating ?? -1;
      const bR = b.place.rating ?? -1;
      if (bR !== aR) return bR - aR;
      return (a.place.distanceMeters ?? 999_999) - (b.place.distanceMeters ?? 999_999);
    }
    // Relevance: text match score + rating + photo/metadata richness + proximity
    const richness = (p: PlaceResult) =>
      (p.photoUrl ? 2.0 : 0) +
      (p.rating ? p.rating * 0.45 : 0) +
      (p.phone ? 0.6 : 0) +
      (p.website ? 0.6 : 0) +
      (p.openingHours ? 0.5 : 0) +
      (p.address ? 0.3 : 0);
    const distPenalty = (p: PlaceResult) => Math.min(8, (p.distanceMeters ?? 3000) / 800);
    const aScore = a.textScore * 3.5 + richness(a.place) - distPenalty(a.place);
    const bScore = b.textScore * 3.5 + richness(b.place) - distPenalty(b.place);
    return bScore - aScore;
  });
  return sorted.slice(0, limit).map((x) => x.place);
}

class TtlCache<T> {
  private map = new Map<string, { value: T; expiresAt: number }>();

  get(key: string, nowMs: number): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (nowMs >= entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number, nowMs: number) {
    if (this.map.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt: nowMs + ttlMs });
  }

  clear() {
    this.map.clear();
  }
}

export function createPlacesService(deps: PlacesServiceDeps = {}) {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? (() => new Date());
  const cacheTtlMs = deps.cacheTtlMs ?? 15 * 60_000;
  const geocodeCacheTtlMs = deps.geocodeCacheTtlMs ?? 24 * 60 * 60_000;
  const politeIntervalMs = deps.politeIntervalMs ?? 550;
  const userAgent = deps.userAgent ?? SOPHIA_USER_AGENT;
  const overpassMirrors = deps.overpassMirrors ?? DEFAULT_OVERPASS_MIRRORS;

  const searchCache = new TtlCache<Omit<PlacesSearchResponse, "cached">>();
  const geocodeCache = new TtlCache<GeocodeHit[]>();
  const wikidataPhotoCache = new TtlCache<string | null>();
  const wikiThumbCache = new TtlCache<string | null>();
  const hostLastCall = new Map<string, number>();

  async function throttleHost(url: string) {
    if (politeIntervalMs <= 0) return;
    let host = "";
    try {
      host = new URL(url).host;
    } catch {
      return;
    }
    const minGap = host.includes("nominatim") ? Math.max(politeIntervalMs, 1050) : politeIntervalMs;
    const prev = hostLastCall.get(host) ?? 0;
    const elapsed = now().getTime() - prev;
    if (elapsed < minGap) {
      await new Promise((resolve) => setTimeout(resolve, minGap - elapsed));
    }
    hostLastCall.set(host, now().getTime());
  }

  async function fetchJson(url: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<unknown> {
    await throttleHost(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers(init.headers);
      if (!headers.has("User-Agent")) headers.set("User-Agent", userAgent);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      const res = await fetchImpl(url, { ...init, headers, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      return JSON.parse(text);
    } finally {
      clearTimeout(timer);
    }
  }

  async function geocode(query: string, lang: "en" | "ar" = "en"): Promise<GeocodeHit[]> {
    const clean = query.trim();
    if (!clean) return [];
    const cacheKey = `${lang}:${clean.toLowerCase()}`;
    const cached = geocodeCache.get(cacheKey, now().getTime());
    if (cached) return cached;

    // 1. Try Photon (fast, free, OSM-backed worldwide geocoder)
    try {
      const params = new URLSearchParams({ q: clean, limit: "8", lang: "en" });
      const data = await fetchJson(`https://photon.komoot.io/api?${params.toString()}`, {}, 7_000) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            name?: string;
            city?: string;
            county?: string;
            state?: string;
            country?: string;
            countrycode?: string;
            type?: string;
            osm_value?: string;
          };
        }>;
      };
      const hits: Array<{ hit: GeocodeHit; isArea: boolean }> = [];
      for (const f of data.features ?? []) {
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        const [lng, lat] = coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const p = f.properties ?? {};
        const kind = (p.type || p.osm_value || "").toLowerCase();
        const city = p.city || p.name || p.county || p.state || clean;
        const country = p.country || "";
        const countryCode = (p.countrycode || "").toUpperCase();
        const labelParts = [
          p.name,
          p.city && p.city !== p.name ? p.city : null,
          p.state && p.state !== p.name && p.state !== p.city ? p.state : null,
          country && country !== p.name ? country : null,
        ].filter(Boolean);
        const label = labelParts.join(", ") || clean;
        hits.push({
          hit: { label, city, country, countryCode, lat, lng, kind: kind || undefined },
          isArea: AREA_KINDS.has(kind),
        });
      }
      if (hits.length > 0) {
        hits.sort((a, b) => Number(b.isArea) - Number(a.isArea));
        const finalHits = hits.slice(0, 6).map((h) => h.hit);
        geocodeCache.set(cacheKey, finalHits, geocodeCacheTtlMs, now().getTime());
        return finalHits;
      }
    } catch {
      // Fall through to Nominatim
    }

    // 2. Fallback: Nominatim (respects 1 req/sec policy via throttleHost)
    try {
      const params = new URLSearchParams({
        q: clean,
        format: "jsonv2",
        addressdetails: "1",
        limit: "6",
        "accept-language": lang,
      });
      const rows = await fetchJson(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {}, 8_000) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
        type?: string;
        addresstype?: string;
        address?: {
          city?: string;
          town?: string;
          village?: string;
          suburb?: string;
          borough?: string;
          state?: string;
          country?: string;
          country_code?: string;
        };
      }>;
      const hits: GeocodeHit[] = [];
      for (const r of Array.isArray(rows) ? rows : []) {
        const lat = Number(r.lat);
        const lng = Number(r.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const addr = r.address ?? {};
        const city = addr.borough || addr.suburb || addr.city || addr.town || addr.village || addr.state || clean;
        const country = addr.country || "";
        const countryCode = (addr.country_code || "").toUpperCase();
        const label = (r.display_name || [city, addr.state, country].filter(Boolean).join(", ")).slice(0, 120);
        const kind = (r.addresstype || r.type || "").toLowerCase() || undefined;
        hits.push({ label, city, country, countryCode, lat, lng, kind });
      }
      if (hits.length > 0) {
        geocodeCache.set(cacheKey, hits, geocodeCacheTtlMs, now().getTime());
      }
      return hits;
    } catch {
      return [];
    }
  }

  /** Batch-resolves Wikidata Q-IDs to Wikimedia Commons image URLs via P18 claim. */
  async function resolveWikidataPhotos(qids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const nowMs = now().getTime();
    const toFetch: string[] = [];

    for (const raw of qids) {
      const qid = raw.trim().toUpperCase();
      if (!/^Q\d+$/.test(qid)) continue;
      const cached = wikidataPhotoCache.get(qid, nowMs);
      if (cached !== null) {
        if (cached) out.set(qid, cached);
        continue;
      }
      if (!toFetch.includes(qid) && toFetch.length < 20) toFetch.push(qid);
    }

    if (toFetch.length === 0) return out;
    try {
      const params = new URLSearchParams({
        action: "wbgetentities",
        ids: toFetch.join("|"),
        props: "claims",
        format: "json",
      });
      const data = await fetchJson(`https://www.wikidata.org/w/api.php?${params.toString()}`, {}, 4_000) as {
        entities?: Record<string, {
          claims?: {
            P18?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
          };
        }>;
      };
      for (const qid of toFetch) {
        const fileName = data.entities?.[qid]?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
        const url = typeof fileName === "string" ? wikimediaFileUrl(fileName) : null;
        wikidataPhotoCache.set(qid, url ?? "", geocodeCacheTtlMs, nowMs);
        if (url) out.set(qid, url);
      }
    } catch {
      // Non-fatal: photos are best-effort enrichment
    }
    return out;
  }

  /** Resolves a Wikipedia page title (e.g. "en:Jabal al-Weibdeh" or plain title) to its thumbnail URL. */
  async function lookupWikipediaThumbnail(wikiRef: string): Promise<string | null> {
    const clean = wikiRef.trim();
    if (!clean) return null;
    const nowMs = now().getTime();
    const cached = wikiThumbCache.get(clean.toLowerCase(), nowMs);
    if (cached !== null) return cached || null;

    let wikiLang = "en";
    let title = clean;
    const langMatch = clean.match(/^([a-z]{2}):(.+)$/i);
    if (langMatch) {
      wikiLang = langMatch[1].toLowerCase();
      title = langMatch[2].trim();
    }
    if (!title) return null;

    try {
      const url = `https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, "_"))}`;
      const data = await fetchJson(url, {}, 3_500) as { thumbnail?: { source?: string }; originalimage?: { source?: string } };
      const thumb = sanitizeHttpUrl(data.thumbnail?.source ?? data.originalimage?.source);
      wikiThumbCache.set(clean.toLowerCase(), thumb ?? "", geocodeCacheTtlMs, nowMs);
      return thumb;
    } catch {
      wikiThumbCache.set(clean.toLowerCase(), "", 60 * 60_000, nowMs);
      return null;
    }
  }

  async function searchGooglePlaces(
    center: { lat: number; lng: number },
    category: PlaceCategory,
    query: string,
    radiusMeters: number,
    sort: PlacesSortMode,
    lang: "en" | "ar",
    limit: number,
  ): Promise<PlaceResult[]> {
    const apiKey = (deps.googleApiKey ?? "").trim();
    if (!apiKey) throw new Error("google_places_unconfigured");

    const fieldMask = [
      "places.id",
      "places.displayName",
      "places.formattedAddress",
      "places.location",
      "places.types",
      "places.rating",
      "places.userRatingCount",
      "places.priceLevel",
      "places.nationalPhoneNumber",
      "places.internationalPhoneNumber",
      "places.websiteUri",
      "places.regularOpeningHours",
      "places.googleMapsUri",
      "places.photos",
    ].join(",");

    const useTextSearch = Boolean(query.trim()) || category === "coworking";
    const endpoint = useTextSearch
      ? "https://places.googleapis.com/v1/places:searchText"
      : "https://places.googleapis.com/v1/places:searchNearby";

    const textQuery = query.trim()
      ? query.trim()
      : category === "coworking"
        ? "coworking space meeting room"
        : CATEGORY_LABELS[category].en;

    const body = useTextSearch
      ? {
          textQuery,
          languageCode: lang,
          maxResultCount: Math.min(20, limit),
          locationBias: {
            circle: {
              center: { latitude: center.lat, longitude: center.lng },
              radius: Math.min(50_000, radiusMeters),
            },
          },
        }
      : {
          includedTypes: GOOGLE_TYPES[category],
          languageCode: lang,
          maxResultCount: Math.min(20, limit),
          locationRestriction: {
            circle: {
              center: { latitude: center.lat, longitude: center.lng },
              radius: Math.min(50_000, radiusMeters),
            },
          },
        };

    const data = await fetchJson(
      endpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": fieldMask,
        },
        body: JSON.stringify(body),
      },
      10_000,
    ) as {
      places?: Array<{
        id?: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
        types?: string[];
        rating?: number;
        userRatingCount?: number;
        priceLevel?: string;
        nationalPhoneNumber?: string;
        internationalPhoneNumber?: string;
        websiteUri?: string;
        regularOpeningHours?: { openNow?: boolean; weekdayDescriptions?: string[] };
        googleMapsUri?: string;
        photos?: Array<{ name?: string }>;
      }>;
    };

    const scored: Array<{ place: PlaceResult; textScore: number }> = [];
    for (const p of data.places ?? []) {
      const name = p.displayName?.text?.trim();
      const lat = p.location?.latitude;
      const lng = p.location?.longitude;
      if (!name || typeof lat !== "number" || typeof lng !== "number") continue;
      const resolvedCat = inferCategoryFromGoogleTypes(p.types ?? [], category);
      const priceLevel = googlePriceLevelToNumber(p.priceLevel);
      const website = sanitizeHttpUrl(p.websiteUri);
      const hoursList = p.regularOpeningHours?.weekdayDescriptions;
      const photos = (p.photos ?? [])
        .map((ph) => (ph.name ? buildGooglePhotoProxyUrl(ph.name, 800, deps.photoSigningSecret) : null))
        .filter((u): u is string => Boolean(u))
        .slice(0, 4);

      scored.push({
        textScore: 1,
        place: {
          id: `g:${p.id ?? `${lat.toFixed(4)},${lng.toFixed(4)}`}`,
          name,
          category: resolvedCat,
          categoryLabel: CATEGORY_LABELS[resolvedCat][lang],
          lat,
          lng,
          distanceMeters: haversineMeters(center.lat, center.lng, lat, lng),
          address: p.formattedAddress ?? null,
          phone: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
          website,
          menuUrl: null,
          openingHours: hoursList?.length ? hoursList.slice(0, 2).join(" · ") : null,
          openNow: typeof p.regularOpeningHours?.openNow === "boolean" ? p.regularOpeningHours.openNow : null,
          rating: typeof p.rating === "number" ? Math.round(p.rating * 10) / 10 : null,
          ratingCount: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
          priceLevel,
          priceHint: priceHintFromLevel(priceLevel, lang),
          photoUrl: photos[0] ?? null,
          photos,
          mapsUrl: buildDirectionsUrl(lat, lng, name),
          source: "google",
          sourceUrl: sanitizeHttpUrl(p.googleMapsUri),
        },
      });
    }
    return rankPlaces(scored, sort, limit);
  }

  async function queryOverpassWithMirrors(overpassQuery: string): Promise<Array<{
    type?: string;
    id?: number;
    lat?: number;
    lon?: number;
    center?: { lat?: number; lon?: number };
    tags?: Record<string, string>;
  }>> {
    for (const mirror of overpassMirrors) {
      try {
        const data = await fetchJson(
          mirror,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
            body: new URLSearchParams({ data: overpassQuery }).toString(),
          },
          10_000,
        ) as { elements?: unknown };
        if (data && Array.isArray(data.elements)) {
          return data.elements as Array<{
            type?: string;
            id?: number;
            lat?: number;
            lon?: number;
            center?: { lat?: number; lon?: number };
            tags?: Record<string, string>;
          }>;
        }
      } catch {
        // Try next mirror
      }
    }
    return [];
  }

  async function queryPhotonPois(
    center: { lat: number; lng: number },
    q: string,
    radiusMeters: number,
    category: PlaceCategory,
    lang: "en" | "ar",
    limit: number,
    osmTag?: string,
  ): Promise<Array<{ place: PlaceResult; textScore: number }>> {
    try {
      const params = new URLSearchParams({
        q,
        lat: center.lat.toFixed(5),
        lon: center.lng.toFixed(5),
        limit: String(Math.min(18, limit)),
      });
      if (osmTag) params.set("osm_tag", osmTag);
      const photon = await fetchJson(`https://photon.komoot.io/api?${params.toString()}`, {}, 7_000) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            osm_id?: number;
            osm_type?: string;
            name?: string;
            osm_key?: string;
            osm_value?: string;
            street?: string;
            housenumber?: string;
            district?: string;
            city?: string;
            country?: string;
          };
        }>;
      };
      const out: Array<{ place: PlaceResult; textScore: number }> = [];
      const maxDist = Math.max(radiusMeters * 3, 25_000);
      for (const f of photon.features ?? []) {
        const coords = f.geometry?.coordinates;
        const p = f.properties ?? {};
        if (!coords || !p.name) continue;
        const [lng, lat] = coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const dist = haversineMeters(center.lat, center.lng, lat, lng);
        if (dist > maxDist) continue;
        const tags: Record<string, string> = {};
        if (p.osm_key && p.osm_value) tags[p.osm_key] = p.osm_value;
        const resolvedCat = inferCategoryFromOsmTags(tags, category);
        const address = [
          p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street,
          p.district,
          p.city,
        ].filter(Boolean).join(", ") || null;
        out.push({
          textScore: 2,
          place: {
            id: `osm:p:${p.osm_id ?? `${lat.toFixed(4)},${lng.toFixed(4)}`}`,
            name: p.name,
            category: resolvedCat,
            categoryLabel: CATEGORY_LABELS[resolvedCat][lang],
            lat,
            lng,
            distanceMeters: dist,
            address,
            phone: null,
            website: null,
            menuUrl: null,
            openingHours: null,
            openNow: null,
            rating: null,
            ratingCount: null,
            priceLevel: null,
            priceHint: null,
            photoUrl: null,
            photos: [],
            mapsUrl: buildDirectionsUrl(lat, lng, p.name),
            source: "osm",
            sourceUrl: p.osm_id ? `https://www.openstreetmap.org/node/${p.osm_id}` : null,
          },
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async function searchOsmPlaces(
    center: { lat: number; lng: number },
    category: PlaceCategory,
    query: string,
    radiusMeters: number,
    sort: PlacesSortMode,
    lang: "en" | "ar",
    limit: number,
  ): Promise<PlaceResult[]> {
    const cleanQuery = query.trim();
    const tokens = tokenizeQuery(cleanQuery);
    const effectiveCategory: PlaceCategory =
      category === "all" && tokens.length > 0
        ? (inferCategoryHintFromTokens(tokens) ?? "all")
        : category;

    const scored: Array<{ place: PlaceResult; textScore: number; wikidata?: string; wikipedia?: string }> = [];
    const seen = new Set<string>();

    const addCandidate = (item: { place: PlaceResult; textScore: number; wikidata?: string; wikipedia?: string }) => {
      const key = `${item.place.name.toLowerCase()}:${item.place.lat.toFixed(3)}:${item.place.lng.toFixed(3)}`;
      if (seen.has(key)) return;
      seen.add(key);
      scored.push(item);
    };

    // 1. When user typed a specific text query, query Photon biased around center
    if (cleanQuery) {
      const photonHits = await queryPhotonPois(center, cleanQuery, radiusMeters, effectiveCategory, lang, limit);
      for (const h of photonHits) addCandidate(h);
    }

    // 2. Overpass API query (with multi-mirror failover) for rich tagged POIs
    const filters = OVERPASS_FILTERS[effectiveCategory];
    // Keep Overpass radius compact for broad "all" queries so dense US/EU cities don't time out
    const maxOverpassRadius = effectiveCategory === "all" ? 3000 : 10_000;
    const clampedRadius = Math.min(radiusMeters, maxOverpassRadius);
    const clauses = filters
      .map(
        (f) =>
          `  node${f}(around:${clampedRadius},${center.lat.toFixed(5)},${center.lng.toFixed(5)});\n  way${f}(around:${clampedRadius},${center.lat.toFixed(5)},${center.lng.toFixed(5)});`,
      )
      .join("\n");
    const overpassQuery = `[out:json][timeout:10];\n(\n${clauses}\n);\nout center ${Math.min(60, limit * 3)};`;

    const elements = await queryOverpassWithMirrors(overpassQuery);
    for (const el of elements) {
      const tags = el.tags ?? {};
      const name = (lang === "ar" ? tags["name:ar"] || tags.name : tags["name:en"] || tags.name)?.trim();
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!name || typeof lat !== "number" || typeof lng !== "number") continue;

      const textScore = scoreOsmElementForQuery(tokens, name, tags);
      if (tokens.length > 0 && textScore <= 0) continue;

      const resolvedCat = inferCategoryFromOsmTags(tags, category);
      const website = sanitizeHttpUrl(tags.website || tags["contact:website"] || tags.url);
      const menuUrl = sanitizeHttpUrl(tags["website:menu"] || tags.menu);
      const phone = (tags.phone || tags["contact:phone"] || tags["contact:mobile"] || "").trim() || null;
      const osmType = el.type === "way" ? "way" : "node";
      const directPhotos = extractOsmDirectPhotoUrls(tags);

      addCandidate({
        textScore,
        wikidata: tags.wikidata,
        wikipedia: tags.wikipedia,
        place: {
          id: `osm:${osmType}:${el.id ?? `${lat.toFixed(4)},${lng.toFixed(4)}`}`,
          name,
          category: resolvedCat,
          categoryLabel: CATEGORY_LABELS[resolvedCat][lang],
          lat,
          lng,
          distanceMeters: haversineMeters(center.lat, center.lng, lat, lng),
          address: formatOsmAddress(tags),
          phone,
          website,
          menuUrl,
          openingHours: tags.opening_hours?.trim() || null,
          openNow: null,
          rating: null,
          ratingCount: null,
          priceLevel: null,
          priceHint: null,
          photoUrl: directPhotos[0] ?? null,
          photos: directPhotos,
          mapsUrl: buildDirectionsUrl(lat, lng, name),
          source: "osm",
          sourceUrl: el.id ? `https://www.openstreetmap.org/${osmType}/${el.id}` : null,
        },
      });
    }

    // 3. Fallback to Photon category POI search if Overpass returned too few hits (e.g., all mirrors busy)
    if (scored.length < 4) {
      const fbQueries = PHOTON_FALLBACK_QUERIES[effectiveCategory] ?? PHOTON_FALLBACK_QUERIES.all;
      const fallbackBatches = await Promise.all(
        fbQueries.slice(0, 2).map((fb) =>
          queryPhotonPois(center, cleanQuery || fb.q, radiusMeters, effectiveCategory, lang, Math.min(12, limit), fb.osmTag),
        ),
      );
      for (const batch of fallbackBatches) {
        for (const h of batch) addCandidate(h);
      }
    }

    // 4. Rank first, then enrich top results with keyless Wikidata / Wikipedia photos
    const topRanked = rankPlaces(scored, sort, limit);
    const metaById = new Map(scored.map((s) => [s.place.id, s]));

    const qids = topRanked
      .filter((p) => !p.photoUrl)
      .map((p) => metaById.get(p.id)?.wikidata)
      .filter((q): q is string => Boolean(q));

    if (qids.length > 0) {
      const wdPhotos = await resolveWikidataPhotos(qids);
      for (const p of topRanked) {
        if (p.photoUrl) continue;
        const qid = metaById.get(p.id)?.wikidata?.trim().toUpperCase();
        const url = qid ? wdPhotos.get(qid) : undefined;
        if (url) {
          p.photoUrl = url;
          p.photos = [url];
        }
      }
    }

    const wikiCandidates = topRanked
      .filter((p) => !p.photoUrl && metaById.get(p.id)?.wikipedia)
      .slice(0, 5);
    if (wikiCandidates.length > 0) {
      await Promise.all(
        wikiCandidates.map(async (p) => {
          const ref = metaById.get(p.id)?.wikipedia;
          if (!ref) return;
          const url = await lookupWikipediaThumbnail(ref);
          if (url) {
            p.photoUrl = url;
            p.photos = [url];
          }
        }),
      );
    }

    return topRanked;
  }

  async function fetchGooglePhoto(ref: string, maxWidthPx = 800): Promise<{ contentType: string; body: Buffer }> {
    const apiKey = (deps.googleApiKey ?? "").trim();
    if (!apiKey) throw new Error("google_places_unconfigured");
    if (!isValidGooglePhotoRef(ref)) throw new Error("invalid_photo_ref");
    const w = Math.min(1200, Math.max(200, Math.round(maxWidthPx)));
    const url = `https://places.googleapis.com/v1/${ref}/media?maxWidthPx=${w}&key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": userAgent },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get("content-type") || "image/jpeg";
      const arr = await res.arrayBuffer();
      return { contentType, body: Buffer.from(arr) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function search(input: PlacesSearchInput): Promise<PlacesSearchResponse> {
    const category: PlaceCategory = input.category && PLACE_CATEGORIES.includes(input.category) ? input.category : "all";
    const sort: PlacesSortMode = input.sort === "distance" || input.sort === "rating" ? input.sort : "relevance";
    const lang: "en" | "ar" = input.lang === "ar" ? "ar" : "en";
    const radiusMeters = Math.min(MAX_RADIUS, Math.max(300, Math.round(input.radiusMeters ?? DEFAULT_RADIUS)));
    const limit = Math.min(40, Math.max(1, Math.round(input.limit ?? DEFAULT_LIMIT)));

    let query = (input.query ?? "").trim();
    let area = (input.area ?? "").trim();

    // Extract "rooftop sushi in Brooklyn, NY" when area wasn't explicitly set
    if (!area && query) {
      const split = splitQueryAndArea(query);
      if (split.extractedArea) {
        query = split.query;
        area = split.extractedArea;
      }
    }

    let center: { lat: number; lng: number } | null = null;
    let areaLabel: string | null = area || null;

    // Area always takes precedence over stale coordinates when provided
    if (area) {
      const hits = await geocode(area, lang);
      if (hits[0]) {
        center = { lat: hits[0].lat, lng: hits[0].lng };
        areaLabel = hits[0].label;
      } else {
        return {
          provider: deps.googleApiKey?.trim() ? "google" : "osm",
          fallbackUsed: false,
          cached: false,
          center: null,
          areaLabel: area,
          areaNotFound: true,
          places: [],
          fetchedAt: now().toISOString(),
        };
      }
    } else if (
      typeof input.lat === "number" &&
      typeof input.lng === "number" &&
      Number.isFinite(input.lat) &&
      Number.isFinite(input.lng)
    ) {
      center = { lat: input.lat, lng: input.lng };
    }

    if (!center) {
      // Default to Amman, Jordan only when neither coordinates nor area were given
      center = { lat: 31.9539, lng: 35.9106 };
      areaLabel = areaLabel || (lang === "ar" ? "عمّان، الأردن" : "Amman, Jordan");
    }

    const cacheKey = [
      Boolean(deps.googleApiKey?.trim()) ? "g" : "o",
      center.lat.toFixed(3),
      center.lng.toFixed(3),
      category,
      sort,
      query.toLowerCase(),
      radiusMeters,
      lang,
      limit,
    ].join("|");

    const nowMs = now().getTime();
    const hit = searchCache.get(cacheKey, nowMs);
    if (hit) {
      return { ...hit, cached: true };
    }

    let provider: "google" | "osm" = "osm";
    let fallbackUsed = false;
    let places: PlaceResult[] = [];

    const runProvider = async (c: { lat: number; lng: number }, q: string) => {
      if (deps.googleApiKey?.trim()) {
        try {
          const list = await searchGooglePlaces(c, category, q, radiusMeters, sort, lang, limit);
          provider = "google";
          return list;
        } catch {
          fallbackUsed = true;
          provider = "osm";
          return await searchOsmPlaces(c, category, q, radiusMeters, sort, lang, limit);
        }
      }
      provider = "osm";
      return await searchOsmPlaces(c, category, q, radiusMeters, sort, lang, limit);
    };

    places = await runProvider(center, query);

    // If user typed a city/place name into the main search bar (e.g. "Lisbon" or "Brooklyn, NY")
    // without using the Area bar and got no local hits, geocode it and search there!
    if (places.length === 0 && !area && query && !CATEGORY_ONLY_WORDS.has(query.toLowerCase())) {
      const geoHits = await geocode(query, lang);
      const top = geoHits[0];
      if (top && haversineMeters(center.lat, center.lng, top.lat, top.lng) > 25_000) {
        center = { lat: top.lat, lng: top.lng };
        areaLabel = top.label;
        places = await runProvider(center, "");
      }
    }

    const payload: Omit<PlacesSearchResponse, "cached"> = {
      provider,
      fallbackUsed,
      center,
      areaLabel,
      places,
      fetchedAt: now().toISOString(),
    };

    searchCache.set(cacheKey, payload, cacheTtlMs, nowMs);
    return { ...payload, cached: false };
  }

  return {
    search,
    geocode,
    lookupWikipediaThumbnail,
    fetchGooglePhoto,
    clearCache: () => {
      searchCache.clear();
      geocodeCache.clear();
      wikidataPhotoCache.clear();
      wikiThumbCache.clear();
    },
  };
}
