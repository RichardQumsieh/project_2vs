/**
 * Travelpayouts (Aviasales) flight adapter for the concierge.
 *
 * Uses the free Aviasales Data API (cached prices found by Aviasales users in the
 * last ~48 hours), NOT the real-time Flight Search API (which needs 50k MAU).
 *   GET https://api.travelpayouts.com/aviasales/v3/prices_for_dates
 *   header X-Access-Token: TRAVELPAYOUTS_TOKEN
 * City / airport names are resolved to IATA codes with the public Aviasales
 * autocomplete API (https://autocomplete.travelpayouts.com/places2).
 *
 * There is no in-app booking or payment: every option carries an affiliate link
 * to the Aviasales search results for that route and date (with the partner
 * marker TRAVELPAYOUTS_MARKER), where the user sees live prices and books.
 */

import type {
  BookingConfirmResult,
  BookingOption,
  BookingProviderAdapter,
  BookingSearchInput,
} from "./concierge-booking.js";
import { env } from "./env.js";

export const TRAVELPAYOUTS_PROVIDER = "travelpayouts";

const PRICES_URL = "https://api.travelpayouts.com/aviasales/v3/prices_for_dates";
const PLACES_URL = "https://autocomplete.travelpayouts.com/places2";
const AIRLINES_URL = "https://api.travelpayouts.com/data/en/airlines.json";
const PARTNER_LINKS_URL = "https://api.travelpayouts.com/links/v1/create";
const AVIASALES_ORIGIN = "https://www.aviasales.com";
const REQUEST_TIMEOUT_MS = 8_000;
const AIRLINE_CACHE_MS = 24 * 60 * 60 * 1000;
const PARTNER_LINK_CACHE_MS = 24 * 60 * 60 * 1000;
const PARTNER_LINK_CACHE_MAX = 500;

export const CACHED_PRICE_NOTE =
  "Recent price found by Aviasales users. The final live price is shown on Aviasales, where you book and pay. Nothing is charged in Sophia.";

type FetchLike = typeof fetch;

type PriceRow = {
  origin?: string;
  destination?: string;
  origin_airport?: string;
  destination_airport?: string;
  price?: number | string;
  airline?: string;
  flight_number?: string | number;
  departure_at?: string;
  return_at?: string;
  transfers?: number;
  return_transfers?: number;
  duration?: number;
  duration_to?: number;
  duration_back?: number;
  link?: string;
};

type PlaceRow = {
  type?: string;
  code?: string;
  name?: string;
  city_code?: string;
  city_name?: string;
};

function isSet(value: string | undefined): value is string {
  return Boolean(value && value.trim().length > 0);
}

function isIsoDate(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
}

function defaultFutureDate(daysAhead = 14): string {
  return new Date(Date.now() + daysAhead * 86_400_000).toISOString().slice(0, 10);
}

/** "2027-01-15" -> "1501" (DDMM, as Aviasales search links encode dates). */
export function ddmm(isoDate: string): string {
  return isoDate.slice(8, 10) + isoDate.slice(5, 7);
}

/**
 * Builds the Aviasales search-results link for a route and date, e.g.
 * https://www.aviasales.com/search/AMM1501DXB1?marker=123456
 * The trailing digit is the number of adult passengers (required by Aviasales).
 */
export function buildAviasalesSearchUrl(input: {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate?: string | null;
  adults?: number;
  marker?: string;
}): string {
  const adults = Math.min(Math.max(Math.round(input.adults ?? 1), 1), 9);
  let path = `${input.origin.toUpperCase()}${ddmm(input.departureDate)}${input.destination.toUpperCase()}`;
  if (input.returnDate && isIsoDate(input.returnDate)) path += ddmm(input.returnDate);
  path += String(adults);
  const url = new URL(`/search/${path}`, AVIASALES_ORIGIN);
  if (isSet(input.marker)) url.searchParams.set("marker", input.marker.trim());
  return url.toString();
}

/**
 * Turns the relative `link` returned by prices_for_dates (e.g.
 * "/search/AMM1501DXB1?t=...") into an absolute Aviasales URL with the marker.
 * Falls back to a constructed search link when the API link is missing or odd.
 */
export function affiliateUrlFromApiLink(link: string | undefined, marker: string | undefined, fallback: string): string {
  if (!link || typeof link !== "string") return fallback;
  let url: URL;
  try {
    url = link.startsWith("http") ? new URL(link) : new URL(link, AVIASALES_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.protocol !== "https:" || !/(^|\.)aviasales\.[a-z.]+$/.test(url.hostname)) return fallback;
  if (!url.pathname.startsWith("/search/")) return fallback;
  if (isSet(marker)) url.searchParams.set("marker", marker.trim());
  return url.toString();
}

function formatDuration(minutes: number | undefined): string | null {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h${m > 0 ? ` ${m}m` : ""}` : `${m}m`;
}

function stopsLabel(stops: number | undefined): string {
  const n = Math.max(0, Math.round(stops ?? 0));
  return n === 0 ? "Direct" : `${n} stop${n > 1 ? "s" : ""}`;
}

function formatPrice(amount: number, currency: string): string {
  const text = amount.toFixed(amount % 1 === 0 ? 0 : 2);
  return `${currency.toUpperCase()} ${text}`;
}

async function fetchWithTimeout(fetchImpl: FetchLike, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

export class TravelpayoutsFlightAdapter implements BookingProviderAdapter {
  readonly name = TRAVELPAYOUTS_PROVIDER;
  readonly category = "flight" as const;
  /** Affiliate handoff: the user books and pays on Aviasales, never in the app. */
  readonly mode = "deeplink" as const;

  private readonly placeCache = new Map<string, string | null>();
  private readonly partnerLinkCache = new Map<string, { url: string; at: number }>();
  private airlineNames: { at: number; map: Map<string, string> } | null = null;

  constructor(
    private readonly token: string | undefined = env.TRAVELPAYOUTS_TOKEN,
    private readonly marker: string | undefined = env.TRAVELPAYOUTS_MARKER,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly projectId: string | undefined = env.TRAVELPAYOUTS_PROJECT_ID,
  ) {}

  isConfigured(): boolean {
    return isSet(this.token);
  }

  /** Resolves a city/airport name or IATA code to an IATA code via Aviasales autocomplete. */
  async resolvePlace(value: string | undefined): Promise<string | null> {
    const raw = (value ?? "").trim();
    if (!raw) return null;
    if (/^[A-Za-z]{3}$/.test(raw)) return raw.toUpperCase();
    // "Amman (AMM)" or "flight to DXB" style input.
    const embedded = raw.match(/\(([A-Za-z]{3})\)/);
    if (embedded) return embedded[1]!.toUpperCase();
    const key = raw.toLowerCase();
    if (this.placeCache.has(key)) return this.placeCache.get(key) ?? null;
    const locale = /\p{Script=Arabic}/u.test(raw) ? "ar" : "en";
    let code: string | null = null;
    try {
      const params = new URLSearchParams({ term: raw, locale });
      params.append("types[]", "city");
      params.append("types[]", "airport");
      const res = await fetchWithTimeout(this.fetchImpl, `${PLACES_URL}?${params.toString()}`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const rows = (await res.json()) as PlaceRow[];
        if (Array.isArray(rows)) {
          const exact = rows.find((r) => (r.name ?? "").toLowerCase() === key || (r.city_name ?? "").toLowerCase() === key);
          const pick = exact ?? rows.find((r) => r.type === "city") ?? rows[0];
          const candidate = pick?.type === "airport" && pick.city_code ? pick.city_code : pick?.code;
          if (candidate && /^[A-Za-z]{3}$/.test(candidate)) code = candidate.toUpperCase();
        }
      }
    } catch {
      code = null;
    }
    this.placeCache.set(key, code);
    return code;
  }

  private async airlineName(code: string | undefined): Promise<string> {
    if (!code) return "Airline";
    const upper = code.toUpperCase();
    const now = Date.now();
    if (!this.airlineNames || now - this.airlineNames.at > AIRLINE_CACHE_MS) {
      try {
        const res = await fetchWithTimeout(this.fetchImpl, AIRLINES_URL, { headers: { Accept: "application/json" } });
        if (res.ok) {
          const rows = (await res.json()) as Array<{ code?: string; name?: string | null; name_translations?: { en?: string } }>;
          const map = new Map<string, string>();
          for (const row of Array.isArray(rows) ? rows : []) {
            const name = row.name_translations?.en || row.name;
            if (row.code && name) map.set(row.code.toUpperCase(), name);
          }
          this.airlineNames = { at: now, map };
        }
      } catch {
        // Names are cosmetic; fall back to the IATA code.
      }
    }
    return this.airlineNames?.map.get(upper) ?? upper;
  }

  private async queryPrices(params: Record<string, string>): Promise<PriceRow[]> {
    const search = new URLSearchParams(params);
    const res = await fetchWithTimeout(this.fetchImpl, `${PRICES_URL}?${search.toString()}`, {
      headers: {
        "X-Access-Token": this.token!.trim(),
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
      },
    });
    if (!res.ok) throw new Error(`Travelpayouts prices_for_dates failed with HTTP ${res.status}`);
    const payload = (await res.json()) as { success?: boolean; data?: PriceRow[]; error?: string | null };
    if (payload.success === false) throw new Error(`Travelpayouts error: ${payload.error ?? "unknown"}`);
    return Array.isArray(payload.data) ? payload.data : [];
  }


  private parsePositiveInt(value: string | undefined): number | null {
    if (!isSet(value)) return null;
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  private stripMarker(rawUrl: string): string {
    try {
      const u = new URL(rawUrl);
      u.searchParams.delete("marker");
      return u.toString();
    } catch {
      return rawUrl;
    }
  }

  /**
   * Converts direct Aviasales URLs into tracked Travelpayouts partner links via
   * POST https://api.travelpayouts.com/links/v1/create when token, marker, and
   * TRAVELPAYOUTS_PROJECT_ID (trs) are all configured. Results are cached.
   * Falls back to the original direct ?marker= URL on any error.
   */
  async convertToPartnerLinks(urls: string[]): Promise<Map<string, string>> {
    const resolved = new Map<string, string>();
    const trs = this.parsePositiveInt(this.projectId);
    const markerNum = this.parsePositiveInt(this.marker);
    if (!isSet(this.token) || trs === null || markerNum === null || urls.length === 0) {
      return resolved;
    }

    const now = Date.now();
    const uncached: Array<{ original: string; clean: string }> = [];
    const seenClean = new Set<string>();

    for (const original of urls) {
      const clean = this.stripMarker(original);
      const cached = this.partnerLinkCache.get(clean);
      if (cached && now - cached.at < PARTNER_LINK_CACHE_MS) {
        resolved.set(original, cached.url);
        continue;
      }
      if (!seenClean.has(clean)) {
        seenClean.add(clean);
        uncached.push({ original, clean });
      }
    }

    if (uncached.length === 0) return resolved;

    // Travelpayouts limits each request to 10 links.
    const batch = uncached.slice(0, 10);
    try {
      const res = await fetchWithTimeout(this.fetchImpl, PARTNER_LINKS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Access-Token": this.token.trim(),
        },
        body: JSON.stringify({
          trs,
          marker: markerNum,
          shorten: false,
          links: batch.map((b) => ({ url: b.clean })),
        }),
      });
      if (!res.ok) return resolved;
      const body = (await res.json()) as {
        code?: string;
        result?: {
          links?: Array<{ url?: string; code?: string; partner_url?: string }>;
        };
      };
      const items = Array.isArray(body.result?.links) ? body.result.links : [];
      const byClean = new Map<string, string>();
      for (const item of items) {
        if (
          item?.code === "success" &&
          typeof item.url === "string" &&
          typeof item.partner_url === "string" &&
          item.partner_url.startsWith("https://")
        ) {
          byClean.set(item.url, item.partner_url);
          if (this.partnerLinkCache.size >= PARTNER_LINK_CACHE_MAX) {
            const oldestKey = this.partnerLinkCache.keys().next().value;
            if (oldestKey !== undefined) this.partnerLinkCache.delete(oldestKey);
          }
          this.partnerLinkCache.set(item.url, { url: item.partner_url, at: now });
        }
      }
      for (const original of urls) {
        if (resolved.has(original)) continue;
        const clean = this.stripMarker(original);
        const partnerUrl = byClean.get(clean);
        if (partnerUrl) resolved.set(original, partnerUrl);
      }
    } catch {
      // Graceful fallback to direct ?marker= URLs.
    }
    return resolved;
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    if (!this.isConfigured()) return [];
    const originText = input.origin || "Amman";
    const destText = input.destination || input.location || input.query;
    const [origin, destination] = await Promise.all([this.resolvePlace(originText), this.resolvePlace(destText)]);
    if (!origin || !destination || origin === destination) return [];

    const departureDate = isIsoDate(input.date) ? input.date : defaultFutureDate(14);
    const returnDate = isIsoDate(input.returnDate) && input.returnDate > departureDate ? input.returnDate : null;
    const currency = (input.currency && /^[A-Za-z]{3}$/.test(input.currency) ? input.currency : "USD").toLowerCase();
    const adults = Math.min(Math.max(Math.round(input.partySize ?? 1), 1), 9);

    const base: Record<string, string> = {
      origin,
      destination,
      currency,
      sorting: "price",
      unique: "false",
      direct: "false",
      limit: "30",
      page: "1",
      one_way: returnDate ? "false" : "true",
    };

    let rows = await this.queryPrices({
      ...base,
      departure_at: departureDate,
      ...(returnDate ? { return_at: returnDate } : {}),
    });
    let exactDate = true;
    if (rows.length === 0) {
      // Nothing cached for that exact day: widen to the month and keep the closest dates.
      exactDate = false;
      rows = await this.queryPrices({
        ...base,
        departure_at: departureDate.slice(0, 7),
        ...(returnDate ? { return_at: returnDate.slice(0, 7) } : {}),
      });
      const target = Date.parse(departureDate);
      rows = rows
        .filter((r) => r.departure_at)
        .sort((a, b) => {
          const da = Math.abs(Date.parse(a.departure_at!.slice(0, 10)) - target);
          const db = Math.abs(Date.parse(b.departure_at!.slice(0, 10)) - target);
          return da - db || Number(a.price ?? 0) - Number(b.price ?? 0);
        });
    }

    const valid = rows.filter((r) => Number(r.price) > 0 && r.departure_at);
    // Cheapest first, but keep a spread of airlines/times rather than duplicates.
    const seen = new Set<string>();
    const picked: PriceRow[] = [];
    for (const row of valid) {
      const k = `${row.airline}|${row.departure_at}|${row.price}`;
      if (seen.has(k)) continue;
      seen.add(k);
      picked.push(row);
      if (picked.length >= 4) break;
    }

    const options: BookingOption[] = [];
    for (const [idx, row] of picked.entries()) {
      const depDate = row.departure_at!.slice(0, 10);
      const depTime = row.departure_at!.slice(11, 16);
      const retDate = returnDate && row.return_at ? row.return_at.slice(0, 10) : null;
      const price = Number(row.price);
      const priceCents = Math.round(price * 100);
      const airline = await this.airlineName(row.airline);
      const from = (row.origin_airport || row.origin || origin).toUpperCase();
      const to = (row.destination_airport || row.destination || destination).toUpperCase();
      const fallbackUrl = buildAviasalesSearchUrl({
        origin,
        destination,
        departureDate: depDate,
        returnDate: retDate,
        adults,
        marker: this.marker,
      });
      const handoffUrl = affiliateUrlFromApiLink(row.link, this.marker, fallbackUrl);
      const duration = formatDuration(returnDate ? row.duration_to : row.duration_to ?? row.duration);
      const stops = stopsLabel(row.transfers);
      const flightNo = row.airline && row.flight_number ? `${row.airline.toUpperCase()} ${row.flight_number}` : null;
      const trip = retDate ? `Round trip · returns ${retDate}` : "One way";
      const subtitleParts = [depDate, stops, duration, trip].filter(Boolean) as string[];
      if (!exactDate && depDate !== departureDate) subtitleParts.push(`nearest cached date to ${departureDate}`);
      options.push({
        id: `tp_${idx + 1}_${from}_${to}_${depDate.replace(/-/g, "")}`,
        category: "flight",
        provider: TRAVELPAYOUTS_PROVIDER,
        providerLabel: airline,
        mode: "deeplink",
        title: `${from} → ${to} · ${airline}${flightNo ? ` (${flightNo})` : ""}`,
        subtitle: subtitleParts.join(" · "),
        priceCents,
        currency: currency.toUpperCase(),
        priceLabel: `from ${formatPrice(price, currency)}`,
        timeLabel: depTime ? `Departs ${depTime}` : depDate,
        rating: null,
        terms: CACHED_PRICE_NOTE,
        handoffUrl,
      });
    }

    if (options.length === 0) {
      // No cached fares at all: still offer the live Aviasales search for this route and date.
      options.push({
        id: `tp_search_${origin}_${destination}_${departureDate.replace(/-/g, "")}`,
        category: "flight",
        provider: TRAVELPAYOUTS_PROVIDER,
        providerLabel: "Aviasales",
        mode: "deeplink",
        title: `${origin} → ${destination} · Live fares on Aviasales`,
        subtitle: `${departureDate}${returnDate ? ` → ${returnDate}` : ""} · No recent cached prices for this route`,
        priceCents: null,
        currency: currency.toUpperCase(),
        priceLabel: "See live price",
        timeLabel: departureDate,
        rating: null,
        terms: "Opens the Aviasales search for this route and date with live prices. You book and pay on Aviasales.",
        handoffUrl: buildAviasalesSearchUrl({ origin, destination, departureDate, returnDate, adults, marker: this.marker }),
      });
    }
    const urls = options.map((o) => o.handoffUrl).filter((u): u is string => typeof u === "string" && u.length > 0);
    const partnerMap = await this.convertToPartnerLinks(urls);
    if (partnerMap.size > 0) {
      for (const opt of options) {
        if (!opt.handoffUrl) continue;
        const partnerUrl = partnerMap.get(opt.handoffUrl);
        if (partnerUrl) opt.handoffUrl = partnerUrl;
      }
    }
    return options;
  }

  async confirm(option: BookingOption): Promise<BookingConfirmResult> {
    return {
      status: "handoff",
      providerRef: option.id,
      confirmationCode: null,
      handoffUrl: option.handoffUrl,
      message: "Opening Aviasales to see live prices and book. Nothing is charged in Sophia.",
    };
  }
}
