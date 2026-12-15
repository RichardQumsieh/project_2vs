import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import Fastify from "fastify";
import {
  JOURNEY_AI_DAILY_LIMIT, acceptCaption, acceptItinerary, acceptNextStop, acceptRecap, buildMembers, canSeeLive, consumeJourneyAi,
  createJourneySchema, createStopSchema, currentStopIndex, isValidCover, itineraryPrompt, itineraryTime, journeyRole, journeyStatus,
  localDate, locationVisible, memoriesReel, nextStopPrompt, onThisDay, recapPrompt, refundJourneyAi, roundLocation, showInFriendsList, startLiveSchema, stopLocationFields,
  type JourneyAiBudget, type StopRecord,
} from "../src/journeys.ts";
import { memoryJourneyStore } from "../src/journey-store.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { journeyRoutes } = await import("../src/routes/journeys.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const T0 = new Date("2026-12-15T08:00:00Z");
const DAY = 86_400_000;
const u = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const OWNER = u(1), FRIEND = u(2), BUDDY = u(3), STRANGER = u(4), GROUPMATE = u(5);
const GROUP = u(900);

function stop(over: Partial<StopRecord> = {}): StopRecord {
  return { id: u(500), journeyId: u(600), authorId: OWNER, place: "Petra Treasury", note: "Morning light", mood: "awe", at: T0, planned: false, lat: 30.32222, lng: 35.45167, precision: "precise", locationExpiresAt: new Date(T0.getTime() + DAY), photoIds: [], caption: null, createdAt: T0, ...over };
}

describe("journeys: validation", () => {
  it("accepts a well-formed journey and rejects bad dates, covers and multi-line titles", () => {
    const base = { title: "Petra & Wadi Rum", startsAt: T0.toISOString(), audience: { kind: "contacts", userIds: [FRIEND] } };
    assert.equal(createJourneySchema.safeParse(base).success, true);
    assert.equal(createJourneySchema.safeParse({ ...base, endsAt: new Date(T0.getTime() - 1000).toISOString() }).success, false);
    assert.equal(createJourneySchema.safeParse({ ...base, title: "two\nlines" }).success, false);
    assert.equal(createJourneySchema.safeParse({ ...base, cover: "gradient:neon" }).success, true);
    assert.equal(createJourneySchema.safeParse({ ...base, cover: "https://evil.example/x.png" }).success, false);
    assert.equal(createJourneySchema.safeParse({ ...base, audience: { kind: "public" } }).success, false, "there is no public audience");
    assert.equal(createJourneySchema.safeParse({ ...base, extra: 1 }).success, false);
    assert.equal(isValidCover("photo:" + u(7)), true);
    assert.equal(isValidCover("gradient:unknown"), false);
  });

  it("bounds stops and live sharing", () => {
    assert.equal(createStopSchema.safeParse({ place: "Wadi Rum camp", location: { lat: 29.57, lng: 35.42, precision: "coarse", keepDays: 7 } }).success, true);
    assert.equal(createStopSchema.safeParse({ place: "x", location: { lat: 99, lng: 0, precision: "coarse" } }).success, false);
    assert.equal(createStopSchema.safeParse({ place: "x", location: { lat: 1, lng: 1, precision: "coarse", keepDays: 365 } }).success, false, "locations expire within 30 days");
    assert.equal(createStopSchema.safeParse({ place: "x", mood: "angry" }).success, false);
    assert.equal(startLiveSchema.safeParse({ precision: "precise", minutes: 60 }).success, true);
    assert.equal(startLiveSchema.safeParse({ precision: "precise", minutes: 13 * 60 }).success, false, "live sharing auto-stops within 12 hours");
    assert.equal(startLiveSchema.safeParse({ precision: "exact", minutes: 60 }).success, false);
  });
});

describe("journeys: privacy rules", () => {
  it("rounds coarse locations to about a kilometre and keeps precise ones", () => {
    assert.deepEqual(roundLocation(30.322219, 35.451674, "coarse"), { lat: 30.32, lng: 35.45 });
    assert.deepEqual(roundLocation(30.322219, 35.451674, "precise"), { lat: 30.32222, lng: 35.45167 });
  });

  it("expires stop locations and hides them once expired", () => {
    const fields = stopLocationFields({ lat: 30.3, lng: 35.4, precision: "coarse", keepDays: 1 }, T0);
    assert.equal(fields.locationExpiresAt?.toISOString(), new Date(T0.getTime() + DAY).toISOString());
    assert.equal(stopLocationFields(null, T0).lat, null);
    assert.equal(stopLocationFields({ lat: 1, lng: 1, precision: "precise" }, T0).locationExpiresAt?.getTime(), T0.getTime() + 7 * DAY, "default keep is 7 days");
    assert.equal(locationVisible(stop(), T0), true);
    assert.equal(locationVisible(stop(), new Date(T0.getTime() + DAY)), false);
  });

  it("only the owner, members and the chosen group can see a journey", () => {
    const journey = { ownerId: OWNER, members: [{ userId: FRIEND, role: "viewer" as const }, { userId: BUDDY, role: "participant" as const }], audienceKind: "contacts" as const, groupId: null };
    assert.equal(journeyRole(journey, OWNER, false), "owner");
    assert.equal(journeyRole(journey, FRIEND, false), "viewer");
    assert.equal(journeyRole(journey, BUDDY, false), "participant");
    assert.equal(journeyRole(journey, STRANGER, true), null);
    assert.equal(journeyRole({ ...journey, audienceKind: "group", groupId: GROUP }, GROUPMATE, true), "viewer");
    assert.equal(journeyRole({ ...journey, audienceKind: "group", groupId: GROUP }, GROUPMATE, false), null);
  });

  it("builds members: participants must be in the audience, the owner is never a member", () => {
    const members = buildMembers({ ownerId: OWNER, audienceUserIds: [OWNER, FRIEND, BUDDY], participantIds: [BUDDY, STRANGER], allowedParticipantIds: new Set([FRIEND, BUDDY]) });
    assert.deepEqual(members, [{ userId: FRIEND, role: "viewer" }, { userId: BUDDY, role: "participant" }]);
  });

  it("live sharing respects the chosen viewers and the auto-stop time", () => {
    const share = { userId: BUDDY, viewerIds: [FRIEND], expiresAt: new Date(T0.getTime() + 3_600_000) };
    assert.equal(canSeeLive(share, FRIEND, T0), true);
    assert.equal(canSeeLive(share, OWNER, T0), false);
    assert.equal(canSeeLive(share, BUDDY, T0), true);
    assert.equal(canSeeLive({ ...share, viewerIds: [] }, OWNER, T0), true);
    assert.equal(canSeeLive(share, FRIEND, new Date(T0.getTime() + 3_600_000)), false);
  });

  it("computes status, the current stop and the friends list window", () => {
    assert.equal(journeyStatus({ startsAt: new Date(T0.getTime() + DAY), endsAt: null }, T0), "upcoming");
    assert.equal(journeyStatus({ startsAt: T0, endsAt: null }, T0), "active");
    const ended = { startsAt: new Date(T0.getTime() - 5 * DAY), endsAt: new Date(T0.getTime() - DAY) };
    assert.equal(journeyStatus(ended, T0), "ended");
    assert.equal(showInFriendsList(ended, T0), true);
    assert.equal(showInFriendsList(ended, new Date(T0.getTime() + 3 * DAY)), false);
    assert.equal(currentStopIndex([stop(), stop({ planned: true, at: new Date(T0.getTime() + 1) }), stop({ at: new Date(T0.getTime() - 1) })], T0), 2);
    assert.equal(currentStopIndex([stop({ planned: true })], T0), -1);
  });
});

describe("journeys: Sophia", () => {
  it("caps AI use per person per day and refunds failed calls", () => {
    const budget: JourneyAiBudget = new Map();
    for (let i = 0; i < 3; i += 1) assert.equal(consumeJourneyAi(budget, OWNER, T0, 3).ok, true);
    assert.equal(consumeJourneyAi(budget, OWNER, T0, 3).ok, false);
    refundJourneyAi(budget, OWNER);
    assert.equal(consumeJourneyAi(budget, OWNER, T0, 3).ok, true);
    assert.equal(consumeJourneyAi(budget, OWNER, new Date(T0.getTime() + DAY), 3).ok, true, "resets the next UTC day");
    assert.equal(consumeJourneyAi(new Map(), FRIEND, T0).remaining, JOURNEY_AI_DAILY_LIMIT - 1);
  });

  it("parses itineraries, suggestions, captions and recaps defensively", () => {
    const itinerary = acceptItinerary("\x60\x60\x60json\n" + JSON.stringify({ title: "Rose City & Red Sands", summary: "Two days of wonder.", stops: [
      { day: 2, time: "18:30", place: "Wadi Rum sunset", note: "Jeep to the dunes", mood: "awe" },
      { day: 1, time: "8:00", place: "Petra Siq", note: "Walk in early", mood: "adventure" },
      { day: 1, place: "", note: "missing place" },
      { day: 1, time: "25:99", place: "Little Petra", mood: "weird" },
    ] }) + "\n\x60\x60\x60", "2026-12-20T00:00:00.000Z");
    assert.ok(itinerary);
    assert.equal(itinerary.stops.length, 3);
    assert.equal(itinerary.stops[0]!.place, "Petra Siq");
    assert.equal(itinerary.stops[0]!.at, "2026-12-20T08:00:00.000Z");
    assert.equal(itinerary.stops.at(-1)!.at, "2026-12-21T18:30:00.000Z");
    assert.equal(itinerary.stops.find((s) => s.place === "Little Petra")!.mood, null);
    assert.equal(acceptItinerary("not json"), null);
    assert.equal(acceptItinerary(JSON.stringify({ title: "x", stops: [] })), null);
    assert.equal(itineraryTime(undefined, 1, "09:00"), null);
    assert.equal(acceptNextStop('{"place":"Dana Biosphere","note":"Hike","why":"Golden hour","mood":"calm"}')?.place, "Dana Biosphere");
    assert.equal(acceptCaption(JSON.stringify({ caption: "  Pink stone,\n gold light  " }))?.caption, "Pink stone, gold light");
    assert.equal(acceptRecap('{"title":"Two days","story":"short"}', T0), null);
    assert.equal(acceptRecap(JSON.stringify({ title: "Sand and stars", story: "You walked the Siq at dawn.\n\nThen the desert held you under a sky full of stars." }), T0)?.title, "Sand and stars");
  });

  it("answers in the app language and never sends coordinates to the model", () => {
    const stops = [stop(), stop({ id: u(501), place: "Wadi Rum camp", lat: 29.57321, lng: 35.42011 })];
    for (const prompt of [nextStopPrompt({ journey: { title: "Trip" }, stops, language: "ar", now: T0 }), recapPrompt({ journey: { title: "Trip", startsAt: T0, endsAt: null }, stops, language: "ar" })]) {
      assert.match(prompt.system, /Arabic/);
      assert.doesNotMatch(prompt.user, /30\.32|35\.45|29\.57|35\.42/);
      assert.match(prompt.user, /Wadi Rum camp/);
    }
    assert.match(itineraryPrompt({ prompt: "3 days in Petra and Wadi Rum", language: "en" }).system, /English/);
  });
});

// ---------- Routes ----------

type Model = ((p: { system: string; user: string; purpose: string }) => string | Promise<string>) | null;

async function makeApp(options: { consent?: boolean; model?: Model; limit?: number } = {}) {
  const store = memoryJourneyStore({
    people: [OWNER, FRIEND, BUDDY, STRANGER, GROUPMATE].map((id, i) => ({ id, username: "user" + i, displayName: "User " + i, avatarUrl: null })),
    groups: { [GROUP]: [OWNER, GROUPMATE, FRIEND] },
    contacts: [[OWNER, FRIEND], [OWNER, BUDDY]],
  });
  const clock = { now: T0 };
  const prompts: { system: string; user: string; purpose: string }[] = [];
  const app = Fastify();
  const model = options.model === undefined ? null : options.model;
  await app.register(journeyRoutes, {
    requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      const user = request.headers["x-test-user"];
      if (typeof user !== "string") { reply.code(401).send({ error: "Unauthorized" }); return null; }
      return { sub: user, username: user };
    }) as never,
    store,
    now: () => clock.now,
    consent: async () => options.consent ?? true,
    complete: model ? async (p) => { prompts.push(p); return model(p); } : null,
    aiDailyLimit: options.limit,
    objectStorage: null,
  });
  const call = async (user: string | null, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as never, headers: user ? { "x-test-user": user } : {} });
    let body: any = null;
    try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body, raw: res };
  };
  return { app, store, clock, call, prompts };
}

async function createTrip(call: Awaited<ReturnType<typeof makeApp>>["call"], extra: Record<string, unknown> = {}) {
  const res = await call(OWNER, "POST", "/journeys", { title: "Petra & Wadi Rum", startsAt: T0.toISOString(), audience: { kind: "contacts", userIds: [FRIEND, BUDDY] }, participantIds: [BUDDY], ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.journey as { id: string; stops: { id: string }[] };
}

describe("journeys: routes", () => {
  it("requires sign-in and hides journeys from everyone outside the audience", async () => {
    const { call } = await makeApp();
    assert.equal((await call(null, "GET", "/journeys")).status, 401);
    const trip = await createTrip(call);
    assert.equal((await call(null, "GET", "/journeys/" + trip.id)).status, 401);
    assert.equal((await call(STRANGER, "GET", "/journeys/" + trip.id)).status, 404);
    assert.equal((await call(STRANGER, "GET", "/journeys/" + trip.id + "/photos/" + u(77))).status, 404);
    assert.equal((await call(FRIEND, "GET", "/journeys/" + trip.id)).status, 200);
    const feed = await call(FRIEND, "GET", "/journeys");
    assert.equal(feed.body.friends.length, 1);
    assert.equal(feed.body.friends[0].role, "viewer");
    assert.equal((await call(STRANGER, "GET", "/journeys")).body.friends.length, 0);
    assert.equal((await call(BUDDY, "GET", "/journeys")).body.mine.length, 1, "participants see it with their own journeys");
  });

  it("only shares with contacts or a group the owner is in", async () => {
    const { call } = await makeApp();
    const bad = await call(OWNER, "POST", "/journeys", { title: "Trip", startsAt: T0.toISOString(), audience: { kind: "contacts", userIds: [STRANGER] } });
    assert.equal(bad.status, 400);
    const notMine = await call(BUDDY, "POST", "/journeys", { title: "Trip", startsAt: T0.toISOString(), audience: { kind: "group", groupId: GROUP } });
    assert.equal(notMine.status, 403);
    const group = await call(OWNER, "POST", "/journeys", { title: "Group trip", startsAt: T0.toISOString(), audience: { kind: "group", groupId: GROUP }, participantIds: [GROUPMATE, STRANGER] });
    assert.equal(group.status, 201);
    assert.deepEqual(group.body.journey.members, [{ userId: GROUPMATE, role: "participant" }]);
    assert.equal((await call(FRIEND, "GET", "/journeys/" + group.body.journey.id)).body.journey.role, "viewer");
    assert.equal((await call(BUDDY, "GET", "/journeys/" + group.body.journey.id)).status, 404);
  });

  it("lets participants add stops, keeps viewers read-only, rounds and expires locations", async () => {
    const { call, clock } = await makeApp();
    const trip = await createTrip(call);
    const viewer = await call(FRIEND, "POST", "/journeys/" + trip.id + "/stops", { place: "Nope" });
    assert.equal(viewer.status, 403);
    const added = await call(BUDDY, "POST", "/journeys/" + trip.id + "/stops", { place: "Wadi Rum camp", mood: "awe", location: { lat: 29.573219, lng: 35.420114, precision: "coarse", keepDays: 1 } });
    assert.equal(added.status, 201);
    assert.deepEqual([added.body.stop.location.lat, added.body.stop.location.lng], [29.57, 35.42]);
    assert.equal((await call(FRIEND, "PATCH", "/journeys/" + trip.id + "/stops/" + added.body.stop.id, { note: "hi" })).status, 403);
    clock.now = new Date(T0.getTime() + DAY + 1000);
    const later = await call(FRIEND, "GET", "/journeys/" + trip.id);
    assert.equal(later.body.journey.stops[0].location, null, "expired locations are hidden");
    assert.equal(later.body.journey.stops[0].place, "Wadi Rum camp", "the place name stays");
  });

  it("checks in to planned stops from an itinerary", async () => {
    const { call, clock } = await makeApp();
    const trip = await createTrip(call, { plan: [{ place: "Petra Siq", at: new Date(T0.getTime() + 3_600_000).toISOString() }, { place: "Treasury" }] });
    assert.equal(trip.stops.length, 2);
    const detail = await call(OWNER, "GET", "/journeys/" + trip.id);
    assert.equal(detail.body.journey.currentIndex, -1);
    clock.now = new Date(T0.getTime() + 2 * 3_600_000);
    const siq = detail.body.journey.stops.find((s: { place: string }) => s.place === "Petra Siq");
    const checked = await call(OWNER, "PATCH", "/journeys/" + trip.id + "/stops/" + siq.id, { planned: false });
    assert.equal(checked.body.stop.planned, false);
    assert.equal(checked.body.stop.at, clock.now.toISOString());
    assert.equal((await call(OWNER, "GET", "/journeys/" + trip.id)).body.journey.lastPlace, "Petra Siq");
  });

  it("shares live whereabouts only with chosen people, rounds coarse points, and auto-stops", async () => {
    const { call, clock, store } = await makeApp();
    const trip = await createTrip(call);
    assert.equal((await call(FRIEND, "PUT", "/journeys/" + trip.id + "/live", { precision: "precise", minutes: 60 })).status, 403, "viewers can't share");
    assert.equal((await call(BUDDY, "POST", "/journeys/" + trip.id + "/live/position", { lat: 1, lng: 1 })).status, 409, "no position before opting in");
    const started = await call(BUDDY, "PUT", "/journeys/" + trip.id + "/live", { precision: "coarse", minutes: 30, viewerIds: [OWNER, STRANGER] });
    assert.equal(started.status, 200);
    assert.deepEqual(started.body.live.viewerIds, [OWNER], "people outside the audience are dropped");
    assert.equal((await call(BUDDY, "POST", "/journeys/" + trip.id + "/live/position", { lat: 31.953949, lng: 35.910635, accuracy: 12 })).status, 200);
    const share = [...store.live.values()][0]!;
    assert.deepEqual([share.lat, share.lng, share.accuracy], [31.95, 35.91, 1000]);
    assert.equal((await call(OWNER, "GET", "/journeys/" + trip.id)).body.journey.live.length, 1);
    assert.equal((await call(FRIEND, "GET", "/journeys/" + trip.id)).body.journey.live.length, 0, "not chosen, can't see");
    // Switching to precise forgets the coarse point.
    await call(BUDDY, "PUT", "/journeys/" + trip.id + "/live", { precision: "precise", minutes: 30, viewerIds: [OWNER] });
    assert.equal([...store.live.values()][0]!.lat, null);
    clock.now = new Date(T0.getTime() + 31 * 60_000);
    assert.equal((await call(OWNER, "GET", "/journeys/" + trip.id)).body.journey.live.length, 0, "auto-stopped");
    assert.equal((await call(BUDDY, "POST", "/journeys/" + trip.id + "/live/position", { lat: 1, lng: 1 })).status, 409);
    assert.equal(store.live.size, 0, "expired shares are deleted");
  });

  it("stops live sharing when the journey ends or the person is removed", async () => {
    const { call, store } = await makeApp();
    const trip = await createTrip(call);
    await call(BUDDY, "PUT", "/journeys/" + trip.id + "/live", { precision: "precise", minutes: 60 });
    await call(OWNER, "PUT", "/journeys/" + trip.id + "/live", { precision: "coarse", minutes: 60 });
    assert.equal(store.live.size, 2);
    await call(OWNER, "PATCH", "/journeys/" + trip.id, { participantIds: [] });
    assert.equal(store.live.size, 1);
    const ended = await call(OWNER, "PATCH", "/journeys/" + trip.id, { end: true });
    assert.equal(ended.body.journey.status, "ended");
    assert.equal(store.live.size, 0);
    assert.equal((await call(OWNER, "PUT", "/journeys/" + trip.id + "/live", { precision: "coarse", minutes: 60 })).status, 400);
  });

  it("serves photos to the audience only and deletes everything with the journey", async () => {
    const { call, store } = await makeApp();
    const trip = await createTrip(call);
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 640);
    new DataView(png.buffer).setUint32(20, 480);
    const data = Buffer.from(png).toString("base64");
    assert.equal((await call(FRIEND, "POST", "/journeys/" + trip.id + "/photos", { mime: "image/png", data })).status, 403);
    const up = await call(BUDDY, "POST", "/journeys/" + trip.id + "/photos", { mime: "image/jpeg", data });
    assert.equal(up.status, 201);
    assert.equal((await call(BUDDY, "POST", "/journeys/" + trip.id + "/stops", { place: "Siq", photoIds: [u(88)] })).status, 400, "photos must belong to the journey");
    assert.equal((await call(BUDDY, "POST", "/journeys/" + trip.id + "/stops", { place: "Siq", photoIds: [up.body.id] })).status, 201);
    const photo = await call(FRIEND, "GET", "/journeys/" + trip.id + "/photos/" + up.body.id);
    assert.equal(photo.status, 200);
    assert.equal(photo.raw.headers["content-type"], "image/png");
    assert.match(String(photo.raw.headers["cache-control"]), /private/);
    assert.equal((await call(STRANGER, "GET", "/journeys/" + trip.id + "/photos/" + up.body.id)).status, 404);
    assert.equal((await call(BUDDY, "DELETE", "/journeys/" + trip.id)).status, 403);
    assert.equal((await call(OWNER, "DELETE", "/journeys/" + trip.id)).status, 200);
    assert.equal(store.photos.size + store.stops.size + store.live.size, 0);
    assert.equal((await call(OWNER, "GET", "/journeys/" + trip.id)).status, 404);
  });

  it("deleting a stop deletes its photos", async () => {
    const { call, store } = await makeApp();
    const trip = await createTrip(call);
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 100);
    new DataView(png.buffer).setUint32(20, 100);
    const up = await call(OWNER, "POST", "/journeys/" + trip.id + "/photos", { mime: "image/png", data: Buffer.from(png).toString("base64") });
    const added = await call(OWNER, "POST", "/journeys/" + trip.id + "/stops", { place: "Siq", photoIds: [up.body.id] });
    assert.equal(store.photos.size, 1);
    assert.equal((await call(OWNER, "DELETE", "/journeys/" + trip.id + "/stops/" + added.body.stop.id)).status, 200);
    assert.equal(store.photos.size, 0);
  });

  it("Sophia needs Cloud Sophia consent and a configured model", async () => {
    const noConsent = await makeApp({ consent: false, model: () => "{}" });
    const a = await noConsent.call(OWNER, "POST", "/journeys/ai/itinerary", { prompt: "3 days in Petra and Wadi Rum" });
    assert.equal(a.status, 403);
    assert.equal(a.body.code, "cloud_consent_required");
    const noModel = await makeApp({ model: null });
    assert.equal((await noModel.call(OWNER, "POST", "/journeys/ai/itinerary", { prompt: "3 days in Petra and Wadi Rum" })).body.code, "ai_unavailable");
  });

  it("Sophia plans in the app language, then the plan becomes a journey", async () => {
    const reply = JSON.stringify({ title: "البتراء ووادي رم", summary: "رحلة", stops: [{ day: 1, time: "08:00", place: "السيق", note: "امشِ باكراً", mood: "awe" }] });
    const { call, prompts } = await makeApp({ model: () => reply });
    const res = await call(OWNER, "POST", "/journeys/ai/itinerary", { prompt: "3 days in Petra and Wadi Rum", language: "ar", startsAt: "2026-12-20T00:00:00.000Z" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.itinerary.title, "البتراء ووادي رم");
    assert.match(prompts[0]!.system, /Arabic/);
    assert.equal(prompts[0]!.purpose, "journey-itinerary");
    const trip = await createTrip(call, { title: res.body.itinerary.title, plan: res.body.itinerary.stops.map((s: { place: string; note: string; mood: string; at: string }) => ({ place: s.place, note: s.note, mood: s.mood, at: s.at })) });
    assert.equal(trip.stops.length, 1);
  });

  it("caps Sophia per day, refunds bad answers, saves captions and recaps", async () => {
    let answer = "garbage";
    const { call, store } = await makeApp({ model: (p) => p.purpose === "journey-caption" ? '{"caption":"Gold light on rose stone"}' : p.purpose === "journey-recap" ? JSON.stringify({ title: "Rose and sand", story: "You walked the Siq at dawn and the stone turned gold around you." }) : answer, limit: 3 });
    const trip = await createTrip(call);
    const bad = await call(OWNER, "POST", "/journeys/" + trip.id + "/ai/next", {});
    assert.equal(bad.status, 502);
    assert.equal((await call(OWNER, "GET", "/journeys/ai/quota")).body.remaining, 3, "failed calls are refunded");
    answer = '{"place":"Little Petra","note":"Quieter","why":"Close by","mood":"calm"}';
    assert.equal((await call(OWNER, "POST", "/journeys/" + trip.id + "/ai/next", { language: "en" })).body.suggestion.place, "Little Petra");
    assert.equal((await call(FRIEND, "POST", "/journeys/" + trip.id + "/ai/next", {})).status, 403, "viewers don't drive Sophia");
    assert.equal((await call(OWNER, "POST", "/journeys/" + trip.id + "/ai/recap", {})).status, 400, "needs moments first");
    const stop = await call(OWNER, "POST", "/journeys/" + trip.id + "/stops", { place: "Treasury", mood: "awe" });
    const caption = await call(OWNER, "POST", "/journeys/" + trip.id + "/ai/caption", { stopId: stop.body.stop.id });
    assert.equal(caption.body.stop.caption, "Gold light on rose stone");
    const recap = await call(OWNER, "POST", "/journeys/" + trip.id + "/ai/recap", { language: "en" });
    assert.equal(recap.body.recap.title, "Rose and sand");
    assert.equal((await call(FRIEND, "GET", "/journeys/" + trip.id)).body.journey.recap.title, "Rose and sand");
    const capped = await call(OWNER, "POST", "/journeys/" + trip.id + "/ai/next", {});
    assert.equal(capped.status, 429);
    assert.equal(capped.body.code, "journey_ai_daily_limit");
    assert.equal(store.stops.size, 1);
  });
});

describe("journeys: past journeys and memories", () => {
  it("keeps a pinned memory location only when the author chooses keep", () => {
    assert.equal(createStopSchema.safeParse({ place: "x", location: { lat: 1, lng: 1, precision: "precise", keepDays: 0 } }).success, true);
    const kept = stopLocationFields({ lat: 30.3, lng: 35.4, precision: "coarse", keepDays: 0 }, T0);
    assert.ok(kept.locationExpiresAt!.getTime() > T0.getTime() + 50 * 365 * DAY);
    assert.equal(locationVisible(stop({ locationExpiresAt: kept.locationExpiresAt }), new Date(T0.getTime() + 5 * 365 * DAY)), true);
  });

  it("finds moments from this day in earlier years, in the viewer's time zone", () => {
    const journey = { id: u(600), ownerId: OWNER, title: "Petra 2024", cover: null, startsAt: new Date("2024-12-14T06:00:00Z"), endsAt: new Date("2024-12-17T06:00:00Z"), audienceKind: "contacts" as const, groupId: null, recap: null, createdAt: T0, updatedAt: T0, members: [] };
    const late = stop({ id: u(501), at: new Date("2024-12-14T22:30:00Z"), photoIds: [u(70)] }); // 15 Dec 01:30 in Amman
    const planned = stop({ id: u(502), at: new Date("2024-12-15T09:00:00Z"), planned: true });
    assert.equal(localDate(late.at, 180), "2024-12-15");
    const items = onThisDay({ journeys: [journey], stops: [late, planned], today: "2026-12-15", tzMinutes: 180, now: T0 });
    assert.equal(items.length, 1);
    assert.equal(items[0]!.yearsAgo, 2);
    assert.equal(items[0]!.stop?.id, u(501));
    assert.equal(onThisDay({ journeys: [journey], stops: [late], today: "2026-12-15", tzMinutes: 0, now: T0 }).length, 0, "in UTC it was still the 14th");
    assert.equal(onThisDay({ journeys: [{ ...journey, startsAt: new Date("2026-12-15T06:00:00Z") }], stops: [], today: "2026-12-15", tzMinutes: 0, now: T0 }).length, 0, "this year is not a memory");
  });

  it("builds the reel from ended journeys, newest first", () => {
    const base = { ownerId: OWNER, cover: null, audienceKind: "contacts" as const, groupId: null, recap: null, createdAt: T0, updatedAt: T0, members: [] };
    const old = { ...base, id: u(601), title: "Old", startsAt: new Date("2023-05-01T00:00:00Z"), endsAt: new Date("2023-05-03T00:00:00Z") };
    const newer = { ...base, id: u(602), title: "Newer", startsAt: new Date("2025-05-01T00:00:00Z"), endsAt: new Date("2025-05-03T00:00:00Z") };
    const open = { ...base, id: u(603), title: "Still going", startsAt: new Date("2026-12-01T00:00:00Z"), endsAt: null };
    const reel = memoriesReel({ journeys: [old, newer, open], stops: [stop({ journeyId: u(602), photoIds: [u(80), u(81)] }), stop({ id: u(503), journeyId: u(602), planned: true, place: "Never went" })], roles: new Map(), now: T0 });
    assert.deepEqual(reel.map((entry) => entry.title), ["Newer", "Old"]);
    assert.deepEqual(reel[0]!.photoIds, [u(80), u(81)]);
    assert.deepEqual(reel[0]!.places, ["Petra Treasury"], "planned stops are not memories");
  });

  it("creates a past journey, adds moments to it afterwards and resurfaces it", async () => {
    const { call, clock } = await makeApp();
    const past = await call(OWNER, "POST", "/journeys", { title: "Wadi Rum 2025", startsAt: "2025-12-14T07:00:00.000Z", endsAt: "2025-12-16T18:00:00.000Z", audience: { kind: "contacts", userIds: [] } });
    assert.equal(past.status, 201, JSON.stringify(past.body));
    assert.equal(past.body.journey.status, "ended");
    const added = await call(OWNER, "POST", "/journeys/" + past.body.journey.id + "/stops", { place: "Sunset dunes", at: "2025-12-15T14:00:00.000Z", location: { lat: 29.5731, lng: 35.4201, precision: "precise", keepDays: 0 } });
    assert.equal(added.status, 201);
    assert.equal(added.body.stop.at, "2025-12-15T14:00:00.000Z");
    clock.now = new Date(T0.getTime() + 400 * DAY);
    assert.ok((await call(OWNER, "GET", "/journeys/" + past.body.journey.id)).body.journey.stops[0].location, "kept pins outlive the 30-day limit");
    clock.now = T0;
    assert.equal((await call(FRIEND, "GET", "/journeys/" + past.body.journey.id)).status, 404, "a just-me journey is private");
    const memories = await call(OWNER, "GET", "/journeys/memories?date=2026-12-15&tz=180");
    assert.equal(memories.status, 200);
    assert.equal(memories.body.onThisDay[0].journeyId, past.body.journey.id);
    assert.equal(memories.body.onThisDay[0].stop.place, "Sunset dunes");
    assert.equal(memories.body.reel[0].title, "Wadi Rum 2025");
    assert.equal((await call(FRIEND, "GET", "/journeys/memories?date=2026-12-15")).body.reel.length, 0);
    assert.equal((await call(OWNER, "GET", "/journeys/memories?date=yesterday")).status, 400);
    assert.equal((await call(null, "GET", "/journeys/memories?date=2026-12-15")).status, 401);
  });

  it("memories leave out journeys that were only shared with you", async () => {
    const { call } = await makeApp();
    const trip = await call(OWNER, "POST", "/journeys", { title: "Shared", startsAt: "2025-12-15T07:00:00.000Z", endsAt: "2025-12-16T07:00:00.000Z", audience: { kind: "contacts", userIds: [FRIEND] } });
    assert.equal(trip.status, 201);
    const friend = await call(FRIEND, "GET", "/journeys/memories?date=2026-12-15&tz=0");
    assert.equal(friend.body.onThisDay.length, 0);
    assert.equal(friend.body.reel.length, 0);
  });
});
