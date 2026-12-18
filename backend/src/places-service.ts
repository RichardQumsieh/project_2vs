/**
 * Places search near the user or a chosen area.
 *
 * Provider strategy:
 * - Default (free, keyless): OpenStreetMap Overpass API for nearby POIs, and Photon
 *   (with Nominatim fallback) for text/area geocoding and search.
 * - Optional upgrade: when GOOGLE_PLACES_API_KEY is configured, uses Google Places API (New)
 *   for richer metadata (ratings, opening hours, phone, price level), automatically falling
 *   back to OSM if Google fails or is rate-limited.
 * - Server-side TTL caching and polite per-host throttling protect upstream usage policies.
 */

export type PlaceCategory =
  | "all"
  | "restaurant"
  | "cafe"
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
};

export type PlacesSearchInput = {
  lat?: number;
  lng?: number;
  query?: string;
  area?: string;
  category?: PlaceCategory;
  radiusMeters?: number;
  lang?: "en" | "ar";
  limit?: number;
};

export type PlacesSearchResponse = {
  provider: "google" | "osm";
  fallbackUsed: boolean;
  cached: boolean;
  center: { lat: number; lng: number } | null;
  areaLabel: string | null;
  places: PlaceResult[];
  fetchedAt: string;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PlacesServiceDeps = {
  googleApiKey?: string | null;
  fetchImpl?: FetchLike;
  now?: () => Date;
  cacheTtlMs?: number;
  geocodeCacheTtlMs?: number;
  /** Minimum delay between upstream requests to the same host (0 in unit tests). */
  politeIntervalMs?: number;
  userAgent?: string;
};

export const SOPHIA_USER_AGENT = "SophiaMessenger/1.0 (+https://sophia-build.com)";
const DEFAULT_RADIUS = 3000;
const MAX_RADIUS = 25_000;
const DEFAULT_LIMIT = 24;
const MAX_CACHE_ENTRIES = 256;

const CATEGORY_LABELS: Record<PlaceCategory, { en: string; ar: string }> = {
  all: { en: "Place", ar: "مكان" },
  restaurant: { en: "Restaurant", ar: "مطعم" },
  cafe: { en: "Cafe", ar: "مقهى" },
  coworking: { en: "Coworking & Meeting Room", ar: "مساحة عمل وغرفة اجتماعات" },
  events: { en: "Events & Venue", ar: "فعاليات ومناسبات" },
  gym: { en: "Gym & Fitness", ar: "نادي رياضي" },
  park: { en: "Park & Outdoors", ar: "حديقة ومتنزه" },
  pharmacy: { en: "Pharmacy", ar: "صيدلية" },
  culture: { en: "Culture & Arts", ar: "ثقافة وفنون" },
  shopping: { en: "Shopping", ar: "تسوق" },
};

const GOOGLE_TYPES: Record<PlaceCategory, string[]> = {
  all: ["restaurant", "cafe", "park", "gym", "pharmacy", "museum", "event_venue"],
  restaurant: ["restaurant", "meal_takeaway", "bakery"],
  cafe: ["cafe", "coffee_shop", "tea_house"],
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
    '["amenity"~"restaurant|cafe|pharmacy|events_venue|theatre|cinema|arts_centre|community_centre|conference_centre"]',
    '["leisure"~"park|fitness_centre|sports_centre|garden"]',
    '["office"="coworking"]',
  ],
  restaurant: ['["amenity"~"restaurant|fast_food|food_court"]'],
  cafe: ['["amenity"~"cafe|ice_cream"]'],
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

export function buildDirectionsUrl(lat: number, lng: number, name?: string): string {
  const dest = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  const params = new URLSearchParams({ api: "1", destination: dest });
  if (name) params.set("destination_place_id", "");
  params.delete("destination_place_id");
  return `https://www.google.com/maps/dir/?${params.toString()}`;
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

  const searchCache = new TtlCache<Omit<PlacesSearchResponse, "cached">>();
  const geocodeCache = new TtlCache<GeocodeHit[]>();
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

  async function fetchJson(url: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<unknown> {
    await throttleHost(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers(init.headers);
      if (!headers.has("User-Agent")) headers.set("User-Agent", userAgent);
      if (!headers.has("Accept")) headers.set("Accept", "application/json");
      const res = await fetchImpl(url, { ...init, headers, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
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

    // 1. Try Photon (fast, free, OSM-backed)
    try {
      const params = new URLSearchParams({ q: clean, limit: "6", lang: lang === "ar" ? "en" : "en" });
      const data = await fetchJson(`https://photon.komoot.io/api?${params.toString()}`, {}, 8_000) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: { name?: string; city?: string; county?: string; state?: string; country?: string; countrycode?: string };
        }>;
      };
      const hits: GeocodeHit[] = [];
      for (const f of data.features ?? []) {
        const coords = f.geometry?.coordinates;
        if (!coords || coords.length < 2) continue;
        const [lng, lat] = coords;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const p = f.properties ?? {};
        const city = p.city || p.name || p.county || p.state || clean;
        const country = p.country || "";
        const countryCode = (p.countrycode || "").toUpperCase();
        const label = [p.name, p.city && p.city !== p.name ? p.city : null, country].filter(Boolean).join(", ") || clean;
        hits.push({ label, city, country, countryCode, lat, lng });
      }
      if (hits.length > 0) {
        geocodeCache.set(cacheKey, hits, geocodeCacheTtlMs, now().getTime());
        return hits;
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
        limit: "5",
        "accept-language": lang,
      });
      const rows = await fetchJson(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {}, 8_000) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
        address?: { city?: string; town?: string; village?: string; state?: string; country?: string; country_code?: string };
      }>;
      const hits: GeocodeHit[] = [];
      for (const r of Array.isArray(rows) ? rows : []) {
        const lat = Number(r.lat);
        const lng = Number(r.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const addr = r.address ?? {};
        const city = addr.city || addr.town || addr.village || addr.state || clean;
        const country = addr.country || "";
        const countryCode = (addr.country_code || "").toUpperCase();
        const label = (r.display_name || [city, country].filter(Boolean).join(", ")).slice(0, 120);
        hits.push({ label, city, country, countryCode, lat, lng });
      }
      if (hits.length > 0) {
        geocodeCache.set(cacheKey, hits, geocodeCacheTtlMs, now().getTime());
      }
      return hits;
    } catch {
      return [];
    }
  }

  async function searchGooglePlaces(
    center: { lat: number; lng: number },
    category: PlaceCategory,
    query: string,
    radiusMeters: number,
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
              radius: radiusMeters,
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
              radius: radiusMeters,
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
      }>;
    };

    const results: PlaceResult[] = [];
    for (const p of data.places ?? []) {
      const name = p.displayName?.text?.trim();
      const lat = p.location?.latitude;
      const lng = p.location?.longitude;
      if (!name || typeof lat !== "number" || typeof lng !== "number") continue;
      const resolvedCat = inferCategoryFromGoogleTypes(p.types ?? [], category);
      const priceLevel = googlePriceLevelToNumber(p.priceLevel);
      const website = sanitizeHttpUrl(p.websiteUri);
      const hoursList = p.regularOpeningHours?.weekdayDescriptions;
      results.push({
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
        mapsUrl: sanitizeHttpUrl(p.googleMapsUri) ?? buildDirectionsUrl(lat, lng, name),
        source: "google",
        sourceUrl: sanitizeHttpUrl(p.googleMapsUri),
      });
    }
    return results.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0)).slice(0, limit);
  }

  async function searchOsmPlaces(
    center: { lat: number; lng: number },
    category: PlaceCategory,
    query: string,
    radiusMeters: number,
    lang: "en" | "ar",
    limit: number,
  ): Promise<PlaceResult[]> {
    const cleanQuery = query.trim().toLowerCase();
    const results: PlaceResult[] = [];
    const seen = new Set<string>();

    // When user typed a specific text query, also query Photon biased around center
    if (cleanQuery) {
      try {
        const params = new URLSearchParams({
          q: query.trim(),
          lat: center.lat.toFixed(5),
          lon: center.lng.toFixed(5),
          limit: String(Math.min(18, limit)),
        });
        const photon = await fetchJson(`https://photon.komoot.io/api?${params.toString()}`, {}, 8_000) as {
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
        for (const f of photon.features ?? []) {
          const coords = f.geometry?.coordinates;
          const p = f.properties ?? {};
          if (!coords || !p.name) continue;
          const [lng, lat] = coords;
          const dist = haversineMeters(center.lat, center.lng, lat, lng);
          if (dist > Math.max(radiusMeters * 3, 40_000)) continue;
          const key = `${p.name.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const tags: Record<string, string> = {};
          if (p.osm_key && p.osm_value) tags[p.osm_key] = p.osm_value;
          const resolvedCat = inferCategoryFromOsmTags(tags, category);
          const address = [
            p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street,
            p.district,
            p.city,
          ].filter(Boolean).join(", ") || null;
          results.push({
            id: `osm:p:${p.osm_id ?? key}`,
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
            mapsUrl: buildDirectionsUrl(lat, lng, p.name),
            source: "osm",
            sourceUrl: p.osm_id ? `https://www.openstreetmap.org/node/${p.osm_id}` : null,
          });
        }
      } catch {
        // Continue to Overpass
      }
    }

    // Overpass API query for rich tagged POIs (phone, website, opening_hours, cuisine, menu)
    const filters = OVERPASS_FILTERS[category];
    const clampedRadius = Math.min(radiusMeters, 15_000);
    const clauses = filters
      .map((f) => `  node${f}(around:${clampedRadius},${center.lat.toFixed(5)},${center.lng.toFixed(5)});\n  way${f}(around:${clampedRadius},${center.lat.toFixed(5)},${center.lng.toFixed(5)});`)
      .join("\n");
    const overpassQuery = `[out:json][timeout:10];\n(\n${clauses}\n);\nout center ${Math.min(45, limit * 2)};`;

    try {
      const data = await fetchJson(
        "https://overpass-api.de/api/interpreter",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: new URLSearchParams({ data: overpassQuery }).toString(),
        },
        12_000,
      ) as {
        elements?: Array<{
          type?: string;
          id?: number;
          lat?: number;
          lon?: number;
          center?: { lat?: number; lon?: number };
          tags?: Record<string, string>;
        }>;
      };

      for (const el of data.elements ?? []) {
        const tags = el.tags ?? {};
        const name = (lang === "ar" ? tags["name:ar"] || tags.name : tags["name:en"] || tags.name)?.trim();
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        if (!name || typeof lat !== "number" || typeof lng !== "number") continue;
        if (cleanQuery) {
          const haystack = [name, tags.name, tags["name:en"], tags["name:ar"], tags.cuisine, tags.amenity, tags.description]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(cleanQuery)) continue;
        }
        const key = `${name.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const resolvedCat = inferCategoryFromOsmTags(tags, category);
        const website = sanitizeHttpUrl(tags.website || tags["contact:website"] || tags.url);
        const menuUrl = sanitizeHttpUrl(tags["website:menu"] || tags.menu);
        const phone = (tags.phone || tags["contact:phone"] || tags["contact:mobile"] || "").trim() || null;
        const osmType = el.type === "way" ? "way" : "node";
        results.push({
          id: `osm:${osmType}:${el.id ?? key}`,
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
          mapsUrl: buildDirectionsUrl(lat, lng, name),
          source: "osm",
          sourceUrl: el.id ? `https://www.openstreetmap.org/${osmType}/${el.id}` : null,
        });
      }
    } catch {
      // If Overpass is temporarily busy, return any Photon hits we already collected
    }

    return results
      .sort((a, b) => {
        // Prefer richer entries (with phone/website/hours) when distance is close
        const aRich = (a.phone ? 1 : 0) + (a.website ? 1 : 0) + (a.openingHours ? 1 : 0);
        const bRich = (b.phone ? 1 : 0) + (b.website ? 1 : 0) + (b.openingHours ? 1 : 0);
        const aScore = (a.distanceMeters ?? 9999) - aRich * 120;
        const bScore = (b.distanceMeters ?? 9999) - bRich * 120;
        return aScore - bScore;
      })
      .slice(0, limit);
  }

  async function search(input: PlacesSearchInput): Promise<PlacesSearchResponse> {
    const category: PlaceCategory = input.category && PLACE_CATEGORIES.includes(input.category) ? input.category : "all";
    const lang: "en" | "ar" = input.lang === "ar" ? "ar" : "en";
    const radiusMeters = Math.min(MAX_RADIUS, Math.max(300, Math.round(input.radiusMeters ?? DEFAULT_RADIUS)));
    const limit = Math.min(40, Math.max(1, Math.round(input.limit ?? DEFAULT_LIMIT)));
    const query = (input.query ?? "").trim();
    const area = (input.area ?? "").trim();

    let center: { lat: number; lng: number } | null =
      typeof input.lat === "number" && typeof input.lng === "number" && Number.isFinite(input.lat) && Number.isFinite(input.lng)
        ? { lat: input.lat, lng: input.lng }
        : null;
    let areaLabel: string | null = area || null;

    if (!center && area) {
      const hits = await geocode(area, lang);
      if (hits[0]) {
        center = { lat: hits[0].lat, lng: hits[0].lng };
        areaLabel = hits[0].label;
      }
    }

    if (!center) {
      // Default to Amman, Jordan if neither coordinates nor area could be resolved
      center = { lat: 31.9539, lng: 35.9106 };
      areaLabel = areaLabel || (lang === "ar" ? "عمّان، الأردن" : "Amman, Jordan");
    }

    const cacheKey = [
      Boolean(deps.googleApiKey?.trim()) ? "g" : "o",
      center.lat.toFixed(3),
      center.lng.toFixed(3),
      category,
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

    if (deps.googleApiKey?.trim()) {
      try {
        places = await searchGooglePlaces(center, category, query, radiusMeters, lang, limit);
        provider = "google";
      } catch {
        fallbackUsed = true;
        places = await searchOsmPlaces(center, category, query, radiusMeters, lang, limit);
        provider = "osm";
      }
    } else {
      places = await searchOsmPlaces(center, category, query, radiusMeters, lang, limit);
      provider = "osm";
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
    clearCache: () => {
      searchCache.clear();
      geocodeCache.clear();
    },
  };
}
