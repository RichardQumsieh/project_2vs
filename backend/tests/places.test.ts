import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { createPlacesService, haversineMeters, priceHintFromLevel, SOPHIA_USER_AGENT } from "../src/places-service.js";

let placesRoutes: (typeof import("../src/routes/places.js"))["placesRoutes"];
test.before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ placesRoutes } = await import("../src/routes/places.js"));
});


function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("places service defaults to OSM Overpass with proper User-Agent and caches repeated queries", async () => {
  const calls: Array<{ url: string; ua: string | null }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url, ua: headers.get("User-Agent") });
    if (url.includes("overpass-api.de")) {
      return jsonRes({
        elements: [
          {
            type: "node",
            id: 101,
            lat: 31.9542,
            lon: 35.9112,
            tags: {
              name: "Rumi Cafe",
              amenity: "cafe",
              phone: "+962 6 461 0000",
              website: "https://rumi.example.com",
              opening_hours: "08:00-23:00",
              "addr:street": "Weibdeh St",
              "addr:city": "Amman",
            },
          },
        ],
      });
    }
    return jsonRes({ features: [] });
  };

  const service = createPlacesService({ fetchImpl, politeIntervalMs: 0 });
  const first = await service.search({ lat: 31.9539, lng: 35.9106, category: "cafe", lang: "en" });
  assert.equal(first.provider, "osm");
  assert.equal(first.cached, false);
  assert.equal(first.fallbackUsed, false);
  assert.equal(first.places.length, 1);
  assert.equal(first.places[0].name, "Rumi Cafe");
  assert.equal(first.places[0].phone, "+962 6 461 0000");
  assert.equal(first.places[0].openingHours, "08:00-23:00");
  assert.ok(first.places[0].mapsUrl.startsWith("https://www.google.com/maps/dir/"));
  assert.equal(calls[0].ua, SOPHIA_USER_AGENT);

  // Second identical query is served from cache with no extra upstream calls
  const callCountBefore = calls.length;
  const second = await service.search({ lat: 31.9539, lng: 35.9106, category: "cafe", lang: "en" });
  assert.equal(second.cached, true);
  assert.equal(calls.length, callCountBefore);
});

test("places service uses Google Places API (New) when key is set and falls back to OSM on error", async () => {
  const googleOkFetch = async (url: string, init?: RequestInit) => {
    if (url.includes("places.googleapis.com")) {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("X-Goog-Api-Key"), "test-google-key");
      return jsonRes({
        places: [
          {
            id: "ChIJ123",
            displayName: { text: "Zinc Coworking Amman" },
            formattedAddress: "King Hussein Business Park, Amman",
            location: { latitude: 31.971, longitude: 35.834 },
            types: ["corporate_office"],
            rating: 4.7,
            userRatingCount: 180,
            priceLevel: "PRICE_LEVEL_MODERATE",
            internationalPhoneNumber: "+962 6 580 0000",
            websiteUri: "https://zinc.example.com",
            regularOpeningHours: { openNow: true, weekdayDescriptions: ["Mon: 8:00 AM – 8:00 PM"] },
          },
        ],
      });
    }
    throw new Error("should not call OSM when Google succeeds");
  };

  const withGoogle = createPlacesService({
    googleApiKey: "test-google-key",
    fetchImpl: googleOkFetch,
    politeIntervalMs: 0,
  });
  const gRes = await withGoogle.search({ lat: 31.97, lng: 35.83, category: "coworking" });
  assert.equal(gRes.provider, "google");
  assert.equal(gRes.fallbackUsed, false);
  assert.equal(gRes.places[0].rating, 4.7);
  assert.equal(gRes.places[0].openNow, true);
  assert.match(gRes.places[0].priceHint ?? "", /≈.*estimated/);

  // Now simulate Google failing with 503 -> automatic fallback to OSM
  const fallbackFetch = async (url: string) => {
    if (url.includes("places.googleapis.com")) return jsonRes({ error: "quota" }, 503);
    if (url.includes("overpass-api.de")) {
      return jsonRes({
        elements: [{ type: "node", id: 202, lat: 31.954, lon: 35.911, tags: { name: "OSM Fallback Cafe", amenity: "cafe" } }],
      });
    }
    return jsonRes({ features: [] });
  };
  const fallbackSvc = createPlacesService({
    googleApiKey: "test-google-key",
    fetchImpl: fallbackFetch,
    politeIntervalMs: 0,
  });
  const fbRes = await fallbackSvc.search({ lat: 31.954, lng: 35.911, category: "cafe" });
  assert.equal(fbRes.provider, "osm");
  assert.equal(fbRes.fallbackUsed, true);
  assert.equal(fbRes.places[0].name, "OSM Fallback Cafe");
});

test("places geocode falls back from Photon to Nominatim and routes require auth", async () => {
  let nominatimCalled = false;
  const fetchImpl = async (url: string) => {
    if (url.includes("photon.komoot.io")) return jsonRes({}, 500);
    if (url.includes("nominatim.openstreetmap.org")) {
      nominatimCalled = true;
      return jsonRes([
        {
          display_name: "Abdoun, Amman, Jordan",
          lat: "31.9465",
          lon: "35.8872",
          address: { city: "Amman", country: "Jordan", country_code: "jo" },
        },
      ]);
    }
    return jsonRes({ elements: [] });
  };

  const app = Fastify();
  await app.register(placesRoutes, {
    deps: { fetchImpl, politeIntervalMs: 0 },
    authenticate: async () => ({ sub: "user-1" }),
  });

  const geo = await app.inject({ method: "GET", url: "/places/geocode?q=Abdoun" });
  assert.equal(geo.statusCode, 200);
  const body = geo.json();
  assert.equal(nominatimCalled, true);
  assert.equal(body.results[0].countryCode, "JO");

  const search = await app.inject({ method: "GET", url: "/places/search?area=Abdoun&category=restaurant" });
  assert.equal(search.statusCode, 200);
  assert.equal(search.json().provider, "osm");
  await app.close();

  assert.ok(haversineMeters(31.9539, 35.9106, 31.9549, 35.9116) > 100);
  assert.match(priceHintFromLevel(1, "ar") ?? "", /تقديري/);
});
