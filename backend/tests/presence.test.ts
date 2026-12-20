import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";

test.before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ presenceRoutes } = await import("../src/routes/presence.js"));
});
import {
  buildCheckIn,
  buildReliefKit,
  capsuleLocked,
  detectReliefIntent,
  generateVoiceTurn,
  pickQuietPlace,
  snapshotHorizonPlaces,
  tallyVotes,
} from "../src/presence-service.js";
import { memoryPresenceStore } from "../src/presence-store.js";
import { encryptMemoryText } from "../src/sophia-memory.js";

type RoutesMod = typeof import("../src/routes/presence.js");
let presenceRoutes: RoutesMod["presenceRoutes"];

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const sampleItems = [
  {
    id: "real-park",
    category: "outdoors",
    indoor: false,
    en: { title: "Rainbow Street Garden", neighborhood: "Jabal Amman" },
    ar: { title: "حديقة شارع الرينبو", neighborhood: "جبل عمان" },
    costs: { labelEn: "≈ Free · estimated", labelAr: "≈ مجاني · تقديري" },
    photoUrl: null,
    lat: 31.95,
    lng: 35.92,
    mapsUrl: "https://maps.example/park",
    googlePlaceId: "g-park",
  },
  {
    id: "real-cafe",
    category: "food",
    indoor: true,
    en: { title: "Hashem", neighborhood: "Downtown" },
    ar: { title: "هاشم", neighborhood: "البلد" },
    costs: { labelEn: "≈ 2–4 JOD · estimated", labelAr: "≈ 2–4 د.أ · تقديري" },
    photoUrl: null,
    lat: 31.95,
    lng: 35.93,
    mapsUrl: "https://maps.example/hashem",
    googlePlaceId: "g-hashem",
  },
];

test("relief intent detects English and Arabic without treating ordinary chat as distress", () => {
  assert.equal(detectReliefIntent("I feel lonely tonight"), "lonely");
  assert.equal(detectReliefIntent("أشعر بالوحدة"), "lonely");
  assert.equal(detectReliefIntent("I'm so stressed about tomorrow"), "stress");
  assert.equal(detectReliefIntent("this is too much, I'm overwhelmed"), "overwhelm");
  assert.equal(detectReliefIntent("I'm bored"), "bored");
  assert.equal(detectReliefIntent("Let's get coffee later"), "none");
});

test("place snapshots keep only real titled Horizon items and never invent venues", () => {
  const places = snapshotHorizonPlaces(sampleItems, "en", 6);
  assert.equal(places.length, 2);
  assert.equal(places[0]?.title, "Rainbow Street Garden");
  assert.equal(places[0]?.costLabel.includes("estimated"), true);
  const quiet = pickQuietPlace(places, "lonely");
  assert.equal(quiet?.id, "real-park");
  const empty = snapshotHorizonPlaces([{ ...sampleItems[0]!, id: "", en: { title: "", neighborhood: "" } }], "en");
  assert.equal(empty.length, 0);
});

test("relief kits stay honest when no real place is available", () => {
  const kit = buildReliefKit({ intent: "stress", lang: "en", places: [], needsLocation: true });
  assert.equal(kit.place, null);
  assert.equal(kit.needsLocation, true);
  assert.match(kit.honestPlaceNote ?? "", /won't invent|location consent/i);
  assert.equal(kit.soundscape, "rain");
  assert.equal(kit.studioWidget, "breathing");
});

test("check-ins quote saved memory and say when Sophia does not know", () => {
  const known = buildCheckIn({ lang: "en", remembered: "Likes quiet walks", displayName: "Lina Noor" });
  assert.equal(known.knows, true);
  assert.match(known.body, /Likes quiet walks/);
  const unknown = buildCheckIn({ lang: "ar", remembered: null });
  assert.equal(unknown.knows, false);
  assert.match(unknown.body, /لا أعرف/);
});

test("voice turns stay short, crisis-safe, and fall back without a model", async () => {
  const calm = await generateVoiceTurn({ message: "Can we just talk for a minute?", lang: "en" }, null);
  assert.equal(calm.crisis, false);
  assert.ok(calm.reply.length > 10);
  const crisis = await generateVoiceTurn({ message: "I want to kill myself", lang: "en" }, null);
  assert.equal(crisis.crisis, true);
  assert.ok((crisis.helplines ?? []).length >= 4);
});

test("vote tallies ignore unknown place ids", () => {
  const tally = tallyVotes(
    [{ userId: "a", choice: "real-park" }, { userId: "b", choice: "invented" }, { userId: "c", choice: "real-park" }],
    ["real-park", "real-cafe"],
  );
  assert.equal(tally.counts["real-park"], 2);
  assert.equal(tally.leader, "real-park");
  assert.equal(tally.total, 2);
});

test("capsules stay locked until the unlock time", () => {
  const unlock = new Date("2026-12-21T10:00:00Z");
  assert.equal(capsuleLocked(unlock, new Date("2026-12-20T10:00:00Z")), true);
  assert.equal(capsuleLocked(unlock, new Date("2026-12-21T10:00:00Z")), false);
});

test("presence routes persist activities, votes, relief kits and capsules", async () => {
  const store = memoryPresenceStore({ "chat-1": ["user-a", "user-b"] });
  const app = Fastify();
  let currentUser = "user-a";
  await app.register(presenceRoutes, {
    authenticate: async () => ({ sub: currentUser }),
    store,
    model: null,
    encryptionKey: KEY,
    now: () => new Date("2026-12-20T12:00:00Z"),
    loadMemory: async () => "Prefers evening walks",
    loadPlaces: async () => ({ places: snapshotHorizonPlaces(sampleItems, "en"), needsLocation: false }),
  });

  const ambient = await app.inject({ method: "GET", url: "/companion/ambient" });
  assert.equal(ambient.statusCode, 200);
  assert.equal(ambient.json().tokenCost, 0);
  assert.equal(ambient.json().soundscapes.length, 4);

  const voice = await app.inject({ method: "POST", url: "/companion/voice-turn", payload: { message: "Hello Sophia", lang: "en" } });
  assert.equal(voice.statusCode, 200);
  assert.equal(voice.json().dailyLimit, 20);

  const checkIn = await app.inject({ method: "GET", url: "/companion/check-in?lang=en" });
  assert.equal(checkIn.statusCode, 200);
  assert.match(checkIn.json().body, /evening walks/);

  const kit = await app.inject({ method: "POST", url: "/companion/relief-kit", payload: { text: "I feel lonely", lang: "en", lat: 31.95, lng: 35.92 } });
  assert.equal(kit.statusCode, 200);
  assert.equal(kit.json().place.id, "real-park");

  const created = await app.inject({
    method: "POST",
    url: "/conversations/chat-1/activities",
    payload: { kind: "place_vote", lang: "en", lat: 31.95, lng: 35.92 },
  });
  assert.equal(created.statusCode, 200);
  const activityId = created.json().activity.id as string;
  assert.equal(created.json().activity.payload.places.length, 2);

  const vote = await app.inject({
    method: "POST",
    url: `/conversations/chat-1/activities/${activityId}/vote`,
    payload: { choice: "real-cafe" },
  });
  assert.equal(vote.statusCode, 200);
  assert.equal(vote.json().activity.myVote, "real-cafe");

  const fakeVote = await app.inject({
    method: "POST",
    url: `/conversations/chat-1/activities/${activityId}/vote`,
    payload: { choice: "made-up-place" },
  });
  assert.equal(fakeVote.statusCode, 400);

  currentUser = "user-outsider";
  const denied = await app.inject({ method: "GET", url: "/conversations/chat-1/activities" });
  assert.equal(denied.statusCode, 404);
  currentUser = "user-a";

  const plan = await app.inject({
    method: "POST",
    url: "/conversations/chat-1/activities",
    payload: { kind: "day_plan", lang: "en", lat: 31.95, lng: 35.92 },
  });
  assert.equal(plan.statusCode, 200);
  const planId = plan.json().activity.id as string;
  const noted = await app.inject({
    method: "PATCH",
    url: `/conversations/chat-1/activities/${planId}`,
    payload: { note: "Let's start at the garden" },
  });
  assert.equal(noted.statusCode, 200);
  assert.equal(noted.json().activity.payload.notes.length, 1);

  const studio = await app.inject({
    method: "POST",
    url: "/conversations/chat-1/activities",
    payload: { kind: "studio", widget: "breathing", lang: "en" },
  });
  assert.equal(studio.statusCode, 200);
  assert.equal(studio.json().activity.payload.widget, "breathing");

  const sealed = await app.inject({
    method: "POST",
    url: "/capsules",
    payload: { title: "For later", body: "You made it.", unlockAt: "2026-12-21T12:00:00.000Z" },
  });
  assert.equal(sealed.statusCode, 200);
  assert.equal(sealed.json().capsule.locked, true);
  assert.equal(sealed.json().capsule.body, null);
  const capsuleId = sealed.json().capsule.id as string;
  const lockedOpen = await app.inject({ method: "POST", url: `/capsules/${capsuleId}/open` });
  assert.equal(lockedOpen.statusCode, 423);

  await store.createCapsule({
    userId: "user-a",
    title: "Ready",
    ciphertext: encryptMemoryText("Open me", KEY),
    unlockAt: new Date("2026-12-19T12:00:00Z"),
  });
  const listed = await app.inject({ method: "GET", url: "/capsules" });
  const ready = listed.json().capsules.find((row: { title: string }) => row.title === "Ready");
  assert.equal(ready.locked, false);
  assert.equal(ready.body, "Open me");

  await app.close();
});
