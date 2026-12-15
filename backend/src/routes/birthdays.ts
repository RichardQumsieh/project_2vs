/**
 * Birthdays.
 *
 *   GET    /birthdays/me                       your birthday and who can see it
 *   PUT    /birthdays/me                       set it (month, day, optional year, visibility)
 *   DELETE /birthdays/me                       remove it
 *   GET    /birthdays/upcoming?date=&days=     friends' birthdays you may see, soonest first, with a
 *                                              "whereabouts" hint only from journeys already shared with you
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { requireUser } from "../auth.js";
import { liveBirthdayStore, type BirthdayStore } from "../birthday-store.js";
import { UPCOMING_DAYS_DEFAULT, ownBirthdayView, putBirthdaySchema, upcomingBirthdays, upcomingQuerySchema } from "../birthdays.js";
import { liveJourneyStore, type JourneyStore } from "../journey-store.js";
import { canSeeLive, currentStopIndex, journeyRole, journeyStatus, sortStops } from "../journeys.js";

export type BirthdayRouteOptions = {
  requireUser?: typeof requireUser;
  store?: BirthdayStore;
  journeys?: JourneyStore;
  now?: () => Date;
};

const READ_LIMIT = { max: 60, timeWindow: "1 minute" };
const WRITE_LIMIT = { max: 20, timeWindow: "1 minute" };

export type Whereabouts = { journeyId: string; title: string; lastPlace: string | null; live: boolean };

export async function birthdayRoutes(app: FastifyInstance, opts: BirthdayRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const now = opts.now ?? (() => new Date());
  const store = () => opts.store ?? liveBirthdayStore();
  const journeys = () => opts.journeys ?? liveJourneyStore();

  function invalid(reply: FastifyReply, error: { issues: { message: string }[] }) {
    return reply.code(400).send({ error: error.issues[0]?.message || "That request isn't valid." });
  }

  app.get("/birthdays/me", { config: { rateLimit: READ_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return { birthday: ownBirthdayView(await store().get(session.sub)) };
  });

  app.put("/birthdays/me", { bodyLimit: 16 * 1024, config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = putBirthdaySchema(now()).safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const data = parsed.data;
    let viewerIds: string[] = [];
    if (data.visibility === "chosen") {
      const contacts = new Set(await store().directContactIds(session.sub));
      viewerIds = [...new Set((data.viewerIds ?? []).filter((id) => id !== session.sub && contacts.has(id)))];
      if (!viewerIds.length) return reply.code(400).send({ error: "Choose at least one person from your chats." });
    }
    const saved = await store().put({
      userId: session.sub, month: data.month, day: data.day, year: data.year ?? null,
      showYear: Boolean(data.year) && Boolean(data.showYear), visibility: data.visibility, viewerIds,
    });
    reply.header("Cache-Control", "no-store");
    return { birthday: ownBirthdayView(saved) };
  });

  app.delete("/birthdays/me", { config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    await store().remove(session.sub);
    return { ok: true };
  });

  /** Active journeys the viewer can already see where the person is travelling (never coordinates). */
  async function whereaboutsFor(viewerId: string, personIds: string[], at: Date) {
    const out = new Map<string, Whereabouts>();
    if (!personIds.length) return out;
    const wanted = new Set(personIds);
    const groupIds = await journeys().groupIdsFor(viewerId);
    const visible = (await journeys().listJourneysFor(viewerId, groupIds)).filter((journey) =>
      journeyStatus(journey, at) === "active"
      && journeyRole(journey, viewerId, journey.groupId ? groupIds.includes(journey.groupId) : false) !== null
      && (wanted.has(journey.ownerId) || journey.members.some((member) => member.role === "participant" && wanted.has(member.userId))));
    if (!visible.length) return out;
    const ids = visible.map((journey) => journey.id);
    const [stops, live] = await Promise.all([journeys().listStops(ids), journeys().listLive(ids)]);
    for (const journey of visible) {
      const travellers = [journey.ownerId, ...journey.members.filter((member) => member.role === "participant").map((member) => member.userId)];
      const own = sortStops(stops.filter((stop) => stop.journeyId === journey.id));
      const index = currentStopIndex(own, at);
      for (const personId of travellers) {
        if (!wanted.has(personId)) continue;
        const sharing = live.some((share) => share.journeyId === journey.id && share.userId === personId && canSeeLive(share, viewerId, at));
        const existing = out.get(personId);
        if (existing && (existing.live || !sharing)) continue;
        out.set(personId, { journeyId: journey.id, title: journey.title, lastPlace: index >= 0 ? own[index]!.place : null, live: sharing });
      }
    }
    return out;
  }

  app.get("/birthdays/upcoming", { config: { rateLimit: READ_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = upcomingQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    reply.header("Cache-Control", "no-store");
    const contacts = await store().directContactIds(session.sub);
    const rows = upcomingBirthdays({
      birthdays: await store().listFor(contacts), viewerId: session.sub, contactIds: new Set(contacts),
      today: parsed.data.date, days: parsed.data.days ?? UPCOMING_DAYS_DEFAULT,
    });
    const at = now();
    const where = await whereaboutsFor(session.sub, rows.map((row) => row.userId), at);
    const people = Object.fromEntries((await store().people(rows.map((row) => row.userId))).map((person) => [person.id, person]));
    return {
      birthdays: rows.map((row) => ({ ...row, whereabouts: where.get(row.userId) ?? null })),
      people,
    };
  });
}
