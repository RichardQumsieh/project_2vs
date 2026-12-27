/**
 * Travelpayouts hotel adapter for the concierge.
 *
 * There is no live hotel inventory API available to partners any more (the old
 * Hotellook cache/lookup endpoints are gone), so this adapter never lists hotel
 * names, ratings or prices. Instead it offers real Booking.com hotel SEARCH links:
 *
 *   1. The destination is resolved with the public Aviasales hotel suggest API
 *      https://suggest.aviasales.com/hotels/v2/hotellook/suggest
 *      which returns real places (cities, neighbourhoods, landmarks) with ids.
 *   2. Each option links straight to the Booking.com search results for that
 *      place, dates and guests:
 *      https://www.booking.com/searchresults.html?ss=<place>&checkin=...&checkout=...&group_adults=...
 *      The old hotels-api.aviasales.com/v1/redirect endpoint is NOT used: without
 *      browser-like headers it forwarded to unrelated third-party domains.
 *   3. When TRAVELPAYOUTS_TOKEN, TRAVELPAYOUTS_MARKER and
 *      TRAVELPAYOUTS_PROJECT_ID are set, the Booking.com link is converted into a
 *      tracked Travelpayouts partner link through
 *      POST https://api.travelpayouts.com/links/v1/create.
 *
 * If the destination cannot be resolved, the search fails honestly instead of
 * showing invented cards. Nothing is booked or charged in Sophia.
 */

import type {
  BookingConfirmResult,
  BookingOption,
  BookingProviderAdapter,
  BookingSearchInput,
} from "./concierge-booking.js";
import { TRAVELPAYOUTS_PROVIDER } from "./concierge-travelpayouts.js";
import { env } from "./env.js";

const SUGGEST_URL = "https://suggest.aviasales.com/hotels/v2/hotellook/suggest";
const BOOKING_SEARCH_URL = "https://www.booking.com/searchresults.html";
const PARTNER_LINKS_URL = "https://api.travelpayouts.com/links/v1/create";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_OPTIONS = 3;

export const HOTEL_SEARCH_NOTE =
  "Opens the live hotel search for this place and these dates on the partner site, where you see real hotels, prices and reviews and book. Nothing is booked or charged in Sophia.";

type FetchLike = typeof fetch;

type SuggestItem = {
  title?: string;
  description?: string;
  right_accessor?: { text?: string; type?: string };
  search_params?: {
    id?: string | number;
    title?: string;
    country_name?: string;
    location_type?: string;
    type?: string;
  };
};

export type HotelPlace = {
  id: string;
  title: string;
  country: string | null;
  locationType: string | null;
  /** Real count text from the suggest API, e.g. "1,666 hotels". */
  countText: string | null;
};

function isSet(value: string | undefined): value is string {
  return Boolean(value && value.trim().length > 0);
}

function isIsoDate(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
}

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function defaultFutureDate(daysAhead: number): string {
  return new Date(Date.now() + daysAhead * 86_400_000).toISOString().slice(0, 10);
}

function positiveInt(value: string | undefined): number | null {
  if (!isSet(value) || !/^\d+$/.test(value.trim())) return null;
  const n = Number.parseInt(value.trim(), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Normalises a place name for comparison (case, accents, Arabic diacritics). */
export function normalizePlaceName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Removes booking words so "hotels in Amman" resolves to "Amman". */
export function destinationFromQuery(query: string): string {
  return query
    .replace(/\b(hotels?|stays?|rooms?|accommodation|book|booking|find|search|for|in|near|at|a|an|the|me)\b/gi, " ")
    .replace(/(فنادق|فندق|احجز|حجز|ابحث|عن|في)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds the direct Booking.com search link for a resolved place. Booking.com's
 * `ss` text search takes the place name (with its country when known).
 */
export function buildBookingHotelSearchUrl(input: {
  place: string;
  country?: string | null;
  checkin: string;
  checkout: string;
  adults: number;
  locale: string;
  marker?: string;
}): string {
  const url = new URL(BOOKING_SEARCH_URL);
  const place = input.place.trim();
  const country = (input.country ?? "").trim();
  const ss = country && normalizePlaceName(country) !== normalizePlaceName(place) ? `${place}, ${country}` : place;
  url.searchParams.set("ss", ss);
  url.searchParams.set("checkin", input.checkin);
  url.searchParams.set("checkout", input.checkout);
  url.searchParams.set("group_adults", String(Math.min(Math.max(Math.round(input.adults), 1), 8)));
  url.searchParams.set("no_rooms", "1");
  url.searchParams.set("group_children", "0");
  if (input.locale === "ar") url.searchParams.set("lang", "ar");
  // Travelpayouts marker tag, so the click can be tied to the partner account.
  if (isSet(input.marker)) url.searchParams.set("marker", input.marker.trim());
  return url.toString();
}

/** Picks real places from the suggest response, best match for the query first. */
export function placesFromSuggest(payload: unknown, query: string): HotelPlace[] {
  const blocks = (payload as { blocks?: Array<{ items?: SuggestItem[] }> } | null)?.blocks;
  if (!Array.isArray(blocks)) return [];
  const wanted = normalizePlaceName(query);
  const places: HotelPlace[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    for (const item of Array.isArray(block?.items) ? block.items : []) {
      const params = item.search_params ?? {};
      const id = params.id === undefined || params.id === null ? "" : String(params.id).trim();
      const title = (params.title ?? item.title ?? "").trim();
      if (!id || !/^-?\d+$/.test(id) || !title || seen.has(id)) continue;
      seen.add(id);
      const count = item.right_accessor?.type === "text" ? item.right_accessor.text?.trim() || null : null;
      places.push({
        id,
        title,
        country: (params.country_name ?? item.description ?? "").trim() || null,
        locationType: params.location_type?.trim() || null,
        countText: count,
      });
    }
  }
  const score = (place: HotelPlace) => {
    const name = normalizePlaceName(place.title);
    let s = 0;
    if (name === wanted) s += 4;
    else if (wanted && (name.startsWith(wanted) || wanted.startsWith(name))) s += 2;
    if (place.locationType === "city") s += 1;
    return s;
  };
  return places
    .map((place, index) => ({ place, index, score: score(place) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.place);
}

export class TravelpayoutsHotelAdapter implements BookingProviderAdapter {
  readonly name = TRAVELPAYOUTS_PROVIDER;
  readonly category = "hotel" as const;
  readonly mode = "deeplink" as const;

  constructor(
    private readonly token: string | undefined = env.TRAVELPAYOUTS_TOKEN,
    private readonly marker: string | undefined = env.TRAVELPAYOUTS_MARKER,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly projectId: string | undefined = env.TRAVELPAYOUTS_PROJECT_ID,
  ) {}

  /** Hotel search links work for everyone; affiliate tracking is added by the partner-links API when configured. */
  isConfigured(): boolean {
    return true;
  }

  private async suggest(query: string, locale: string): Promise<unknown> {
    const params = new URLSearchParams({ query, lang: locale, lookFor: "both", market: "us" });
    const res = await this.fetchImpl(`${SUGGEST_URL}?${params.toString()}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Hotel destination lookup failed (HTTP ${res.status}).`);
    return res.json();
  }

  private async partnerLink(url: string): Promise<string | null> {
    const trs = positiveInt(this.projectId);
    const markerNum = positiveInt(this.marker);
    if (!isSet(this.token) || trs === null || markerNum === null) return null;
    try {
      const clean = new URL(url);
      clean.searchParams.delete("marker");
      const res = await this.fetchImpl(PARTNER_LINKS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Access-Token": this.token.trim() },
        body: JSON.stringify({ trs, marker: markerNum, shorten: false, links: [{ url: clean.toString() }] }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { result?: { links?: Array<{ code?: string; partner_url?: string }> } };
      const link = body.result?.links?.find((l) => l?.code === "success" && typeof l.partner_url === "string");
      const partner = link?.partner_url;
      if (!partner) return null;
      const parsed = new URL(partner);
      if (parsed.protocol !== "https:") return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    const candidates = [input.destination, input.location, destinationFromQuery(input.query ?? ""), input.query]
      .map((v) => (v ?? "").trim())
      .filter((v, i, all) => v.length > 0 && all.indexOf(v) === i);
    if (candidates.length === 0) throw new Error("Tell me which city or place to search hotels in.");
    const locale = candidates.some((c) => /\p{Script=Arabic}/u.test(c)) ? "ar" : "en";

    let places: HotelPlace[] = [];
    let lookupError: Error | null = null;
    for (const candidate of candidates) {
      try {
        places = placesFromSuggest(await this.suggest(candidate, locale), candidate);
      } catch (error) {
        lookupError = error instanceof Error ? error : new Error("Hotel destination lookup failed.");
        places = [];
      }
      if (places.length > 0) break;
    }
    if (places.length === 0) {
      if (lookupError) throw new Error("The hotel destination lookup is unavailable right now. Please try again.");
      throw new Error(`No hotel destination matched "${candidates[0]}".`);
    }

    const checkin = isIsoDate(input.date) ? input.date : defaultFutureDate(7);
    let checkout = isIsoDate(input.returnDate) ? input.returnDate : addDays(checkin, 1);
    if (checkout <= checkin) checkout = addDays(checkin, 1);
    const adults = Math.min(Math.max(Math.round(input.partySize ?? 2), 1), 8);
    const currency = (input.currency || "USD").toUpperCase();

    // The best match first, then other real places the lookup returned (e.g. neighbourhoods).
    const chosen = places.slice(0, MAX_OPTIONS);
    const options: BookingOption[] = chosen.map((place, index) => {
      const where = place.country && normalizePlaceName(place.country) !== normalizePlaceName(place.title)
        ? `${place.title}, ${place.country}`
        : place.title;
      const direct = buildBookingHotelSearchUrl({ place: place.title, country: place.country, checkin, checkout, adults, locale, marker: this.marker });
      return {
        id: `tp_hotel_${place.id.replace("-", "m")}_${checkin.replace(/-/g, "")}`,
        category: "hotel",
        provider: TRAVELPAYOUTS_PROVIDER,
        providerLabel: "Booking.com",
        mode: "deeplink",
        title: locale === "ar" ? `فنادق في ${where}` : `Hotels in ${where}`,
        subtitle: [
          `${checkin} → ${checkout}`,
          locale === "ar" ? `${adults} ${adults > 1 ? "بالغين" : "بالغ"}` : `${adults} adult${adults > 1 ? "s" : ""}`,
          place.countText,
          index === 0 ? null : place.locationType?.replace(/_/g, " ") ?? null,
        ].filter(Boolean).join(" · "),
        priceCents: null,
        currency,
        priceLabel: locale === "ar" ? "شاهد الأسعار المباشرة" : "See live prices",
        timeLabel: `${checkin} – ${checkout}`,
        rating: null,
        terms: HOTEL_SEARCH_NOTE,
        handoffUrl: direct,
      };
    });

    await Promise.all(options.map(async (option) => {
      if (!option.handoffUrl) return;
      const partner = await this.partnerLink(option.handoffUrl);
      if (partner) option.handoffUrl = partner;
    }));
    return options;
  }

  async confirm(option: BookingOption): Promise<BookingConfirmResult> {
    return {
      status: "handoff",
      providerRef: option.id,
      // A handoff is not a booking, so there is no confirmation code.
      confirmationCode: null,
      handoffUrl: option.handoffUrl,
      message: "Opened the hotel search on Booking.com. Nothing is booked or charged in Sophia until you book there.",
    };
  }
}
