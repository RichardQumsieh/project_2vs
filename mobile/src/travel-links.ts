/**
 * Pure travel-link helpers (no React Native imports, so unit tests can load them).
 * Shared by the concierge booking cards and the unified travel results panel.
 */

import type { BookingOption } from "./concierge-api";

/** Travelpayouts (Aviasales) affiliate flights: cached prices, booking happens on Aviasales. */
export const TRAVELPAYOUTS_PROVIDER = "travelpayouts";
export function isAviasalesOption(opt: Pick<BookingOption, "provider">): boolean {
  return opt.provider === TRAVELPAYOUTS_PROVIDER;
}

/**
 * Only https Aviasales links and tracked Travelpayouts partner links (tp.st,
 * used when TRAVELPAYOUTS_PROJECT_ID is set) are opened from a flight or hotel card.
 */
export function safeAviasalesUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const aviasales = /(^|\.)aviasales\.[a-z.]+$/.test(host);
    const partner = host === "tp.st" || host.endsWith(".tp.st") || host === "tp.media";
    // Hotel searches land on Booking.com directly (never through a redirect endpoint).
    const booking = host === "booking.com" || host.endsWith(".booking.com");
    if (!aviasales && !partner && !booking) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Travelpayouts hotel search offers (Booking.com via the travel partner). */
export function isHotelAffiliateOption(opt: Pick<BookingOption, "provider" | "category">): boolean {
  return opt.provider === TRAVELPAYOUTS_PROVIDER && opt.category === "hotel";
}
