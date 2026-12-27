/**
 * Pure helpers for the unified hotel / flight results panel.
 * No React Native imports, so they are unit-tested directly.
 */

export type TravelBookingLike = {
  id: string;
  category: string;
  options: Array<{
    id: string;
    title: string;
    providerLabel: string;
    priceCents: number | null;
    currency: string;
    priceLabel: string;
    handoffUrl: string | null;
  }>;
};

export type WebResultLike = { title: string; url: string; source: string; snippet: string };

export type TravelTab = "offers" | "web";

/** Travel bookings (hotels, flights) get the unified results panel. */
export function isTravelBooking(booking: { category: string } | null | undefined): boolean {
  return booking?.category === "hotel" || booking?.category === "flight";
}

const TRACKING_PARAMS = /^(utm_[a-z_]+|marker|label|aid|sid|ref|fbclid|gclid)$/i;

/** Canonical form of a URL for de-duplication (https, no www, no tracking params, no trailing slash). */
export function canonicalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const params = [...parsed.searchParams.entries()]
      .filter(([key]) => !TRACKING_PARAMS.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = params.map(([k, v]) => `${k}=${v}`).join("&");
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${host}${path}${query ? `?${query}` : ""}`;
  } catch {
    return null;
  }
}

function titleKey(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Removes duplicate offers (same link or same title from the same provider), keeping the first (affiliate) order. */
export function dedupeOffers<T extends TravelBookingLike["options"][number]>(offers: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const offer of offers) {
    const url = canonicalUrl(offer.handoffUrl);
    const keys = [`t:${titleKey(offer.providerLabel)}|${titleKey(offer.title)}`];
    if (url) keys.push(`u:${url}`);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(offer);
  }
  return out;
}

/** Removes duplicate web results and any web result that is just the same link as an offer. */
export function dedupeWebResults<T extends WebResultLike>(items: readonly T[], offers: readonly { handoffUrl: string | null }[] = []): T[] {
  const seen = new Set<string>();
  for (const offer of offers) {
    const url = canonicalUrl(offer.handoffUrl);
    if (url) seen.add(url);
  }
  const out: T[] = [];
  for (const item of items) {
    const url = canonicalUrl(item.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(item);
  }
  return out;
}

/** Consistent price text: "USD 120", "JOD 45.50"; otherwise the provider's own label unchanged. */
export function formatOfferPrice(
  offer: { priceCents: number | null; currency: string; priceLabel: string },
  locale = "en",
): string {
  if (offer.priceCents === null || !Number.isFinite(offer.priceCents)) return offer.priceLabel;
  const currency = (offer.currency || "USD").toUpperCase();
  const amount = offer.priceCents / 100;
  try {
    const digits = Number.isInteger(amount) ? 0 : undefined;
    const formatted = new Intl.NumberFormat(locale === "ar" ? "ar" : "en-US", {
      minimumFractionDigits: digits ?? 2,
      maximumFractionDigits: 2,
    }).format(amount);
    return locale === "ar" ? `${formatted} ${currency}` : `${currency} ${formatted}`;
  } catch {
    return `${currency} ${amount.toFixed(amount % 1 === 0 ? 0 : 2)}`;
  }
}

/** Which tab to show: offers first whenever there are offers. */
export function initialTravelTab(offerCount: number, webCount: number): TravelTab {
  return offerCount > 0 || webCount === 0 ? "offers" : "web";
}

/**
 * Height available for the results panel: from under the top bar down to above
 * the chat composer (and keyboard), with a sensible minimum.
 */
export function travelPanelMaxHeight(input: {
  screenHeight: number;
  top: number;
  composerHeight: number;
  bottomInset: number;
}): number {
  const available = input.screenHeight - input.top - Math.max(input.composerHeight, 0) - Math.max(input.bottomInset, 8) - 16;
  return Math.max(220, Math.round(available));
}

/** Detects a hotel / flight request so the panel can show a loading skeleton while the turn runs. */
export function looksLikeTravelRequest(text: string): boolean {
  return /\b(hotels?|flights?|stays?|rooms? in|accommodation|airbnb|resorts?)\b/i.test(text)
    || /(فندق|فنادق|رحلة طيران|رحلات طيران|طيران|تذكرة طيران|إقامة)/.test(text);
}
