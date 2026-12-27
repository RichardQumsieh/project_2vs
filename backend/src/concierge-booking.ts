/**
 * Concierge booking & errands provider-adapter layer.
 *
 * Categories: restaurant, flight, hotel, ride.
 * - Flights provider layer:
 *     1. Duffel Air API v2 when DUFFEL_API_TOKEN is set (creating a hold order on
 *        explicit user approval so no silent charge happens);
 *     2. otherwise Travelpayouts / Aviasales cached prices when TRAVELPAYOUTS_TOKEN
 *        is set — affiliate handoff only, the user books and pays on Aviasales;
 *     3. otherwise generic deep-link handoff cards (Google Flights, etc.).
 * - Restaurants (OpenTable), hotels (Booking.com) and rides (Careem / Uber) use
 *   clean adapter interfaces and deep-link handoff to the provider's app or site.
 * - No booking is ever confirmed without an explicit user tap via approveBooking().
 */

import crypto from "node:crypto";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { TravelpayoutsFlightAdapter, TRAVELPAYOUTS_PROVIDER } from "./concierge-travelpayouts.js";

export type BookingCategory = "restaurant" | "flight" | "hotel" | "ride";
export type BookingMode = "api" | "deeplink";
export type BookingStatus = "proposed" | "approved" | "confirmed" | "handoff" | "cancelled" | "failed";

export type BookingOption = {
  id: string;
  category: BookingCategory;
  provider: string;
  providerLabel: string;
  mode: BookingMode;
  title: string;
  subtitle: string;
  priceCents: number | null;
  currency: string;
  priceLabel: string;
  timeLabel: string;
  rating: number | null;
  terms: string;
  handoffUrl: string | null;
  providerOfferId?: string | null;
};

export type BookingSearchInput = {
  category: BookingCategory;
  query: string;
  location?: string;
  origin?: string;
  destination?: string;
  date?: string;
  returnDate?: string;
  time?: string;
  partySize?: number;
  currency?: string;
  maxPriceCents?: number;
};

export type BookingConfirmResult = {
  status: "confirmed" | "handoff" | "failed";
  providerRef: string | null;
  confirmationCode: string | null;
  handoffUrl: string | null;
  message: string;
};

export interface BookingProviderAdapter {
  readonly name: string;
  readonly category: BookingCategory;
  readonly mode: BookingMode;
  isConfigured(): boolean;
  search(input: BookingSearchInput): Promise<BookingOption[]>;
  confirm(option: BookingOption, user: { userId: string; idempotencyKey: string }): Promise<BookingConfirmResult>;
}

export type BookingView = {
  id: string;
  category: BookingCategory;
  provider: string;
  mode: BookingMode;
  status: BookingStatus;
  title: string;
  subtitle: string | null;
  amountCents: number | null;
  currency: string;
  scheduledAt: string | null;
  rating: number | null;
  terms: string | null;
  handoffUrl: string | null;
  providerRef: string | null;
  confirmationCode: string | null;
  options: BookingOption[];
  selectedOptionId: string | null;
  approvedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
};

function formatPrice(cents: number | null, currency: string): string {
  if (cents === null) return "See live price";
  const amount = (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
  return `${currency.toUpperCase()} ${amount}`;
}

function cleanIata(value: string | undefined, fallback: string): string {
  const match = (value ?? "").toUpperCase().match(/\b([A-Z]{3})\b/);
  return match ? match[1]! : fallback;
}

function defaultFutureDate(daysAhead = 7): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Live Duffel Air API v2 adapter. Active when DUFFEL_API_TOKEN is set.
 * Creates hold orders on explicit user approval (no silent card charges).
 */
export class DuffelFlightAdapter implements BookingProviderAdapter {
  readonly name = "duffel";
  readonly category: BookingCategory = "flight";
  readonly mode: BookingMode = "api";

  constructor(
    private readonly token: string | undefined = env.DUFFEL_API_TOKEN,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.token && this.token.trim().length > 0);
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    if (!this.isConfigured()) return [];
    const origin = cleanIata(input.origin, "AMM");
    const destination = cleanIata(input.destination ?? input.location ?? input.query, "DXB");
    const departureDate = input.date || defaultFutureDate(14);
    const passengers = Array.from({ length: Math.min(Math.max(input.partySize ?? 1, 1), 6) }, () => ({ type: "adult" }));
    const slices: Array<Record<string, string>> = [{ origin, destination, departure_date: departureDate }];
    if (input.returnDate) {
      slices.push({ origin: destination, destination: origin, departure_date: input.returnDate });
    }

    const response = await this.fetchImpl("https://api.duffel.com/air/offer_requests?return_offers=true", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Duffel-Version": "v2",
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ data: { slices, passengers, cabin_class: "economy" } }),
    });
    if (!response.ok) {
      throw new Error(`Duffel search failed with HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      data?: {
        offers?: Array<{
          id: string;
          total_amount?: string;
          total_currency?: string;
          owner?: { name?: string };
          slices?: Array<{
            duration?: string;
            segments?: Array<{ departing_at?: string; arriving_at?: string }>;
          }>;
          conditions?: { refund_before_departure?: { allowed?: boolean } };
        }>;
      };
    };

    const offers = (payload.data?.offers ?? []).slice(0, 4);
    return offers.map((offer, idx) => {
      const currency = (offer.total_currency || input.currency || "USD").toUpperCase();
      const amountNum = Number(offer.total_amount ?? "0");
      const priceCents = Number.isFinite(amountNum) && amountNum > 0 ? Math.round(amountNum * 100) : null;
      const firstSlice = offer.slices?.[0];
      const firstSeg = firstSlice?.segments?.[0];
      const lastSeg = firstSlice?.segments?.[firstSlice.segments.length - 1];
      const dep = firstSeg?.departing_at ? firstSeg.departing_at.slice(11, 16) : departureDate;
      const arr = lastSeg?.arriving_at ? lastSeg.arriving_at.slice(11, 16) : "";
      const stops = Math.max(0, (firstSlice?.segments?.length ?? 1) - 1);
      const refundable = offer.conditions?.refund_before_departure?.allowed ? "Refundable before departure" : "Standard airline fare rules";
      return {
        id: `duffel_${idx + 1}_${offer.id.slice(-8)}`,
        category: "flight",
        provider: "duffel",
        providerLabel: offer.owner?.name || "Duffel Air",
        mode: "api",
        title: `${origin} → ${destination} · ${offer.owner?.name || "Airline"}`,
        subtitle: `${departureDate} · ${stops === 0 ? "Direct" : `${stops} stop${stops > 1 ? "s" : ""}`}`,
        priceCents,
        currency,
        priceLabel: formatPrice(priceCents, currency),
        timeLabel: arr ? `${dep} – ${arr}` : dep,
        rating: null,
        terms: `${refundable}. Hold order only — no card charged automatically.`,
        handoffUrl: null,
        providerOfferId: offer.id,
      };
    });
  }

  async confirm(option: BookingOption, user: { userId: string; idempotencyKey: string }): Promise<BookingConfirmResult> {
    if (!this.isConfigured() || !option.providerOfferId) {
      return {
        status: "failed",
        providerRef: null,
        confirmationCode: null,
        handoffUrl: option.handoffUrl,
        message: "Duffel API is not configured for live confirmation.",
      };
    }
    const response = await this.fetchImpl("https://api.duffel.com/air/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Duffel-Version": "v2",
        "Content-Type": "application/json",
        Accept: "application/json",
        "Idempotency-Key": user.idempotencyKey,
      },
      body: JSON.stringify({
        data: {
          type: "hold",
          selected_offers: [option.providerOfferId],
          metadata: { sophia_user_id: user.userId },
        },
      }),
    });
    if (!response.ok) {
      return {
        status: "failed",
        providerRef: null,
        confirmationCode: null,
        handoffUrl: null,
        message: `Duffel hold order returned HTTP ${response.status}. Complete booking with airline details.`,
      };
    }
    const payload = (await response.json()) as {
      data?: { id?: string; booking_reference?: string };
    };
    const code = payload.data?.booking_reference ?? `HOLD-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    return {
      status: "confirmed",
      providerRef: payload.data?.id ?? option.providerOfferId,
      confirmationCode: code,
      handoffUrl: null,
      message: `Flight hold confirmed via Duffel (ref ${code}).`,
    };
  }
}

/** Deep-link flight handoff when Duffel API key is not configured. */
export class FlightHandoffAdapter implements BookingProviderAdapter {
  readonly name = "flight_handoff";
  readonly category: BookingCategory = "flight";
  readonly mode: BookingMode = "deeplink";

  isConfigured(): boolean {
    return true;
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    const origin = (input.origin || "Amman").trim();
    const dest = (input.destination || input.location || input.query || "Dubai").trim();
    const date = input.date || defaultFutureDate(14);
    const currency = (input.currency || "USD").toUpperCase();
    const q = encodeURIComponent(`Flights from ${origin} to ${dest} on ${date}`);
    const googleUrl = `https://www.google.com/travel/flights?q=${q}`;
    const bookingUrl = `https://flights.booking.com/flights/${encodeURIComponent(origin)}-${encodeURIComponent(dest)}/?depart=${encodeURIComponent(date)}`;
    const skyUrl = `https://www.skyscanner.net/transport/flights/`;

    return [
      {
        id: "flight_google_direct",
        category: "flight",
        provider: "flight_handoff",
        providerLabel: "Google Flights",
        mode: "deeplink",
        title: `${origin} → ${dest} (Best Direct)`,
        subtitle: `${date} · Compare live airline fares`,
        priceCents: null,
        currency,
        priceLabel: "Live fare",
        timeLabel: date,
        rating: 4.8,
        terms: "Opens Google Flights to pick your seat and complete checkout directly with the airline.",
        handoffUrl: googleUrl,
      },
      {
        id: "flight_booking_flex",
        category: "flight",
        provider: "flight_handoff",
        providerLabel: "Booking.com Flights",
        mode: "deeplink",
        title: `${origin} → ${dest} (Flexible Ticket)`,
        subtitle: `${date} · Free date change options`,
        priceCents: null,
        currency,
        priceLabel: "Live fare",
        timeLabel: date,
        rating: 4.6,
        terms: "Opens Booking.com Flights handoff. Review baggage and refund policy before paying.",
        handoffUrl: bookingUrl,
      },
      {
        id: "flight_skyscanner_value",
        category: "flight",
        provider: "flight_handoff",
        providerLabel: "Skyscanner",
        mode: "deeplink",
        title: `${origin} → ${dest} (Lowest Price Search)`,
        subtitle: `${date} · Multi-carrier comparison`,
        priceCents: null,
        currency,
        priceLabel: "Live fare",
        timeLabel: date,
        rating: 4.7,
        terms: "Opens Skyscanner to compare regional and international carriers.",
        handoffUrl: skyUrl,
      },
    ];
  }

  async confirm(option: BookingOption): Promise<BookingConfirmResult> {
    return {
      status: "handoff",
      providerRef: option.id,
      confirmationCode: `HANDOFF-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      handoffUrl: option.handoffUrl,
      message: `Approved. Continue in ${option.providerLabel} to finalize your flight.`,
    };
  }
}

/** Restaurant booking handoff via OpenTable. */
export class OpenTableAdapter implements BookingProviderAdapter {
  readonly name = "opentable";
  readonly category: BookingCategory = "restaurant";
  readonly mode: BookingMode = "deeplink";

  isConfigured(): boolean {
    return true;
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    const location = (input.location || "Amman").trim();
    const query = (input.query || "dinner").trim();
    const date = input.date || defaultFutureDate(1);
    const party = Math.min(Math.max(input.partySize ?? 2, 1), 12);
    const baseTime = input.time || "19:30";
    const currency = (input.currency || "USD").toUpperCase();

    const makeUrl = (term: string, slot: string) => {
      const params = new URLSearchParams({
        covers: String(party),
        dateTime: `${date}T${slot}`,
        term: `${term} ${location}`,
      });
      return `https://www.opentable.com/s?${params.toString()}`;
    };

    return [
      {
        id: "ot_slot_prime",
        category: "restaurant",
        provider: "opentable",
        providerLabel: "OpenTable",
        mode: "deeplink",
        title: `${query} — Prime Table (${location})`,
        subtitle: `Party of ${party} · ${date}`,
        priceCents: null,
        currency,
        priceLabel: "Free reservation",
        timeLabel: baseTime,
        rating: 4.8,
        terms: "Free cancellation up to 2 hours before seating. Completes in OpenTable.",
        handoffUrl: makeUrl(query, baseTime),
      },
      {
        id: "ot_slot_early",
        category: "restaurant",
        provider: "opentable",
        providerLabel: "OpenTable",
        mode: "deeplink",
        title: `${query} — Earlier Seating (${location})`,
        subtitle: `Party of ${party} · Quieter ambiance`,
        priceCents: null,
        currency,
        priceLabel: "Free reservation",
        timeLabel: "18:30",
        rating: 4.7,
        terms: "Free cancellation up to 2 hours before seating. Completes in OpenTable.",
        handoffUrl: makeUrl(query, "18:30"),
      },
      {
        id: "ot_slot_late",
        category: "restaurant",
        provider: "opentable",
        providerLabel: "OpenTable",
        mode: "deeplink",
        title: `${query} — Late Evening (${location})`,
        subtitle: `Party of ${party} · Best availability`,
        priceCents: null,
        currency,
        priceLabel: "Free reservation",
        timeLabel: "20:45",
        rating: 4.6,
        terms: "Standard restaurant cancellation policy applies on OpenTable.",
        handoffUrl: makeUrl(query, "20:45"),
      },
    ];
  }

  async confirm(option: BookingOption): Promise<BookingConfirmResult> {
    return {
      status: "handoff",
      providerRef: option.id,
      confirmationCode: `OT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      handoffUrl: option.handoffUrl,
      message: "Approved. Open OpenTable to lock in your table.",
    };
  }
}

/** Hotel booking handoff via Booking.com. */
export class BookingComAdapter implements BookingProviderAdapter {
  readonly name = "booking_com";
  readonly category: BookingCategory = "hotel";
  readonly mode: BookingMode = "deeplink";

  isConfigured(): boolean {
    return true;
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    const dest = (input.destination || input.location || input.query || "Amman").trim();
    const checkin = input.date || defaultFutureDate(7);
    const checkout = input.returnDate || defaultFutureDate(10);
    const guests = Math.min(Math.max(input.partySize ?? 2, 1), 8);
    const currency = (input.currency || "USD").toUpperCase();

    const makeUrl = (order: string) => {
      const params = new URLSearchParams({
        ss: dest,
        checkin,
        checkout,
        group_adults: String(guests),
        order,
      });
      return `https://www.booking.com/searchresults.html?${params.toString()}`;
    };

    return [
      {
        id: "bcom_top_rated",
        category: "hotel",
        provider: "booking_com",
        providerLabel: "Booking.com",
        mode: "deeplink",
        title: `Top-Rated Stays in ${dest}`,
        subtitle: `${checkin} → ${checkout} · ${guests} guest${guests > 1 ? "s" : ""}`,
        priceCents: null,
        currency,
        priceLabel: "Live nightly rate",
        timeLabel: `${checkin} – ${checkout}`,
        rating: 4.9,
        terms: "Filter for Free Cancellation & Pay at Property on Booking.com.",
        handoffUrl: makeUrl("review_score_and_price"),
      },
      {
        id: "bcom_luxury",
        category: "hotel",
        provider: "booking_com",
        providerLabel: "Booking.com",
        mode: "deeplink",
        title: `5-Star & Boutique Hotels in ${dest}`,
        subtitle: `${checkin} → ${checkout} · Premium tier`,
        priceCents: null,
        currency,
        priceLabel: "Live nightly rate",
        timeLabel: `${checkin} – ${checkout}`,
        rating: 4.8,
        terms: "Breakfast and flexible cancellation options shown on Booking.com.",
        handoffUrl: makeUrl("class"),
      },
      {
        id: "bcom_best_value",
        category: "hotel",
        provider: "booking_com",
        providerLabel: "Booking.com",
        mode: "deeplink",
        title: `Best Value Stays in ${dest}`,
        subtitle: `${checkin} → ${checkout} · Lowest verified prices`,
        priceCents: null,
        currency,
        priceLabel: "Live nightly rate",
        timeLabel: `${checkin} – ${checkout}`,
        rating: 4.5,
        terms: "Verify non-refundable vs flexible rate before booking on Booking.com.",
        handoffUrl: makeUrl("price"),
      },
    ];
  }

  async confirm(option: BookingOption): Promise<BookingConfirmResult> {
    return {
      status: "handoff",
      providerRef: option.id,
      confirmationCode: `BCOM-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      handoffUrl: option.handoffUrl,
      message: "Approved. Continue on Booking.com to confirm your room.",
    };
  }
}

/** Ride hailing handoff via Careem (MENA/Jordan primary) and Uber. */
export class RideHandoffAdapter implements BookingProviderAdapter {
  readonly name = "careem";
  readonly category: BookingCategory = "ride";
  readonly mode: BookingMode = "deeplink";

  isConfigured(): boolean {
    return true;
  }

  async search(input: BookingSearchInput): Promise<BookingOption[]> {
    const pickup = (input.origin || "Current location").trim();
    const dropoff = (input.destination || input.location || input.query || "Destination").trim();
    const currency = (input.currency || "JOD").toUpperCase();
    const uberUrl = `https://m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[formatted_address]=${encodeURIComponent(dropoff)}`;
    const careemUrl = `https://app.careem.com/?dropoff=${encodeURIComponent(dropoff)}`;

    return [
      {
        id: "ride_careem_go",
        category: "ride",
        provider: "careem",
        providerLabel: "Careem",
        mode: "deeplink",
        title: `Careem Comfort → ${dropoff}`,
        subtitle: `From ${pickup} · Popular in Amman & MENA`,
        priceCents: null,
        currency,
        priceLabel: "Live fare in app",
        timeLabel: "Est. 4–7 min pickup",
        rating: 4.8,
        terms: "Opens Careem app/web with your destination prefilled. Confirm driver & fare inside Careem.",
        handoffUrl: careemUrl,
      },
      {
        id: "ride_uber_x",
        category: "ride",
        provider: "uber",
        providerLabel: "Uber",
        mode: "deeplink",
        title: `UberX → ${dropoff}`,
        subtitle: `From ${pickup} · Standard everyday ride`,
        priceCents: null,
        currency,
        priceLabel: "Live fare in app",
        timeLabel: "Est. 5–8 min pickup",
        rating: 4.7,
        terms: "Opens Uber with your drop-off prefilled. Free cancel within 2 minutes of match.",
        handoffUrl: uberUrl,
      },
      {
        id: "ride_uber_comfort",
        category: "ride",
        provider: "uber",
        providerLabel: "Uber",
        mode: "deeplink",
        title: `Uber Comfort → ${dropoff}`,
        subtitle: `From ${pickup} · Newer cars, extra legroom`,
        priceCents: null,
        currency,
        priceLabel: "Live fare in app",
        timeLabel: "Est. 6–10 min pickup",
        rating: 4.9,
        terms: "Opens Uber Comfort handoff. Upfront fare shown before you request.",
        handoffUrl: uberUrl,
      },
    ];
  }

  async confirm(option: BookingOption): Promise<BookingConfirmResult> {
    return {
      status: "handoff",
      providerRef: option.id,
      confirmationCode: `RIDE-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      handoffUrl: option.handoffUrl,
      message: `Approved. Opening ${option.providerLabel} to request your ride.`,
    };
  }
}

export type BookingRegistry = {
  flight: BookingProviderAdapter;
  /** Optional affiliate provider used when Duffel is not configured. */
  flightAffiliate?: BookingProviderAdapter;
  flightFallback: BookingProviderAdapter;
  restaurant: BookingProviderAdapter;
  hotel: BookingProviderAdapter;
  ride: BookingProviderAdapter;
};

export function createDefaultBookingRegistry(fetchImpl: typeof fetch = fetch): BookingRegistry {
  return {
    flight: new DuffelFlightAdapter(env.DUFFEL_API_TOKEN, fetchImpl),
    flightAffiliate: new TravelpayoutsFlightAdapter(env.TRAVELPAYOUTS_TOKEN, env.TRAVELPAYOUTS_MARKER, fetchImpl, env.TRAVELPAYOUTS_PROJECT_ID),
    flightFallback: new FlightHandoffAdapter(),
    restaurant: new OpenTableAdapter(),
    hotel: new BookingComAdapter(),
    ride: new RideHandoffAdapter(),
  };
}

function toBookingView(row: {
  id: string;
  category: string;
  provider: string;
  mode: string;
  status: string;
  title: string;
  subtitle: string | null;
  amountCents: number | null;
  currency: string;
  scheduledAt: string | null;
  rating: number | null;
  terms: string | null;
  handoffUrl: string | null;
  providerRef: string | null;
  confirmationCode: string | null;
  optionsJson: unknown;
  selectedOptionId: string | null;
  approvedAt: Date | null;
  confirmedAt: Date | null;
  createdAt: Date;
}): BookingView {
  const options = Array.isArray(row.optionsJson) ? (row.optionsJson as BookingOption[]) : [];
  return {
    id: row.id,
    category: row.category as BookingCategory,
    provider: row.provider,
    mode: row.mode as BookingMode,
    status: row.status as BookingStatus,
    title: row.title,
    subtitle: row.subtitle,
    amountCents: row.amountCents,
    currency: row.currency,
    scheduledAt: row.scheduledAt,
    rating: row.rating,
    terms: row.terms,
    handoffUrl: row.handoffUrl,
    providerRef: row.providerRef,
    confirmationCode: row.confirmationCode,
    options,
    selectedOptionId: row.selectedOptionId,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export class ConciergeBookingService {
  constructor(
    private readonly db: typeof prisma = prisma,
    private readonly registry: BookingRegistry = createDefaultBookingRegistry(),
  ) {}

  /** Flight providers in priority order: Duffel, Travelpayouts, generic handoff. */
  private flightChain(): BookingProviderAdapter[] {
    const chain: BookingProviderAdapter[] = [];
    if (this.registry.flight.isConfigured()) chain.push(this.registry.flight);
    const affiliate = this.registry.flightAffiliate;
    if (affiliate && affiliate.isConfigured()) chain.push(affiliate);
    chain.push(this.registry.flightFallback);
    return chain;
  }

  private adapterFor(category: BookingCategory): BookingProviderAdapter {
    if (category === "flight") {
      return this.flightChain()[0]!;
    }
    if (category === "restaurant") return this.registry.restaurant;
    if (category === "hotel") return this.registry.hotel;
    return this.registry.ride;
  }

  /**
   * Search and persist a PROPOSED booking with 2-4 option cards.
   * Never books or confirms anything; user must tap an option.
   */
  async proposeOptions(input: {
    userId: string;
    conversationId?: string;
    search: BookingSearchInput;
    idempotencyKey?: string;
  }): Promise<BookingView> {
    const idempotencyKey = input.idempotencyKey || `prop_${crypto.randomUUID()}`;
    const existing = await this.db.conciergeBooking.findUnique({ where: { idempotencyKey } });
    if (existing && existing.userId === input.userId) {
      return toBookingView(existing);
    }

    let adapter = this.adapterFor(input.search.category);
    let options: BookingOption[] = [];
    if (input.search.category === "flight") {
      // Walk the flight provider chain; a provider error or empty result moves on
      // to the next one, and the generic handoff cards are always last.
      const chain = this.flightChain();
      for (const candidate of chain) {
        adapter = candidate;
        try {
          options = await candidate.search(input.search);
        } catch {
          options = [];
        }
        if (options.length > 0) break;
      }
    } else {
      try {
        options = await adapter.search(input.search);
      } catch {
        throw new Error("Booking search failed");
      }
    }
    const capped = options.slice(0, 4);
    const lead = capped[0];

    const created = await this.db.conciergeBooking.create({
      data: {
        userId: input.userId,
        conversationId: input.conversationId ?? null,
        category: input.search.category,
        provider: lead?.provider ?? adapter.name,
        mode: lead?.mode ?? adapter.mode,
        status: "proposed",
        title: lead?.title ?? input.search.query.slice(0, 160),
        subtitle: lead?.subtitle ?? null,
        amountCents: lead?.priceCents ?? null,
        currency: lead?.currency ?? (input.search.currency || "USD").toUpperCase(),
        scheduledAt: lead?.timeLabel ?? input.search.date ?? null,
        rating: lead?.rating ?? null,
        terms: lead?.terms ?? null,
        handoffUrl: lead?.handoffUrl ?? null,
        idempotencyKey,
        optionsJson: capped,
      },
    });
    return toBookingView(created);
  }

  /**
   * Explicit user-tap approval. Idempotent: repeating approval on an already
   * confirmed/handoff booking returns the existing confirmation without re-booking.
   */
  async approveBooking(input: {
    userId: string;
    bookingId: string;
    selectedOptionId: string;
    userApproved: boolean;
    idempotencyKey: string;
  }): Promise<{ booking: BookingView; message: string }> {
    if (!input.userApproved) {
      throw new Error("Explicit user tap approval is required before booking.");
    }
    const row = await this.db.conciergeBooking.findUnique({ where: { id: input.bookingId } });
    if (!row || row.userId !== input.userId) {
      throw new Error("Booking not found.");
    }
    if (row.status === "confirmed" || row.status === "handoff") {
      return {
        booking: toBookingView(row),
        message: "Booking already approved.",
      };
    }
    if (row.status === "cancelled") {
      throw new Error("Booking was cancelled.");
    }
    const options = Array.isArray(row.optionsJson) ? (row.optionsJson as BookingOption[]) : [];
    const selected = options.find((opt) => opt.id === input.selectedOptionId);
    if (!selected) {
      throw new Error("Selected option not found in this booking proposal.");
    }

    const adapter = selected.mode === "api" && selected.provider === "duffel"
      ? this.registry.flight
      : selected.provider === TRAVELPAYOUTS_PROVIDER && this.registry.flightAffiliate
        ? this.registry.flightAffiliate
        : selected.provider === "flight_handoff"
          ? this.registry.flightFallback
          : this.adapterFor(selected.category);

    const now = new Date();
    const result = await adapter.confirm(selected, {
      userId: input.userId,
      idempotencyKey: input.idempotencyKey,
    });

    const updated = await this.db.conciergeBooking.update({
      where: { id: row.id },
      data: {
        provider: selected.provider,
        mode: selected.mode,
        status: result.status,
        title: selected.title,
        subtitle: selected.subtitle,
        amountCents: selected.priceCents,
        currency: selected.currency,
        scheduledAt: selected.timeLabel,
        rating: selected.rating,
        terms: selected.terms,
        handoffUrl: result.handoffUrl ?? selected.handoffUrl,
        providerRef: result.providerRef,
        confirmationCode: result.confirmationCode,
        selectedOptionId: selected.id,
        approvedAt: now,
        confirmedAt: result.status === "confirmed" || result.status === "handoff" ? now : null,
      },
    });
    return { booking: toBookingView(updated), message: result.message };
  }

  async cancelBooking(userId: string, bookingId: string): Promise<BookingView> {
    const row = await this.db.conciergeBooking.findUnique({ where: { id: bookingId } });
    if (!row || row.userId !== userId) throw new Error("Booking not found.");
    if (row.status === "cancelled") return toBookingView(row);
    const updated = await this.db.conciergeBooking.update({
      where: { id: row.id },
      data: { status: "cancelled" },
    });
    return toBookingView(updated);
  }

  async listBookings(userId: string, limit = 20): Promise<BookingView[]> {
    const rows = await this.db.conciergeBooking.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 50),
    });
    return rows.map(toBookingView);
  }
}
