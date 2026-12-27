process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-must-be-at-least-32-characters-long";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "https://app.example.com";

import assert from "node:assert/strict";
import test from "node:test";
const {
  TravelpayoutsHotelAdapter,
  buildBookingHotelSearchUrl,
  destinationFromQuery,
  placesFromSuggest,
} = await import("../src/concierge-hotels.js");
const { ConciergeBookingService } = await import("../src/concierge-booking.js");
type BookingOption = import("../src/concierge-booking.js").BookingOption;

const amman = {
  blocks: [{
    id: "regions",
    items: [
      { description: "Jordan", right_accessor: { text: "1,666 hotels", type: "text" }, search_params: { country_name: "Jordan", id: "-970362", location_type: "city", title: "Amman", type: "region" }, title: "Amman" },
      { description: "United Kingdom", right_accessor: { text: "16 hotels", type: "text" }, search_params: { country_name: "United Kingdom", id: "-2588244", location_type: "city", title: "Ammanford", type: "region" }, title: "Ammanford" },
    ],
  }],
};

type Call = { url: string; body?: string };

function fakeFetch(opts: { suggest?: unknown; suggestStatus?: number; partner?: string | null } = {}) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
    if (url.startsWith("https://suggest.aviasales.com/")) {
      if (opts.suggestStatus && opts.suggestStatus !== 200) return new Response("nope", { status: opts.suggestStatus });
      return new Response(JSON.stringify(opts.suggest ?? amman), { status: 200 });
    }
    if (url === "https://api.travelpayouts.com/links/v1/create") {
      const body = JSON.parse(String(init?.body)) as { links: Array<{ url: string }> };
      if (opts.partner === null) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({
        result: { links: body.links.map((l) => ({ url: l.url, code: "success", partner_url: opts.partner ?? `https://tp.st/abc123` })) },
      }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return { impl, calls };
}

test("hotel search link is a direct Booking.com search with place, dates, adults and marker", () => {
  const url = new URL(buildBookingHotelSearchUrl({ place: "Amman", country: "Jordan", checkin: "2027-01-10", checkout: "2027-01-12", adults: 2, locale: "en", marker: "424242" }));
  assert.equal(url.origin + url.pathname, "https://www.booking.com/searchresults.html");
  assert.equal(url.searchParams.get("ss"), "Amman, Jordan");
  assert.equal(url.searchParams.get("checkin"), "2027-01-10");
  assert.equal(url.searchParams.get("checkout"), "2027-01-12");
  assert.equal(url.searchParams.get("group_adults"), "2");
  assert.equal(url.searchParams.get("marker"), "424242");
  const ar = new URL(buildBookingHotelSearchUrl({ place: "عمّان", country: "الأردن", checkin: "2027-01-10", checkout: "2027-01-12", adults: 1, locale: "ar" }));
  assert.equal(ar.searchParams.get("lang"), "ar");
  assert.equal(ar.searchParams.get("marker"), null);
});

test("hotel links never use the hotels-api redirect endpoint", async () => {
  const { impl } = fakeFetch();
  const adapter = new TravelpayoutsHotelAdapter("tok", "424242", impl, "777");
  const options = await adapter.search({ category: "hotel", query: "Amman" });
  for (const option of options) assert.doesNotMatch(option.handoffUrl ?? "", /hotels-api|aviasales/);
});

test("destination words are stripped from free-text queries", () => {
  assert.equal(destinationFromQuery("find hotels in Amman"), "Amman");
  assert.equal(destinationFromQuery("فنادق في عمّان"), "عمّان");
});

test("suggest results keep real places, best match first, de-duplicated", () => {
  const places = placesFromSuggest({ blocks: [{ items: [...amman.blocks[0].items, amman.blocks[0].items[0]] }] }, "Amman");
  assert.deepEqual(places.map((p) => p.id), ["-970362", "-2588244"]);
  assert.equal(places[0]!.countText, "1,666 hotels");
  assert.deepEqual(placesFromSuggest({ blocks: [] }, "Nowhere"), []);
});

test("hotel options are real Booking.com searches with the marker and no invented ratings or prices", async () => {
  const { impl } = fakeFetch();
  const adapter = new TravelpayoutsHotelAdapter(undefined, "424242", impl, undefined);
  const options = await adapter.search({ category: "hotel", query: "hotels in Amman", destination: "Amman", date: "2027-01-10", returnDate: "2027-01-12", partySize: 2 });
  assert.equal(options.length, 2);
  assert.equal(options[0]!.title, "Hotels in Amman, Jordan");
  assert.equal(options[0]!.provider, "travelpayouts");
  for (const option of options) {
    assert.equal(option.rating, null);
    assert.equal(option.priceCents, null);
    assert.match(option.handoffUrl ?? "", /^https:\/\/www\.booking\.com\/searchresults\.html\?/);
    assert.match(option.handoffUrl ?? "", /marker=424242/);
    assert.doesNotMatch(option.title, /Top-Rated|Best Value|5-Star/);
  }
  assert.equal(new URL(options[0]!.handoffUrl!).searchParams.get("ss"), "Amman, Jordan");
  assert.equal(options[0]!.providerLabel, "Booking.com");
  assert.match(options[0]!.subtitle, /1,666 hotels/);
});

test("hotel links become tracked partner links when token, marker and project id are set", async () => {
  const { impl, calls } = fakeFetch();
  const adapter = new TravelpayoutsHotelAdapter("tok", "424242", impl, "777");
  const options = await adapter.search({ category: "hotel", query: "Amman", date: "2027-01-10", returnDate: "2027-01-12" });
  assert.ok(options.every((o) => o.handoffUrl === "https://tp.st/abc123"));
  const post = calls.find((c) => c.url.includes("links/v1/create"));
  assert.ok(post?.body?.includes("www.booking.com/searchresults.html"));
});

test("partner link failure keeps the direct marker link", async () => {
  const { impl } = fakeFetch({ partner: null });
  const adapter = new TravelpayoutsHotelAdapter("tok", "424242", impl, "777");
  const options = await adapter.search({ category: "hotel", query: "Amman" });
  assert.match(options[0]!.handoffUrl ?? "", /marker=424242/);
});

test("unknown destination fails honestly instead of inventing cards", async () => {
  const { impl } = fakeFetch({ suggest: { blocks: [] } });
  const adapter = new TravelpayoutsHotelAdapter(undefined, "424242", impl, undefined);
  await assert.rejects(adapter.search({ category: "hotel", query: "zzzzqqq" }), /No hotel destination matched/);
});

test("lookup outage fails honestly", async () => {
  const { impl } = fakeFetch({ suggestStatus: 503 });
  const adapter = new TravelpayoutsHotelAdapter(undefined, "424242", impl, undefined);
  await assert.rejects(adapter.search({ category: "hotel", query: "Amman" }), /unavailable/);
});

test("checkout is always after checkin", async () => {
  const { impl } = fakeFetch();
  const adapter = new TravelpayoutsHotelAdapter(undefined, undefined, impl, undefined);
  const options = await adapter.search({ category: "hotel", query: "Amman", date: "2027-01-10", returnDate: "2027-01-09" });
  assert.match(options[0]!.handoffUrl ?? "", /checkin=2027-01-10&checkout=2027-01-11/);
  assert.doesNotMatch(options[0]!.handoffUrl ?? "", /marker=/);
});

test("hotel handoff has no fabricated confirmation code", async () => {
  const adapter = new TravelpayoutsHotelAdapter(undefined, "424242", fakeFetch().impl, undefined);
  const result = await adapter.confirm({ id: "x", handoffUrl: "https://www.booking.com/searchresults.html?ss=Amman" } as BookingOption);
  assert.equal(result.status, "handoff");
  assert.equal(result.confirmationCode, null);
  assert.match(result.message, /Booking\.com/);
});

function memoryDb() {
  const rows = new Map<string, Record<string, unknown>>();
  let n = 0;
  return {
    conciergeBooking: {
      findUnique: async ({ where }: { where: { idempotencyKey?: string; id?: string } }) => {
        if (where.id) return [...rows.values()].find((r) => r.id === where.id) ?? null;
        return where.idempotencyKey ? rows.get(where.idempotencyKey) ?? null : null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `b${++n}`, subtitle: null, amountCents: null, scheduledAt: null, rating: null, terms: null, handoffUrl: null,
          providerRef: null, confirmationCode: null, selectedOptionId: null, approvedAt: null, confirmedAt: null,
          createdAt: new Date(), ...data,
        };
        rows.set(String(data.idempotencyKey), row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = [...rows.values()].find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      },
    },
  };
}

test("approving a Travelpayouts hotel option goes to the hotel adapter, with no confirmation code", async () => {
  const { impl } = fakeFetch();
  const hotel = new TravelpayoutsHotelAdapter(undefined, "424242", impl, undefined);
  const flightAffiliate = {
    name: "travelpayouts", category: "flight" as const, mode: "deeplink" as const,
    isConfigured: () => true,
    search: async () => [],
    confirm: async () => { throw new Error("flight adapter must not confirm hotel options"); },
  };
  const unused = { name: "x", category: "flight" as const, mode: "deeplink" as const, isConfigured: () => false, search: async () => [], confirm: async () => { throw new Error("unused"); } };
  const service = new ConciergeBookingService(memoryDb() as never, {
    flight: unused, flightAffiliate, flightFallback: unused, restaurant: unused, hotel, ride: unused,
  } as never);
  const proposed = await service.proposeOptions({ userId: "u1", search: { category: "hotel", query: "Amman", destination: "Amman" } });
  assert.equal(proposed.provider, "travelpayouts");
  assert.ok(proposed.options.length > 0);
  const approved = await service.approveBooking({
    userId: "u1", bookingId: proposed.id, selectedOptionId: proposed.options[0]!.id, userApproved: true, idempotencyKey: "k1",
  });
  assert.equal(approved.booking.status, "handoff");
  assert.equal(approved.booking.confirmationCode, null);
  assert.match(approved.message, /Booking\.com/);
});
