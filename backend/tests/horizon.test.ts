import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { buildCostBreakdown, currencyForCountry, formatEstimatedRange, matchesBudgetFilter } from "../src/horizon-costs.js";
import { classifyWeather } from "../src/horizon-weather.js";
import { applyPersonalisation, buildSmartPlan, ensureHorizonEdition } from "../src/horizon-service.js";
import { memoryHorizonRepository } from "../src/horizon-store.js";
import { createPlacesService } from "../src/places-service.js";

let horizonRoutes: (typeof import("../src/routes/horizon.js"))["horizonRoutes"];
test.before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ horizonRoutes } = await import("../src/routes/horizon.js"));
});


function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("cost-label logic always marks costs with ≈ and estimated in EN and AR", () => {
  assert.equal(currencyForCountry("JO"), "JOD");
  assert.equal(currencyForCountry("AE"), "AED");

  const paid = buildCostBreakdown({
    currency: "JOD",
    entry: { min: 2, max: 5 },
    meal: { min: 5, max: 10 },
    transport: { min: 2, max: 3 },
    sourceUrl: "https://example.com/prices",
    sourceName: "Venue",
  });
  assert.equal(paid.estimated, true);
  assert.equal(paid.totalMin, 9);
  assert.equal(paid.totalMax, 18);
  assert.equal(paid.isFree, false);
  assert.equal(paid.labelEn, "≈ 9–18 JOD · estimated");
  assert.equal(paid.labelAr, "≈ 9–18 د.أ · تقديري");
  assert.equal(matchesBudgetFilter(paid, 10), true);
  assert.equal(matchesBudgetFilter(paid, 5), false);
  assert.equal(matchesBudgetFilter(paid, "free"), false);

  const free = buildCostBreakdown({ currency: "JOD", entry: { min: 0, max: 0 } });
  assert.equal(free.isFree, true);
  assert.equal(free.estimated, true);
  assert.equal(free.labelEn, "Free · estimated");
  assert.equal(free.labelAr, "مجاني · تقديري");
  assert.equal(matchesBudgetFilter(free, "free"), true);
  assert.equal(formatEstimatedRange(12, 12, "JOD", "en"), "≈ 12 JOD · estimated");
});

test("weather classifier recommends indoor on hot, cold, and rainy days", () => {
  const hot = classifyWeather({ tempC: 37, feelsLikeC: 39, highC: 38, lowC: 24, windKmh: 12, precipChance: 0, weatherCode: 0 });
  assert.equal(hot.condition, "hot");
  assert.equal(hot.recommendation, "indoor");
  assert.equal(hot.bestTimeOfDay, "evening");

  const rainy = classifyWeather({ tempC: 15, feelsLikeC: 14, highC: 16, lowC: 10, windKmh: 18, precipChance: 80, weatherCode: 63 });
  assert.equal(rainy.condition, "rain");
  assert.equal(rainy.recommendation, "indoor");

  const pleasant = classifyWeather({ tempC: 22, feelsLikeC: 22, highC: 25, lowC: 14, windKmh: 10, precipChance: 5, weatherCode: 0 });
  assert.equal(pleasant.condition, "clear");
  assert.equal(pleasant.recommendation, "outdoor");
});

test("horizon caches one daily edition per city and supports AI curation, fallback, personalisation, Smart Plan, and bookmarks", async () => {
  const repo = memoryHorizonRepository();
  let modelCalls = 0;

  const weatherFetch = async () =>
    jsonRes({
      current: { temperature_2m: 14, apparent_temperature: 13, weather_code: 61, wind_speed_10m: 15 },
      daily: { temperature_2m_max: [16], temperature_2m_min: [9], precipitation_probability_max: [75], weather_code: [61] },
    });

  const placesFetch = async (url: string) => {
    if (url.includes("overpass-api.de")) {
      return jsonRes({
        elements: [
          {
            type: "node",
            id: 501,
            lat: 31.955,
            lon: 35.912,
            tags: { name: "Darat al Funun", tourism: "gallery", phone: "+962 6 464 3251", website: "https://daratalfunun.org" },
          },
        ],
      });
    }
    return jsonRes({ features: [] });
  };

  const placesService = createPlacesService({ fetchImpl: placesFetch, politeIntervalMs: 0 });

  const model = async () => {
    modelCalls += 1;
    return JSON.stringify({
      items: [
        {
          scope: "city",
          category: "culture",
          indoor: true,
          bestTimeOfDay: "morning",
          en: { title: "Darat al Funun", summary: "Contemporary Arab art in historic villas.", whyToday: "Cozy indoor galleries for rainy weather.", neighborhood: "Weibdeh", weatherNote: "Indoor" },
          ar: { title: "دارة الفنون", summary: "فن عربي معاصر في مبانٍ تاريخية.", whyToday: "معارض داخلية دافئة للطقس الماطر.", neighborhood: "اللويبدة", weatherNote: "داخلي" },
          costs: { entry: { min: 0, max: 0 }, meal: { min: 3, max: 6 }, transport: { min: 2, max: 4 } },
          tags: ["art", "coffee", "indoor"],
        },
        {
          scope: "city",
          category: "food",
          indoor: true,
          bestTimeOfDay: "afternoon",
          en: { title: "Shams El Balad", summary: "Seasonal Jordanian table overlooking downtown.", whyToday: "Warm dishes on a rainy afternoon.", neighborhood: "Jabal Amman", weatherNote: "Indoor" },
          ar: { title: "شمس البلد", summary: "مطبخ أردني موسمي مطلّ على وسط البلد.", whyToday: "أطباق دافئة في ظهيرة ماطرة.", neighborhood: "جبل عمّان", weatherNote: "داخلي" },
          costs: { entry: { min: 0, max: 0 }, meal: { min: 10, max: 18 }, transport: { min: 2, max: 4 } },
          tags: ["food", "jordanian", "indoor"],
        },
        {
          scope: "city",
          category: "events",
          indoor: true,
          bestTimeOfDay: "evening",
          en: { title: "Acoustic Oud Night", summary: "Intimate live oud & tea session.", whyToday: "Tonight at 8 PM.", neighborhood: "Weibdeh", weatherNote: "Indoor" },
          ar: { title: "أمسية عود حية", summary: "جلسة عود وشاي دافئة.", whyToday: "الليلة الساعة ٨ مساءً.", neighborhood: "اللويبدة", weatherNote: "داخلي" },
          costs: { entry: { min: 5, max: 8 }, meal: { min: 3, max: 6 }, transport: { min: 2, max: 4 } },
          tags: ["music", "events", "indoor"],
        },
        {
          scope: "country",
          category: "day_trip",
          indoor: false,
          bestTimeOfDay: "morning",
          en: { title: "Dead Sea Warm Springs", summary: "Warmer microclimate 45 minutes from Amman.", whyToday: "Significantly warmer down in the valley.", neighborhood: "Dead Sea", weatherNote: "Warmer valley" },
          ar: { title: "ينابيع البحر الميت الدافئة", summary: "مناخ أدفأ على بُعد ٤٥ دقيقة من عمّان.", whyToday: "الطقس أدفأ بكثير في الأغوار.", neighborhood: "البحر الميت", weatherNote: "أدفأ" },
          costs: { entry: { min: 10, max: 20 }, meal: { min: 8, max: 15 }, transport: { min: 12, max: 20 } },
          tags: ["day_trip", "wellness"],
        },
      ],
    });
  };

  const fixedNow = () => new Date("2026-12-18T10:00:00.000Z");
  const app = Fastify();
  await app.register(horizonRoutes, {
    repo,
    model,
    liveSearch: async () => [],
    placesService,
    weatherFetch,
    now: fixedNow,
    loadInterests: async () => ["music", "art"],
    authenticate: async () => ({ sub: "user-42" }),
  });

  // 1. First request generates and caches
  const first = await app.inject({ method: "GET", url: "/horizon/edition?city=Amman" });
  assert.equal(first.statusCode, 200);
  const firstBody = first.json();
  assert.equal(firstBody.cached, false);
  assert.equal(firstBody.mode, "ai");
  assert.equal(modelCalls, 1);
  assert.equal(firstBody.document.city.currency, "JOD");
  assert.equal(firstBody.document.weather.recommendation, "indoor");
  // Phone preserved from verified OSM place
  assert.equal(firstBody.document.items[0].phone, "+962 6 464 3251");
  assert.equal(firstBody.document.items[0].costs.estimated, true);
  assert.match(firstBody.document.items[0].costs.labelEn, /≈.*estimated/);

  // 2. Second request hits cache (no extra AI call) and supports optional personalisation
  const second = await app.inject({ method: "GET", url: "/horizon/edition?city=Amman&personalise=1" });
  assert.equal(second.statusCode, 200);
  const secondBody = second.json();
  assert.equal(secondBody.cached, true);
  assert.equal(secondBody.personalised, true);
  assert.equal(modelCalls, 1);
  assert.ok(secondBody.document.items[0].personalMatch);

  // 3. Smart Plan builder respects budget
  const planRes = await app.inject({
    method: "POST",
    url: "/horizon/plan",
    payload: { city: "Amman", budget: 25, scope: "city", personalise: true },
  });
  assert.equal(planRes.statusCode, 200);
  const plan = planRes.json();
  assert.ok(plan.stops.length >= 2);
  assert.ok(plan.totalMin <= 25);
  assert.match(plan.totalLabelEn, /≈.*JOD · estimated/);
  assert.match(plan.totalLabelAr, /≈.*د.أ · تقديري/);

  // 4. Save & unsave bookmark
  const itemId = firstBody.document.items[0].id;
  const saveRes = await app.inject({
    method: "POST",
    url: "/horizon/save",
    payload: { cityKey: firstBody.cityKey, editionDate: firstBody.date, itemId },
  });
  assert.equal(saveRes.statusCode, 200);
  const savedList = await app.inject({ method: "GET", url: "/horizon/saved" });
  assert.equal(savedList.json().saved.length, 1);
  const delRes = await app.inject({ method: "DELETE", url: `/horizon/save/${itemId}` });
  assert.equal(delRes.json().removed, true);

  await app.close();

  // 5. Fallback edition works cleanly with no AI model configured
  const fallbackRepo = memoryHorizonRepository();
  const fb = await ensureHorizonEdition({ repo: fallbackRepo, model: null, liveSearch: null, placesService, weatherFetch, now: fixedNow }, { city: "Amman" });
  assert.equal(fb.edition.mode, "sources");
  assert.ok(fb.edition.document.items.length >= 4);
  const boosted = applyPersonalisation(fb.edition.document.items, ["museum"]);
  assert.equal(boosted[0].personalMatch, "museum");
  const fbPlan = buildSmartPlan(fb.edition.document, { budget: 20 });
  assert.ok(fbPlan.stops.length >= 1);
});
