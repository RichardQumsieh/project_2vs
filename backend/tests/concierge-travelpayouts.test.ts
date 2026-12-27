process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-must-be-at-least-32-characters-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "https://app.example.com";

import assert from "node:assert/strict";
import test from "node:test";

const {
  ConciergeBookingService,
  DuffelFlightAdapter,
  FlightHandoffAdapter,
  OpenTableAdapter,
  BookingComAdapter,
  RideHandoffAdapter,
} = await import("../src/concierge-booking.js");
const {
  TravelpayoutsFlightAdapter,
  affiliateUrlFromApiLink,
  buildAviasalesSearchUrl,
} = await import("../src/concierge-travelpayouts.js");

type Call = { url: string; headers: Record<string, string> };

function makeMockDb() {
  const rows = new Map<string, any>();
  let seq = 0;
  return {
    conciergeBooking: {
      findUnique: async ({ where }: any) => {
        if (where.id) return rows.get(where.id) ?? null;
        if (where.idempotencyKey) return [...rows.values()].find((r) => r.idempotencyKey === where.idempotencyKey) ?? null;
        return null;
      },
      create: async ({ data }: any) => {
        const row = {
          id: `bk_${++seq}`,
          subtitle: null, amountCents: null, scheduledAt: null, rating: null, terms: null, handoffUrl: null,
          providerRef: null, confirmationCode: null, selectedOptionId: null, approvedAt: null, confirmedAt: null,
          createdAt: new Date(), conversationId: null,
          ...data,
        };
        rows.set(row.id, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = { ...rows.get(where.id), ...data };
        rows.set(where.id, row);
        return row;
      },
      findMany: async () => [...rows.values()],
    },
  };
}

const priceRows = [
  {
    origin: "AMM", destination: "DXB", origin_airport: "AMM", destination_airport: "DXB",
    price: 142, airline: "RJ", flight_number: "612", departure_at: "2027-01-15T08:15:00+03:00",
    transfers: 0, duration: 190, duration_to: 190,
    link: "/search/AMM1501DXB1?t=RJ123",
  },
  {
    origin: "AMM", destination: "DXB", origin_airport: "AMM", destination_airport: "SHJ",
    price: 99.5, airline: "G9", flight_number: "541", departure_at: "2027-01-15T21:40:00+03:00",
    transfers: 1, duration_to: 420,
  },
];

function mockTravelpayoutsFetch(calls: Call[], opts: { exactEmpty?: boolean; fail?: boolean } = {}) {
  return (async (input: any, init: any = {}) => {
    const url = String(input);
    calls.push({ url, headers: (init.headers ?? {}) as Record<string, string> });
    if (url.startsWith("https://autocomplete.travelpayouts.com/places2")) {
      const term = new URL(url).searchParams.get("term") ?? "";
      const table: Record<string, any[]> = {
        amman: [{ type: "city", code: "AMM", name: "Amman" }],
        dubai: [{ type: "city", code: "DXB", name: "Dubai" }],
        "عمّان": [{ type: "city", code: "AMM", name: "عمّان" }],
      };
      return new Response(JSON.stringify(table[term.toLowerCase()] ?? table[term] ?? []), { status: 200 });
    }
    if (url.startsWith("https://api.travelpayouts.com/data/en/airlines.json")) {
      return new Response(JSON.stringify([
        { code: "RJ", name: "Royal Jordanian" },
        { code: "G9", name: null, name_translations: { en: "Air Arabia" } },
      ]), { status: 200 });
    }
    if (url.startsWith("https://api.travelpayouts.com/aviasales/v3/prices_for_dates")) {
      if (opts.fail) return new Response("nope", { status: 500 });
      const departureAt = new URL(url).searchParams.get("departure_at");
      const data = opts.exactEmpty && departureAt === "2027-01-15"
        ? []
        : opts.exactEmpty
          ? priceRows.map((r) => ({ ...r, departure_at: r.departure_at.replace("01-15", "01-17") }))
          : priceRows;
      return new Response(JSON.stringify({ success: true, data, currency: "usd" }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
}

function registry(opts: { duffel?: typeof fetch; duffelToken?: string; tp?: typeof fetch; tpToken?: string }) {
  return {
    flight: new DuffelFlightAdapter(opts.duffelToken, opts.duffel ?? (async () => { throw new Error("duffel should not be called"); }) as typeof fetch),
    flightAffiliate: new TravelpayoutsFlightAdapter(opts.tpToken, "424242", opts.tp ?? (async () => { throw new Error("tp should not be called"); }) as typeof fetch),
    flightFallback: new FlightHandoffAdapter(),
    restaurant: new OpenTableAdapter(),
    hotel: new BookingComAdapter(),
    ride: new RideHandoffAdapter(),
  };
}

test("Aviasales links encode route, DDMM dates, passengers and the partner marker", () => {
  assert.equal(
    buildAviasalesSearchUrl({ origin: "amm", destination: "dxb", departureDate: "2027-01-15", adults: 2, marker: "424242" }),
    "https://www.aviasales.com/search/AMM1501DXB2?marker=424242",
  );
  assert.equal(
    buildAviasalesSearchUrl({ origin: "AMM", destination: "DXB", departureDate: "2027-01-15", returnDate: "2027-01-22" }),
    "https://www.aviasales.com/search/AMM1501DXB22011",
  );
  const fallback = "https://www.aviasales.com/search/AMM1501DXB1";
  assert.equal(
    affiliateUrlFromApiLink("/search/AMM1501DXB1?t=RJ123", "424242", fallback),
    "https://www.aviasales.com/search/AMM1501DXB1?t=RJ123&marker=424242",
  );
  assert.equal(affiliateUrlFromApiLink("https://evil.example/search/X", "424242", fallback), fallback);
  assert.equal(affiliateUrlFromApiLink(undefined, "424242", fallback), fallback);
});

test("Travelpayouts: cached prices become affiliate options with airline names, stops and marker links", async () => {
  const calls: Call[] = [];
  const adapter = new TravelpayoutsFlightAdapter("tp_test_token", "424242", mockTravelpayoutsFetch(calls));
  const options = await adapter.search({
    category: "flight", query: "Amman to Dubai", origin: "Amman", destination: "Dubai", date: "2027-01-15",
  });
  assert.equal(options.length, 2);
  const priceCall = calls.find((c) => c.url.includes("prices_for_dates"))!;
  assert.equal(priceCall.headers["X-Access-Token"], "tp_test_token");
  const q = new URL(priceCall.url).searchParams;
  assert.equal(q.get("origin"), "AMM");
  assert.equal(q.get("destination"), "DXB");
  assert.equal(q.get("departure_at"), "2027-01-15");
  assert.equal(q.get("currency"), "usd");
  assert.ok(!priceCall.url.includes("tp_test_token"), "token must not be in the URL");

  const [first, second] = options as [any, any];
  assert.equal(first.provider, "travelpayouts");
  assert.equal(first.mode, "deeplink");
  assert.equal(first.providerLabel, "Royal Jordanian");
  assert.equal(first.priceLabel, "from USD 142");
  assert.equal(first.priceCents, 14200);
  assert.match(first.subtitle, /2027-01-15 · Direct · 3h 10m/);
  assert.equal(first.timeLabel, "Departs 08:15");
  assert.equal(first.handoffUrl, "https://www.aviasales.com/search/AMM1501DXB1?t=RJ123&marker=424242");
  assert.match(first.terms, /final live price is shown on Aviasales/);
  assert.equal(second.providerLabel, "Air Arabia");
  assert.equal(second.priceLabel, "from USD 99.50");
  assert.match(second.subtitle, /1 stop/);
  // No API link on this row: constructed search link with the marker.
  assert.equal(second.handoffUrl, "https://www.aviasales.com/search/AMM1501DXB1?marker=424242");

  const confirmed = await adapter.confirm(first);
  assert.equal(confirmed.status, "handoff");
  assert.equal(confirmed.confirmationCode, null);
  assert.equal(confirmed.handoffUrl, first.handoffUrl);
});

test("Travelpayouts: widens to the month when the exact date has no cached fares", async () => {
  const calls: Call[] = [];
  const adapter = new TravelpayoutsFlightAdapter("tp_test_token", undefined, mockTravelpayoutsFetch(calls, { exactEmpty: true }));
  const options = await adapter.search({ category: "flight", query: "x", origin: "AMM", destination: "DXB", date: "2027-01-15" });
  const priceCalls = calls.filter((c) => c.url.includes("prices_for_dates")).map((c) => new URL(c.url).searchParams.get("departure_at"));
  assert.deepEqual(priceCalls, ["2027-01-15", "2027-01"]);
  assert.equal(options.length, 2);
  assert.match(options[0]!.subtitle, /nearest cached date to 2027-01-15/);
  assert.ok(!options[0]!.handoffUrl!.includes("marker="), "no marker when TRAVELPAYOUTS_MARKER is unset");
});

test("Travelpayouts: resolves Arabic city names with the Arabic autocomplete locale", async () => {
  const calls: Call[] = [];
  const adapter = new TravelpayoutsFlightAdapter("tp_test_token", "424242", mockTravelpayoutsFetch(calls));
  await adapter.search({ category: "flight", query: "x", origin: "عمّان", destination: "DXB", date: "2027-01-15" });
  const place = calls.find((c) => c.url.includes("places2"))!;
  assert.equal(new URL(place.url).searchParams.get("locale"), "ar");
});

test("Provider layer: Duffel wins when configured; Travelpayouts is used when only its token is set", async () => {
  const duffelFetch = (async () => new Response(JSON.stringify({
    data: { offers: [{ id: "off_1", total_amount: "300.00", total_currency: "USD", owner: { name: "Royal Jordanian" }, slices: [{ segments: [{ departing_at: "2027-01-15T08:15:00Z", arriving_at: "2027-01-15T11:25:00Z" }] }] }] },
  }), { status: 200 })) as typeof fetch;
  const tpCalls: Call[] = [];
  const withDuffel = new ConciergeBookingService(makeMockDb() as any, registry({
    duffel: duffelFetch, duffelToken: "duffel_test", tp: mockTravelpayoutsFetch(tpCalls), tpToken: "tp_test",
  }));
  const duffelProp = await withDuffel.proposeOptions({
    userId: "u1", search: { category: "flight", query: "x", origin: "AMM", destination: "DXB", date: "2027-01-15" },
  });
  assert.equal(duffelProp.options[0]!.provider, "duffel");
  assert.equal(tpCalls.length, 0);

  const onlyTp = new ConciergeBookingService(makeMockDb() as any, registry({ tp: mockTravelpayoutsFetch([]), tpToken: "tp_test" }));
  const tpProp = await onlyTp.proposeOptions({
    userId: "u1", search: { category: "flight", query: "x", origin: "AMM", destination: "DXB", date: "2027-01-15" },
  });
  assert.equal(tpProp.provider, "travelpayouts");
  assert.equal(tpProp.mode, "deeplink");
  assert.equal(tpProp.options.length, 2);

  // Approving an Aviasales option records a handoff with the affiliate link and no fake confirmation code.
  const approved = await onlyTp.approveBooking({
    userId: "u1", bookingId: tpProp.id, selectedOptionId: tpProp.options[1]!.id, userApproved: true, idempotencyKey: "k1",
  });
  assert.equal(approved.booking.status, "handoff");
  assert.equal(approved.booking.provider, "travelpayouts");
  assert.equal(approved.booking.confirmationCode, null);
  assert.equal(approved.booking.handoffUrl, tpProp.options[1]!.handoffUrl);
});

test("Provider layer: falls back to Travelpayouts when Duffel fails, and to generic links when neither is set or both fail", async () => {
  const duffelDown = (async () => new Response("down", { status: 503 })) as typeof fetch;
  const duffelFails = new ConciergeBookingService(makeMockDb() as any, registry({
    duffel: duffelDown, duffelToken: "duffel_test", tp: mockTravelpayoutsFetch([]), tpToken: "tp_test",
  }));
  const viaTp = await duffelFails.proposeOptions({
    userId: "u1", search: { category: "flight", query: "x", origin: "AMM", destination: "DXB", date: "2027-01-15" },
  });
  assert.equal(viaTp.options[0]!.provider, "travelpayouts");

  const neither = new ConciergeBookingService(makeMockDb() as any, registry({}));
  const generic = await neither.proposeOptions({
    userId: "u2", search: { category: "flight", query: "x", origin: "Amman", destination: "Dubai", date: "2027-01-15" },
  });
  assert.ok(generic.options.length >= 2);
  assert.ok(generic.options.every((o) => o.provider === "flight_handoff"));

  const tpDown = new ConciergeBookingService(makeMockDb() as any, registry({ tp: mockTravelpayoutsFetch([], { fail: true }), tpToken: "tp_test" }));
  const generic2 = await tpDown.proposeOptions({
    userId: "u3", search: { category: "flight", query: "x", origin: "AMM", destination: "DXB", date: "2027-01-15" },
  });
  assert.ok(generic2.options.every((o) => o.provider === "flight_handoff"));
});

test("Travelpayouts: unresolvable places fall through to the generic flight links", async () => {
  const svc = new ConciergeBookingService(makeMockDb() as any, registry({ tp: mockTravelpayoutsFetch([]), tpToken: "tp_test" }));
  const res = await svc.proposeOptions({
    userId: "u4", search: { category: "flight", query: "x", origin: "Atlantis", destination: "Dubai", date: "2027-01-15" },
  });
  assert.ok(res.options.every((o) => o.provider === "flight_handoff"));
});

test("Travelpayouts partner-links API: converts handoff URLs via links/v1/create when project ID is set and caches them", async () => {
    let linksApiCalls = 0;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.travelpayouts.com/aviasales/v3/prices_for_dates")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                origin: "AMM",
                destination: "DXB",
                origin_airport: "AMM",
                destination_airport: "DXB",
                price: 215,
                airline: "RJ",
                flight_number: "610",
                departure_at: "2027-02-10T09:15:00+03:00",
                transfers: 0,
                duration_to: 185,
                link: "/search/AMM1002DXB1?t=rj610",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://api.travelpayouts.com/data/en/airlines.json") {
        return new Response(JSON.stringify([{ code: "RJ", name: "Royal Jordanian" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://api.travelpayouts.com/links/v1/create") {
        linksApiCalls += 1;
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const links = (capturedBody.links as Array<{ url: string }>) ?? [];
        return new Response(
          JSON.stringify({
            code: "success",
            status: 200,
            result: {
              trs: 197987,
              marker: 339296,
              shorten: false,
              links: links.map((l) => ({
                url: l.url,
                code: "success",
                partner_url: `https://aviasales.tp.st/tracked?src=${encodeURIComponent(l.url)}`,
              })),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const adapter = new TravelpayoutsFlightAdapter("tp-secret-token", "339296", mockFetch, "197987");
    const first = await adapter.search({
      category: "flight",
      origin: "AMM",
      destination: "DXB",
      date: "2027-02-10",
    });

    assert.equal(first.length, 1);
    assert.equal(linksApiCalls, 1);
    assert.equal(capturedHeaders["X-Access-Token"], "tp-secret-token");
    assert.equal(capturedBody.trs, 197987);
    assert.equal(capturedBody.marker, 339296);
    assert.equal(capturedBody.shorten, false);
    assert.ok(first[0].handoffUrl.startsWith("https://aviasales.tp.st/tracked?src="));

    // Second search with same URL should hit cache and not call links/v1/create again.
    const second = await adapter.search({
      category: "flight",
      origin: "AMM",
      destination: "DXB",
      date: "2027-02-10",
    });
    assert.equal(linksApiCalls, 1);
    assert.equal(second[0].handoffUrl, first[0].handoffUrl);
  });

test("Travelpayouts partner-links API: falls back to direct Aviasales ?marker= URL when links/v1/create fails or returns per-link failure", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.travelpayouts.com/aviasales/v3/prices_for_dates")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                origin: "AMM",
                destination: "IST",
                price: 180,
                airline: "TK",
                flight_number: "815",
                departure_at: "2027-03-01T12:00:00+03:00",
                transfers: 0,
                duration_to: 140,
                link: "/search/AMM0103IST1?t=tk815",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://api.travelpayouts.com/data/en/airlines.json") {
        return new Response(JSON.stringify([{ code: "TK", name: "Turkish Airlines" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://api.travelpayouts.com/links/v1/create") {
        return new Response(
          JSON.stringify({
            code: "success",
            status: 200,
            result: {
              links: [
                {
                  url: "https://www.aviasales.com/search/AMM0103IST1?t=tk815",
                  code: "failed",
                  message: "trs is not subscribed for brand",
                  partner_url: "",
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const adapter = new TravelpayoutsFlightAdapter("tp-secret-token", "339296", mockFetch, "197987");
    const opts = await adapter.search({
      category: "flight",
      origin: "AMM",
      destination: "IST",
      date: "2027-03-01",
    });

    assert.equal(opts.length, 1);
    assert.equal(opts[0].handoffUrl, "https://www.aviasales.com/search/AMM0103IST1?t=tk815&marker=339296");
  });

test("Travelpayouts partner-links API: does not call links/v1/create when TRAVELPAYOUTS_PROJECT_ID is omitted", async () => {
    let linksCalled = false;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.travelpayouts.com/aviasales/v3/prices_for_dates")) {
        return new Response(JSON.stringify({ success: true, data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://api.travelpayouts.com/links/v1/create") {
        linksCalled = true;
      }
      return new Response(JSON.stringify([]), { status: 200 });
    };

    const adapter = new TravelpayoutsFlightAdapter("tp-secret-token", "339296", mockFetch, undefined);
    const opts = await adapter.search({
      category: "flight",
      origin: "AMM",
      destination: "DXB",
      date: "2027-02-10",
    });

    assert.equal(linksCalled, false);
    assert.equal(opts.length, 1);
    assert.ok(opts[0].handoffUrl.includes("marker=339296"));
  });
