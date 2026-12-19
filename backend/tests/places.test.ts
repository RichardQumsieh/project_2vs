import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { buildDirectionsUrl, createPlacesService, haversineMeters, priceHintFromLevel, SOPHIA_USER_AGENT, splitQueryAndArea } from "../src/places-service.js";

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

test("worldwide search geocodes Brooklyn, NY and Lisbon with distinct per-place coordinates and Overpass mirror failover", async () => {
  const fetchImpl = async (url: string) => {
    if (url.includes("photon.komoot.io")) {
      const q = new URL(url).searchParams.get("q") ?? "";
      if (q.toLowerCase().includes("brooklyn")) {
        return jsonRes({
          features: [
            {
              geometry: { coordinates: [-73.9442, 40.6782] },
              properties: { name: "Brooklyn", city: "New York", state: "New York", country: "United States", countrycode: "US", type: "borough" },
            },
          ],
        });
      }
      if (q.toLowerCase().includes("lisbon")) {
        return jsonRes({
          features: [
            {
              geometry: { coordinates: [-9.1393, 38.7223] },
              properties: { name: "Lisbon", city: "Lisbon", country: "Portugal", countrycode: "PT", type: "city" },
            },
          ],
        });
      }
      return jsonRes({ features: [] });
    }
    // Primary Overpass mirror returns 502; secondary mirror succeeds
    if (url.includes("overpass-api.de")) {
      return new Response("502 Gateway Timeout", { status: 502 });
    }
    if (url.includes("overpass.openstreetmap.fr")) {
      return jsonRes({
        elements: [
          {
            type: "node",
            id: 501,
            lat: 40.7145,
            lon: -73.9571,
            tags: {
              name: "Nami Rooftop Sushi",
              amenity: "restaurant",
              cuisine: "sushi;japanese",
              outdoor_seating: "rooftop",
              wikimedia_commons: "File:Sushi_platter.jpg",
            },
          },
          {
            type: "node",
            id: 502,
            lat: 40.6892,
            lon: -73.9857,
            tags: {
              name: "Quiet Bean Cafe",
              amenity: "cafe",
              internet_access: "wlan",
              wikidata: "Q123456",
            },
          },
        ],
      });
    }
    if (url.includes("wikidata.org")) {
      return jsonRes({
        entities: {
          Q123456: {
            claims: {
              P18: [{ mainsnak: { datavalue: { value: "Coffee_house_interior.jpg" } } }],
            },
          },
        },
      });
    }
    return jsonRes({ features: [] });
  };

  const svc = createPlacesService({ fetchImpl, politeIntervalMs: 0 });

  // 1. Free-text with embedded area: "rooftop sushi in Brooklyn, NY"
  const split = splitQueryAndArea("rooftop sushi in Brooklyn, NY");
  assert.equal(split.query, "rooftop sushi");
  assert.equal(split.extractedArea, "Brooklyn, NY");

  const ny = await svc.search({ query: "rooftop sushi in Brooklyn, NY", category: "all" });
  assert.equal(ny.provider, "osm");
  assert.ok(ny.center && Math.abs(ny.center.lat - 40.6782) < 0.01);
  assert.ok(ny.places.length >= 1);
  const sushi = ny.places[0];
  assert.equal(sushi.name, "Nami Rooftop Sushi");
  assert.equal(sushi.lat, 40.7145);
  assert.equal(sushi.lng, -73.9571);
  assert.ok(sushi.mapsUrl.includes("40.714500") && sushi.mapsUrl.includes("-73.957100"));
  assert.ok(sushi.photoUrl?.includes("commons.wikimedia.org/wiki/Special:FilePath/Sushi_platter.jpg"));

  // 2. Multiple places each carry their own distinct coordinates & directions URLs
  const allBk = await svc.search({ area: "Brooklyn, NY", category: "all" });
  assert.equal(allBk.places.length, 2);
  const [p1, p2] = allBk.places;
  assert.notEqual(p1.lat, p2.lat);
  assert.notEqual(p1.lng, p2.lng);
  assert.notEqual(p1.mapsUrl, p2.mapsUrl);
  assert.ok(p1.mapsUrl.includes(p1.lat.toFixed(6)) && p1.mapsUrl.includes(p1.lng.toFixed(6)));
  assert.ok(p2.mapsUrl.includes(p2.lat.toFixed(6)) && p2.mapsUrl.includes(p2.lng.toFixed(6)));
  // Wikidata P18 photo resolved for Quiet Bean Cafe
  const cafe = allBk.places.find((p) => p.name === "Quiet Bean Cafe");
  assert.ok(cafe?.photoUrl?.includes("Coffee_house_interior.jpg"));

  // 3. Lisbon geocoding resolves to Portugal, not Jordan
  const lisbonHits = await svc.geocode("Lisbon", "en");
  assert.equal(lisbonHits[0].countryCode, "PT");
  assert.ok(Math.abs(lisbonHits[0].lat - 38.7223) < 0.05);

  // 4. Unresolvable area returns areaNotFound instead of silently falling back to Amman
  const missing = await svc.search({ area: "ZzzNonExistentPlace999" });
  assert.equal(missing.areaNotFound, true);
  assert.equal(missing.places.length, 0);
  assert.equal(missing.center, null);

  // 5. buildDirectionsUrl always uses exact coordinates
  const dirA = buildDirectionsUrl(38.722312, -9.139345, "Cafe A");
  const dirB = buildDirectionsUrl(38.711901, -9.142211, "Cafe B");
  assert.notEqual(dirA, dirB);
  assert.ok(dirA.includes("38.722312") && dirA.includes("-9.139345"));
  assert.ok(dirB.includes("38.711901") && dirB.includes("-9.142211"));
});

test("Google Places photos are proxied via signed /places/photo route without exposing the API key", async () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const fetchImpl = async (url: string) => {
    if (url.includes("places.googleapis.com/v1/places:search")) {
      return jsonRes({
        places: [
          {
            id: "ChIJLisbon1",
            displayName: { text: "Fabrica Coffee Roasters" },
            formattedAddress: "Rua das Portas de Santo Antao, Lisbon",
            location: { latitude: 38.7155, longitude: -9.1412 },
            types: ["cafe"],
            rating: 4.8,
            userRatingCount: 920,
            photos: [
              { name: "places/ChIJLisbon1/photos/AXCi2Q12345" },
              { name: "places/ChIJLisbon1/photos/AXCi2Q67890" },
            ],
          },
        ],
      });
    }
    if (url.includes("places.googleapis.com/v1/places/ChIJLisbon1/photos/AXCi2Q12345/media")) {
      assert.ok(url.includes("key=super-secret-google-key"));
      return new Response(fakeJpeg, { status: 200, headers: { "Content-Type": "image/jpeg" } });
    }
    return jsonRes({ features: [] });
  };

  const app = Fastify();
  await app.register(placesRoutes, {
    deps: { googleApiKey: "super-secret-google-key", fetchImpl, politeIntervalMs: 0 },
    photoSigningSecret: "unit-test-signing-secret-32-chars",
    authenticate: async () => ({ sub: "user-1" }),
  });

  const searchRes = await app.inject({ method: "GET", url: "/places/search?lat=38.715&lng=-9.141&category=cafe" });
  assert.equal(searchRes.statusCode, 200);
  const body = searchRes.json();
  assert.equal(body.provider, "google");
  assert.equal(body.places[0].photos.length, 2);
  const photoUrl: string = body.places[0].photoUrl;
  assert.ok(photoUrl.includes("/places/photo?"));
  assert.ok(!photoUrl.includes("super-secret-google-key"));

  // Proxy route serves image when signature is valid (without needing auth header for <Image>)
  const photoRes = await app.inject({ method: "GET", url: photoUrl });
  assert.equal(photoRes.statusCode, 200);
  assert.equal(photoRes.headers["content-type"], "image/jpeg");
  assert.ok(photoRes.rawPayload.length === 4);

  // Invalid photo ref is rejected with 400
  const badRef = await app.inject({ method: "GET", url: "/places/photo?ref=../../etc/passwd&w=800&sig=0000000000000000" });
  assert.equal(badRef.statusCode, 400);

  await app.close();
});


test("Google Places API (New) supports >350-char photo refs, returns absolute proxy URLs, and serves photo bytes via skipHttpRedirect without auth", async () => {
  const longPhotoToken = "A".repeat(420) + "_photo.v1=xyz";
  const longPhotoName = `places/ChIJAmmanCafe001/photos/${longPhotoToken}`;
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

  const mockFetch = async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("places.googleapis.com/v1/places:searchText")) {
      return jsonRes({
        places: [
          {
            id: "ChIJAmmanCafe001",
            displayName: { text: "Rumi Cafe" },
            formattedAddress: "Jabal Al Weibdeh, Amman",
            location: { latitude: 31.9565, longitude: 35.9154 },
            types: ["cafe"],
            rating: 4.7,
            userRatingCount: 820,
            priceLevel: "PRICE_LEVEL_MODERATE",
            currentOpeningHours: { openNow: true, weekdayDescriptions: ["Monday: 8:00 AM - 11:00 PM"] },
            photos: [{ name: longPhotoName }],
          },
        ],
      });
    }
    if (url.includes("skipHttpRedirect=true")) {
      return jsonRes({ photoUri: "https://lh3.googleusercontent.com/mock-rumi-photo" });
    }
    if (url === "https://lh3.googleusercontent.com/mock-rumi-photo") {
      return new Response(jpegBytes, { status: 200, headers: { "Content-Type": "image/jpeg" } });
    }
    return new Response("not found", { status: 404 });
  };

  const service = createPlacesService({
    fetchImpl: mockFetch as typeof fetch,
    googleApiKey: "test-google-key",
    photoSigningSecret: process.env.JWT_SECRET,
    publicOrigin: "https://api.sophia-build.com",
    politeIntervalMs: 0,
  });

  const res = await service.search({ query: "Rumi cafe", lat: 31.9539, lng: 35.9106 });
  assert.equal(res.places.length, 1);
  const rumi = res.places[0]!;
  assert.equal(rumi.source, "google");
  assert.equal(rumi.googlePlaceId, "ChIJAmmanCafe001");
  assert.ok(rumi.photoUrl?.startsWith("https://api.sophia-build.com/places/photo?"), `Expected absolute photo URL, got: ${rumi.photoUrl}`);
  assert.ok(rumi.mapsUrl.includes("destination_place_id=ChIJAmmanCafe001"), `Expected place_id in mapsUrl: ${rumi.mapsUrl}`);
  assert.ok(rumi.mapsUrl.includes("Rumi"), `Expected place name in mapsUrl: ${rumi.mapsUrl}`);

  // Verify GET /places/photo serves the >350-char ref with NO Authorization header
  const app = Fastify();
  await app.register(placesRoutes, { deps: { fetchImpl: mockFetch as typeof fetch, googleApiKey: "test-google-key", photoSigningSecret: process.env.JWT_SECRET, publicOrigin: "https://api.sophia-build.com", politeIntervalMs: 0 } });
  const parsedUrl = new URL(rumi.photoUrl!);
  const photoRes = await app.inject({ method: "GET", url: parsedUrl.pathname + parsedUrl.search });
  assert.equal(photoRes.statusCode, 200);
  assert.equal(photoRes.headers["content-type"], "image/jpeg");
  assert.equal(photoRes.headers["cross-origin-resource-policy"], "cross-origin");
  assert.ok(photoRes.rawPayload.length === jpegBytes.length);
  await app.close();
});

test("Google Places falls back to Legacy Places API when Places API (New) returns 403", async () => {
  const legacyRef = "AXCi2Q7_legacy_photo_ref_1234567890";
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

  const mockFetch = async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("places.googleapis.com/v1/")) {
      return jsonRes({ error: { code: 403, message: "Places API (New) has not been used" } }, 403);
    }
    if (url.includes("maps.googleapis.com/maps/api/place/textsearch/json")) {
      return jsonRes({
        status: "OK",
        results: [
          {
            place_id: "ChIJLegacyAmman99",
            name: "Almond Coffee House",
            formatted_address: "Abdoun, Amman",
            geometry: { location: { lat: 31.9461, lng: 35.8879 } },
            types: ["cafe"],
            rating: 4.5,
            user_ratings_total: 410,
            price_level: 2,
            opening_hours: { open_now: true },
            photos: [{ photo_reference: legacyRef }],
          },
        ],
      });
    }
    if (url.includes("maps.googleapis.com/maps/api/place/photo")) {
      return new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } });
    }
    return new Response("not found", { status: 404 });
  };

  const service = createPlacesService({
    fetchImpl: mockFetch as typeof fetch,
    googleApiKey: "test-legacy-only-key",
    photoSigningSecret: process.env.JWT_SECRET,
    publicOrigin: "https://api.sophia-build.com",
    politeIntervalMs: 0,
  });

  const res = await service.search({ query: "coffee", lat: 31.9539, lng: 35.9106 });
  assert.equal(res.places.length, 1);
  assert.equal(res.places[0]!.googlePlaceId, "ChIJLegacyAmman99");
  assert.ok(res.places[0]!.photoUrl?.startsWith("https://api.sophia-build.com/places/photo?"));

  const photo = await service.fetchGooglePhoto(`legacy:${legacyRef}`, 800);
  assert.ok(photo);
  assert.equal(photo!.contentType, "image/png");
  assert.equal(photo!.body.length, pngBytes.length);
});
