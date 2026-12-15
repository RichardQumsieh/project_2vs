import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import Fastify from "fastify";
import { canSeeBirthday, daysBetween, nextBirthday, putBirthdaySchema, turningAge, upcomingBirthdays, type BirthdayRecord } from "../src/birthdays.ts";
import { memoryBirthdayStore } from "../src/birthday-store.ts";
import { memoryJourneyStore } from "../src/journey-store.ts";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { birthdayRoutes } = await import("../src/routes/birthdays.ts");
after(async () => {
  const { prisma } = await import("../src/db.ts");
  await prisma.$disconnect().catch(() => undefined);
});

const T0 = new Date("2026-12-15T08:00:00Z");
const u = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const ME = u(1), FRIEND = u(2), CLOSE = u(3), STRANGER = u(4), GROUPMATE = u(5);
const GROUP = u(900);

function record(over: Partial<BirthdayRecord> = {}): BirthdayRecord {
  return { userId: FRIEND, month: 12, day: 20, year: 1995, showYear: false, visibility: "contacts", viewerIds: [], updatedAt: T0, ...over };
}

describe("birthdays: rules", () => {
  it("validates real dates, optional years and visibility", () => {
    const schema = putBirthdaySchema(T0);
    assert.equal(schema.safeParse({ month: 4, day: 12, visibility: "contacts" }).success, true);
    assert.equal(schema.safeParse({ month: 2, day: 30, visibility: "contacts" }).success, false);
    assert.equal(schema.safeParse({ month: 2, day: 29, visibility: "contacts" }).success, true, "29 Feb without a year is fine");
    assert.equal(schema.safeParse({ month: 2, day: 29, year: 1999, visibility: "contacts" }).success, false, "1999 had no 29 Feb");
    assert.equal(schema.safeParse({ month: 12, day: 31, year: 2026, visibility: "contacts" }).success, false, "not in the future");
    assert.equal(schema.safeParse({ month: 4, day: 12, visibility: "public" }).success, false, "there is no public option");
    assert.equal(schema.safeParse({ month: 4, day: 12, visibility: "contacts", extra: 1 }).success, false);
  });

  it("finds the next birthday, counts days and handles 29 February", () => {
    assert.equal(nextBirthday(12, 20, "2026-12-15"), "2026-12-20");
    assert.equal(nextBirthday(12, 15, "2026-12-15"), "2026-12-15", "today counts");
    assert.equal(nextBirthday(1, 3, "2026-12-15"), "2027-01-03");
    assert.equal(nextBirthday(2, 29, "2027-01-10"), "2027-02-28");
    assert.equal(nextBirthday(2, 29, "2027-12-10"), "2028-02-29");
    assert.equal(daysBetween("2026-12-15", "2027-01-03"), 19);
    assert.equal(turningAge({ year: 1995, showYear: true }, "2026-12-20"), 31);
    assert.equal(turningAge({ year: 1995, showYear: false }, "2026-12-20"), null, "age only when the owner shows the year");
  });

  it("only direct contacts see a birthday, and chosen means only the people picked", () => {
    assert.equal(canSeeBirthday(record(), ME, true), true);
    assert.equal(canSeeBirthday(record(), ME, false), false, "never visible outside direct chats");
    assert.equal(canSeeBirthday(record({ visibility: "chosen", viewerIds: [CLOSE] }), ME, true), false);
    assert.equal(canSeeBirthday(record({ visibility: "chosen", viewerIds: [CLOSE] }), CLOSE, true), true);
    assert.equal(canSeeBirthday(record({ visibility: "nobody" }), ME, true), false);
    assert.equal(canSeeBirthday(record({ visibility: "nobody" }), FRIEND, false), true, "you always see your own");
  });

  it("lists upcoming birthdays soonest first within the window", () => {
    const rows = upcomingBirthdays({
      birthdays: [record({ userId: FRIEND, month: 1, day: 3 }), record({ userId: CLOSE, month: 12, day: 16, showYear: true }), record({ userId: STRANGER, month: 12, day: 16 }), record({ userId: GROUPMATE, month: 3, day: 1 })],
      viewerId: ME, contactIds: new Set([FRIEND, CLOSE, GROUPMATE]), today: "2026-12-15", days: 30,
    });
    assert.deepEqual(rows.map((row) => [row.userId, row.inDays]), [[CLOSE, 1], [FRIEND, 19]]);
    assert.equal(rows[0]!.turning, 31);
    assert.equal(rows[1]!.turning, null);
    assert.equal(JSON.stringify(rows).includes("1995"), false, "the year itself is never returned");
  });
});

async function makeApp() {
  const people = [ME, FRIEND, CLOSE, STRANGER, GROUPMATE].map((id, i) => ({ id, username: "user" + i, displayName: "User " + i, avatarUrl: null }));
  const store = memoryBirthdayStore({ people, direct: [[ME, FRIEND], [ME, CLOSE], [FRIEND, CLOSE]] });
  const journeys = memoryJourneyStore({ people, groups: { [GROUP]: [ME, FRIEND, GROUPMATE] }, contacts: [[ME, FRIEND], [ME, CLOSE]] });
  const clock = { now: T0 };
  const app = Fastify();
  await app.register(birthdayRoutes, {
    requireUser: (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      const user = request.headers["x-test-user"];
      if (typeof user !== "string") { reply.code(401).send({ error: "Unauthorized" }); return null; }
      return { sub: user, username: user };
    }) as never,
    store, journeys, now: () => clock.now,
  });
  const call = async (user: string | null, method: "GET" | "PUT" | "DELETE", url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as never, headers: user ? { "x-test-user": user } : {} });
    let body: any = null;
    try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body };
  };
  return { app, store, journeys, call, clock };
}

describe("birthdays: routes", () => {
  it("requires sign-in, saves your birthday and removes it", async () => {
    const { call } = await makeApp();
    assert.equal((await call(null, "GET", "/birthdays/me")).status, 401);
    assert.equal((await call(ME, "GET", "/birthdays/me")).body.birthday, null);
    const saved = await call(ME, "PUT", "/birthdays/me", { month: 12, day: 20, year: 1990, showYear: true, visibility: "contacts" });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.birthday, { month: 12, day: 20, year: 1990, showYear: true, visibility: "contacts", viewerIds: [] });
    assert.equal((await call(ME, "PUT", "/birthdays/me", { month: 2, day: 31, visibility: "contacts" })).status, 400);
    assert.equal((await call(ME, "DELETE", "/birthdays/me")).status, 200);
    assert.equal((await call(ME, "GET", "/birthdays/me")).body.birthday, null);
  });

  it("chosen viewers must be direct contacts", async () => {
    const { call } = await makeApp();
    assert.equal((await call(ME, "PUT", "/birthdays/me", { month: 5, day: 5, visibility: "chosen", viewerIds: [STRANGER] })).status, 400);
    const ok = await call(ME, "PUT", "/birthdays/me", { month: 5, day: 5, visibility: "chosen", viewerIds: [FRIEND, STRANGER] });
    assert.deepEqual(ok.body.birthday.viewerIds, [FRIEND]);
  });

  it("shows friends' upcoming birthdays only to people allowed to see them", async () => {
    const { call } = await makeApp();
    await call(FRIEND, "PUT", "/birthdays/me", { month: 12, day: 18, year: 1996, showYear: false, visibility: "contacts" });
    await call(CLOSE, "PUT", "/birthdays/me", { month: 12, day: 25, visibility: "chosen", viewerIds: [FRIEND] });
    await call(GROUPMATE, "PUT", "/birthdays/me", { month: 12, day: 17, visibility: "contacts" });
    const mine = await call(ME, "GET", "/birthdays/upcoming?date=2026-12-15");
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.birthdays.map((row: { userId: string }) => row.userId), [FRIEND], "CLOSE chose only FRIEND; GROUPMATE has no direct chat with me");
    assert.equal(mine.body.birthdays[0].inDays, 3);
    assert.equal(mine.body.birthdays[0].turning, null);
    assert.equal(mine.body.people[FRIEND].username, "user1");
    assert.equal(JSON.stringify(mine.body).includes("1996"), false);
    const friend = await call(FRIEND, "GET", "/birthdays/upcoming?date=2026-12-15");
    assert.deepEqual(friend.body.birthdays.map((row: { userId: string }) => row.userId), [CLOSE]);
    assert.equal((await call(ME, "GET", "/birthdays/upcoming?date=15-12-2026")).status, 400);
  });

  it("adds whereabouts only from journeys already shared with the viewer, without coordinates", async () => {
    const { call, journeys } = await makeApp();
    await call(FRIEND, "PUT", "/birthdays/me", { month: 12, day: 16, visibility: "contacts" });
    await call(CLOSE, "PUT", "/birthdays/me", { month: 12, day: 16, visibility: "contacts" });
    const shared = await journeys.createJourney({ ownerId: FRIEND, title: "Aqaba weekend", cover: null, startsAt: new Date(T0.getTime() - 3_600_000), endsAt: null, audienceKind: "contacts", groupId: null, members: [{ userId: ME, role: "viewer" }] }, []);
    await journeys.createStop(shared.id, { authorId: FRIEND, place: "South Beach", note: null, mood: null, at: new Date(T0.getTime() - 60_000), planned: false, lat: 29.4, lng: 35.0, precision: "precise", locationExpiresAt: new Date(T0.getTime() + 86_400_000), photoIds: [], caption: null });
    await journeys.upsertLive({ journeyId: shared.id, userId: FRIEND, precision: "precise", viewerIds: [], startedAt: T0, expiresAt: new Date(T0.getTime() + 3_600_000), lat: 29.41, lng: 35.01, accuracy: 10, updatedAt: T0 });
    // CLOSE is travelling too, but has not shared that journey with ME.
    await journeys.createJourney({ ownerId: CLOSE, title: "Secret trip", cover: null, startsAt: new Date(T0.getTime() - 3_600_000), endsAt: null, audienceKind: "contacts", groupId: null, members: [{ userId: FRIEND, role: "viewer" }] }, []);
    const res = await call(ME, "GET", "/birthdays/upcoming?date=2026-12-15");
    const byId = Object.fromEntries(res.body.birthdays.map((row: { userId: string }) => [row.userId, row]));
    assert.deepEqual(byId[FRIEND].whereabouts, { journeyId: shared.id, title: "Aqaba weekend", lastPlace: "South Beach", live: true });
    assert.equal(byId[CLOSE].whereabouts, null, "never reveals journeys that weren't shared with you");
    const text = JSON.stringify(res.body);
    assert.equal(text.includes("29.4") || text.includes("35.0"), false, "no coordinates");
  });
});
