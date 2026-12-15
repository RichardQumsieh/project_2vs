/**
 * Journeys: share a trip or outing as a timeline with chosen people, optionally with live whereabouts,
 * and let Sophia plan, suggest, caption and recap it.
 *
 *   GET    /journeys                         your journeys and friends' journeys you can see
 *   POST   /journeys                         create (optionally from a Sophia itinerary)
 *   GET    /journeys/memories?date=&tz=      your past journeys: "On this day" and the memories reel
 *   GET    /journeys/:id                     the timeline (audience only)
 *   PATCH  /journeys/:id                     owner: title, cover, dates, audience, end now
 *   DELETE /journeys/:id                     owner: delete everything (stops, photos, locations)
 *   POST   /journeys/:id/stops               owner/participants: add a stop or moment
 *   PATCH  /journeys/:id/stops/:stopId       owner, or the participant who added it
 *   DELETE /journeys/:id/stops/:stopId
 *   POST   /journeys/:id/photos              upload a compressed photo (base64 JSON)
 *   GET    /journeys/:id/photos/:photoId     audience only
 *   PUT    /journeys/:id/live                start/change live whereabouts (auto-stops)
 *   POST   /journeys/:id/live/position       foreground position update
 *   DELETE /journeys/:id/live                stop sharing and delete the position
 *   GET    /journeys/ai/quota                Sophia calls left today
 *   POST   /journeys/ai/itinerary            Sophia proposes an itinerary from a prompt
 *   POST   /journeys/:id/ai/next             Sophia suggests the next stop
 *   POST   /journeys/:id/ai/caption          Sophia writes a caption for a stop (saved)
 *   POST   /journeys/:id/ai/recap            Sophia writes the end-of-journey story (saved)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { requireUser } from "../auth.js";
import { consentIsActive } from "../cloud-sophia-policy.js";
import { resolveModelMode, type ModelClientConfig } from "../model-provider.js";
import { sniffImage } from "../profile.js";
import { callSophiaModel } from "../sophia-model.js";
import { meterUsage } from "../usage-meter.js";
import { liveJourneyStore, type JourneyStore, type NewStop, type StopPatch } from "../journey-store.js";
import {
  JOURNEY_AI_DAILY_LIMIT, JOURNEY_PHOTO_MAX_BYTES, JOURNEY_STOPS_MAX,
  acceptCaption, acceptItinerary, acceptNextStop, acceptRecap, aiLanguageSchema, buildMembers, canAddStops, canEditStop,
  captionPrompt, captionRequestSchema, coarseAccuracy, consumeJourneyAi, createJourneySchema, createStopSchema, itineraryPrompt,
  itineraryRequestSchema, journeyDetail, journeyRole, journeyStatus, journeySummary, memoriesQuerySchema, memoriesReel, nextStopPrompt, onThisDay, positionSchema, recapPrompt,
  refundJourneyAi, roundLocation, showInFriendsList, sortStops, currentStopIndex, startLiveSchema, stopLocationFields, stopView,
  updateJourneySchema, updateStopSchema, uploadPhotoSchema, liveActive, canSeeLive,
  type JourneyAiBudget, type JourneyLanguage, type JourneyRecord, type JourneyRole,
} from "../journeys.js";

type Complete = (prompt: { system: string; user: string; purpose: string; maxTokens: number }) => Promise<string>;

export type JourneyRouteOptions = {
  requireUser?: typeof requireUser;
  store?: JourneyStore;
  /** Tests: replace the model. null = no model configured. */
  complete?: Complete | null;
  /** Tests: replace the Cloud Sophia consent check. */
  consent?: (userId: string) => Promise<boolean>;
  modelConfig?: ModelClientConfig & { reasoningEffort?: string };
  now?: () => Date;
  budget?: JourneyAiBudget;
  aiDailyLimit?: number;
  /** Tests: photo object storage (B2). Defaults to inline bytes unless B2 is configured. */
  objectStorage?: { put: (key: string, bytes: Uint8Array, mime: string) => Promise<void>; remove: (key: string) => Promise<void>; url: (key: string) => Promise<string> } | null;
};

const ID = /^[0-9a-f-]{36}$/i;
const AUTH_LIMIT = { max: 60, timeWindow: "1 minute" };
const WRITE_LIMIT = { max: 30, timeWindow: "1 minute" };
const AI_LIMIT = { max: 8, timeWindow: "1 minute" };

export async function journeyRoutes(app: FastifyInstance, opts: JourneyRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const now = opts.now ?? (() => new Date());
  const store = () => opts.store ?? liveJourneyStore();
  const budget: JourneyAiBudget = opts.budget ?? new Map();
  const aiLimit = opts.aiDailyLimit ?? JOURNEY_AI_DAILY_LIMIT;

  let storage = opts.objectStorage;
  async function objectStorage() {
    if (storage !== undefined) return storage;
    const { b2Configured } = await import("../env.js");
    if (!b2Configured) return (storage = null);
    const media = await import("../media-storage.js");
    return (storage = {
      put: (key: string, bytes: Uint8Array, mime: string) => media.putMediaObject(key, bytes, mime).then(() => undefined),
      remove: (key: string) => media.deleteMediaObject(key).then(() => undefined),
      url: (key: string) => media.createMediaDownloadUrl(key),
    });
  }
  async function removeObjects(keys: string[]) {
    if (!keys.length) return;
    const s = await objectStorage();
    if (s) for (const key of keys) await s.remove(key).catch(() => undefined);
  }

  // Expired locations are hidden on read; this wipes them from storage at most once a minute.
  let lastSweep = 0;
  async function sweep() {
    const at = now();
    if (at.getTime() - lastSweep < 60_000) return;
    lastSweep = at.getTime();
    await store().sweep(at).catch(() => undefined);
  }
  if (!opts.store) {
    const timer = setInterval(() => { lastSweep = 0; void sweep(); }, 10 * 60_000);
    timer.unref?.();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  /** Loads a journey the person may see, or replies 404 (never reveals that it exists). */
  async function access(request: FastifyRequest, reply: FastifyReply, userId: string): Promise<{ journey: JourneyRecord; role: JourneyRole } | null> {
    const { id } = request.params as { id?: string };
    if (typeof id !== "string" || !ID.test(id)) { reply.code(404).send({ error: "Journey not found" }); return null; }
    const journey = await store().getJourney(id);
    if (!journey) { reply.code(404).send({ error: "Journey not found" }); return null; }
    const inGroup = journey.audienceKind === "group" && journey.groupId ? (await store().groupIdsFor(userId)).includes(journey.groupId) : false;
    const role = journeyRole(journey, userId, inGroup);
    if (!role) { reply.code(404).send({ error: "Journey not found" }); return null; }
    return { journey, role };
  }

  async function peopleFor(ids: Iterable<string>) {
    const unique = [...new Set(ids)];
    const people = await store().people(unique);
    return Object.fromEntries(people.map((person) => [person.id, person]));
  }

  async function detail(journey: JourneyRecord, role: JourneyRole, viewerId: string) {
    const [stops, live] = await Promise.all([store().listStops([journey.id]), store().listLive([journey.id])]);
    const view = journeyDetail({ journey, role, viewerId, stops, live, now: now() });
    const people = await peopleFor([journey.ownerId, ...view.members.map((m) => m.userId), ...view.live.map((l) => l.userId), ...stops.map((s) => s.authorId)]);
    return { journey: view, people };
  }

  function invalid(reply: FastifyReply, error: { issues: { message: string }[] }) {
    return reply.code(400).send({ error: error.issues[0]?.message || "That request isn't valid." });
  }

  // ---------- Journeys ----------

  app.get("/journeys", { config: { rateLimit: AUTH_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    await sweep();
    const at = now();
    const groupIds = await store().groupIdsFor(session.sub);
    const journeys = await store().listJourneysFor(session.sub, groupIds);
    const ids = journeys.map((j) => j.id);
    const [stops, live] = await Promise.all([store().listStops(ids), store().listLive(ids)]);
    const mine: ReturnType<typeof journeySummary>[] = [];
    const friends: ReturnType<typeof journeySummary>[] = [];
    for (const journey of journeys) {
      const role = journeyRole(journey, session.sub, journey.groupId ? groupIds.includes(journey.groupId) : false);
      if (!role) continue;
      const own = sortStops(stops.filter((stop) => stop.journeyId === journey.id));
      const index = currentStopIndex(own, at);
      const summary = journeySummary(journey, role, at, {
        stopCount: own.length,
        lastPlace: index >= 0 ? own[index]!.place : null,
        liveCount: live.filter((share) => share.journeyId === journey.id && canSeeLive(share, session.sub, at)).length,
      });
      if (role === "owner" || role === "participant") mine.push(summary);
      else if (showInFriendsList(journey, at)) friends.push(summary);
    }
    const rank = { active: 0, upcoming: 1, ended: 2 } as const;
    const order = (a: ReturnType<typeof journeySummary>, b: ReturnType<typeof journeySummary>) => rank[a.status] - rank[b.status] || b.updatedAt.localeCompare(a.updatedAt);
    mine.sort(order);
    friends.sort(order);
    const people = await peopleFor([...mine, ...friends].map((j) => j.ownerId));
    return { mine, friends, people };
  });

  // Memories: only journeys you started or travelled on (not ones merely shared with you).
  app.get("/journeys/memories", { config: { rateLimit: AUTH_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = memoriesQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    reply.header("Cache-Control", "no-store");
    await sweep();
    const at = now();
    const groupIds = await store().groupIdsFor(session.sub);
    const roles = new Map<string, JourneyRole>();
    const journeys = (await store().listJourneysFor(session.sub, groupIds)).filter((journey) => {
      const role = journeyRole(journey, session.sub, journey.groupId ? groupIds.includes(journey.groupId) : false);
      if (role !== "owner" && role !== "participant") return false;
      roles.set(journey.id, role);
      return true;
    });
    const stops = await store().listStops(journeys.map((journey) => journey.id));
    const today = onThisDay({ journeys, stops, today: parsed.data.date, tzMinutes: parsed.data.tz ?? 0, now: at });
    const reel = memoriesReel({ journeys, stops, roles, now: at });
    const people = await peopleFor(reel.map((journey) => journey.ownerId));
    return { onThisDay: today, reel, people };
  });

  app.post("/journeys", { bodyLimit: 64 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = createJourneySchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const data = parsed.data;
    let audienceUserIds: string[] = [];
    let allowed: Set<string> | undefined;
    if (data.audience.kind === "contacts") {
      audienceUserIds = [...new Set(data.audience.userIds.filter((id) => id !== session.sub))];
      const contacts = await store().contactIdsAmong(session.sub, audienceUserIds);
      if (audienceUserIds.some((id) => !contacts.has(id))) return reply.code(400).send({ error: "You can only share a journey with your contacts." });
      allowed = new Set(audienceUserIds);
    } else {
      const members = await store().groupMemberIds(data.audience.groupId);
      if (!members.includes(session.sub)) return reply.code(403).send({ error: "You're not in that group." });
      allowed = new Set(members);
    }
    const participantIds = (data.participantIds ?? []).filter((id) => allowed!.has(id));
    const startsAt = new Date(data.startsAt);
    const members = buildMembers({ ownerId: session.sub, audienceUserIds, participantIds, allowedParticipantIds: allowed });
    const plan: NewStop[] = (data.plan ?? []).map((item) => ({
      authorId: session.sub, place: item.place, note: item.note || null, mood: item.mood ?? null, at: item.at ? new Date(item.at) : startsAt,
      planned: true, lat: null, lng: null, precision: null, locationExpiresAt: null, photoIds: [], caption: null,
    }));
    const journey = await store().createJourney({
      ownerId: session.sub, title: data.title, cover: data.cover ?? "gradient:dusk", startsAt, endsAt: data.endsAt ? new Date(data.endsAt) : null,
      audienceKind: data.audience.kind, groupId: data.audience.kind === "group" ? data.audience.groupId : null, members,
    }, plan);
    reply.header("Cache-Control", "no-store");
    return reply.code(201).send(await detail(journey, "owner", session.sub));
  });

  app.get("/journeys/:id", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    await sweep();
    reply.header("Cache-Control", "no-store");
    return detail(found.journey, found.role, session.sub);
  });

  app.patch("/journeys/:id", { bodyLimit: 16 * 1024, config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (found.role !== "owner") return reply.code(403).send({ error: "Only the person who started this journey can change it." });
    const parsed = updateJourneySchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const data = parsed.data;
    const { journey } = found;
    const at = now();
    const startsAt = data.startsAt ? new Date(data.startsAt) : journey.startsAt;
    let endsAt = data.endsAt === undefined ? journey.endsAt : data.endsAt ? new Date(data.endsAt) : null;
    if (data.end) endsAt = at;
    if (endsAt && endsAt.getTime() <= startsAt.getTime() && !data.end) return reply.code(400).send({ error: "The end must be after the start" });
    let members = journey.members;
    if (data.audienceUserIds !== undefined || data.participantIds !== undefined) {
      if (journey.audienceKind === "contacts") {
        const audience = data.audienceUserIds ?? journey.members.map((m) => m.userId);
        const unique = [...new Set(audience.filter((id) => id !== session.sub))];
        const contacts = await store().contactIdsAmong(session.sub, unique);
        if (data.audienceUserIds && unique.some((id) => !contacts.has(id))) return reply.code(400).send({ error: "You can only share a journey with your contacts." });
        const participants = data.participantIds ?? journey.members.filter((m) => m.role === "participant").map((m) => m.userId);
        members = buildMembers({ ownerId: session.sub, audienceUserIds: unique, participantIds: participants, allowedParticipantIds: new Set(unique) });
      } else {
        const groupMembers = new Set(journey.groupId ? await store().groupMemberIds(journey.groupId) : []);
        members = buildMembers({ ownerId: session.sub, audienceUserIds: [], participantIds: (data.participantIds ?? []).filter((id) => groupMembers.has(id)), allowedParticipantIds: groupMembers });
      }
    }
    const updated = await store().updateJourney(journey.id, {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.cover !== undefined ? { cover: data.cover } : {}),
      startsAt, endsAt, members,
    });
    if (!updated) return reply.code(404).send({ error: "Journey not found" });
    // People removed from the journey stop sharing; ending a journey stops everyone's live location.
    const live = await store().listLive([journey.id]);
    for (const share of live) {
      const stillIn = share.userId === journey.ownerId || members.some((m) => m.userId === share.userId && m.role === "participant");
      if (!stillIn || journeyStatus(updated, at) === "ended") await store().deleteLive(journey.id, share.userId);
    }
    reply.header("Cache-Control", "no-store");
    return detail(updated, "owner", session.sub);
  });

  app.delete("/journeys/:id", { config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (found.role !== "owner") return reply.code(403).send({ error: "Only the person who started this journey can delete it." });
    await removeObjects(await store().deleteJourney(found.journey.id));
    return { ok: true };
  });

  // ---------- Stops ----------

  async function checkPhotos(journeyId: string, photoIds: string[] | undefined) {
    if (!photoIds?.length) return true;
    for (const id of photoIds) if (!(await store().getPhoto(journeyId, id))) return false;
    return true;
  }

  app.post("/journeys/:id/stops", { bodyLimit: 16 * 1024, config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (!canAddStops(found.role)) return reply.code(403).send({ error: "Only the people on this journey can add to it." });
    const parsed = createStopSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const data = parsed.data;
    const existing = await store().listStops([found.journey.id]);
    if (existing.length >= JOURNEY_STOPS_MAX) return reply.code(400).send({ error: "This journey is full." });
    if (!(await checkPhotos(found.journey.id, data.photoIds))) return reply.code(400).send({ error: "Upload the photos to this journey first." });
    const at = now();
    const stop = await store().createStop(found.journey.id, {
      authorId: session.sub, place: data.place, note: data.note || null, mood: data.mood ?? null, at: data.at ? new Date(data.at) : at,
      planned: data.planned ?? false, ...stopLocationFields(data.location, at), photoIds: data.photoIds ?? [], caption: null,
    });
    await store().updateJourney(found.journey.id, {});
    reply.header("Cache-Control", "no-store");
    return reply.code(201).send({ stop: stopView(stop, at) });
  });

  app.patch("/journeys/:id/stops/:stopId", { bodyLimit: 16 * 1024, config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    const { stopId } = request.params as { stopId: string };
    const stop = ID.test(stopId) ? await store().getStop(found.journey.id, stopId) : null;
    if (!stop) return reply.code(404).send({ error: "Stop not found" });
    if (!canEditStop(found.role, stop, session.sub)) return reply.code(403).send({ error: "You can't change this stop." });
    const parsed = updateStopSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const data = parsed.data;
    if (!(await checkPhotos(found.journey.id, data.photoIds))) return reply.code(400).send({ error: "Upload the photos to this journey first." });
    const at = now();
    const patch: StopPatch = {
      ...(data.place !== undefined ? { place: data.place } : {}),
      ...(data.note !== undefined ? { note: data.note || null } : {}),
      ...(data.mood !== undefined ? { mood: data.mood } : {}),
      ...(data.at !== undefined ? { at: new Date(data.at) } : {}),
      ...(data.planned !== undefined ? { planned: data.planned } : {}),
      ...(data.location !== undefined ? stopLocationFields(data.location, at) : {}),
      ...(data.photoIds !== undefined ? { photoIds: data.photoIds } : {}),
      ...(data.caption !== undefined ? { caption: data.caption || null } : {}),
    };
    // Checking in to a planned stop puts it at "now" unless a time was given.
    if (data.planned === false && stop.planned && data.at === undefined) patch.at = at;
    const removedPhotos = data.photoIds ? stop.photoIds.filter((id) => !data.photoIds!.includes(id)) : [];
    const updated = await store().updateStop(stop.id, patch);
    if (removedPhotos.length) await removeObjects(await store().deletePhotos(found.journey.id, removedPhotos));
    await store().updateJourney(found.journey.id, {});
    reply.header("Cache-Control", "no-store");
    return { stop: stopView(updated, at) };
  });

  app.delete("/journeys/:id/stops/:stopId", { config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    const { stopId } = request.params as { stopId: string };
    const stop = ID.test(stopId) ? await store().getStop(found.journey.id, stopId) : null;
    if (!stop) return reply.code(404).send({ error: "Stop not found" });
    if (!canEditStop(found.role, stop, session.sub)) return reply.code(403).send({ error: "You can't delete this stop." });
    await store().deleteStop(stop.id);
    await removeObjects(await store().deletePhotos(found.journey.id, stop.photoIds));
    return { ok: true };
  });

  // ---------- Photos ----------

  app.post("/journeys/:id/photos", { bodyLimit: 2_200_000, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (!canAddStops(found.role)) return reply.code(403).send({ error: "Only the people on this journey can add photos." });
    const parsed = uploadPhotoSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Use a JPEG, PNG or WebP image" });
    const bytes = new Uint8Array(Buffer.from(parsed.data.data, "base64"));
    const sniffed = sniffImage(bytes);
    if (!sniffed || bytes.length > JOURNEY_PHOTO_MAX_BYTES) return reply.code(400).send({ error: "That photo is too large or isn't an image." });
    if (sniffed.width < 32 || sniffed.height < 32 || sniffed.width > 6000 || sniffed.height > 6000) return reply.code(400).send({ error: "That photo size isn't supported." });
    const id = randomUUID();
    let objectKey: string | null = null;
    const s = await objectStorage();
    if (s) {
      objectKey = "journey/" + randomUUID();
      try { await s.put(objectKey, bytes, sniffed.mime); } catch (error) {
        request.log.warn({ detail: error instanceof Error ? error.message : String(error) }, "journey photo upload to B2 failed; storing inline");
        objectKey = null;
      }
    }
    await store().putPhoto({ id, journeyId: found.journey.id, uploaderId: session.sub, mime: sniffed.mime, byteSize: bytes.length, width: sniffed.width, height: sniffed.height, bytes: objectKey ? null : bytes, objectKey });
    meterUsage({ feature: "upload:journey-photo", kind: "upload", bytes: bytes.length, userId: session.sub });
    return reply.code(201).send({ id, width: sniffed.width, height: sniffed.height });
  });

  app.get("/journeys/:id/photos/:photoId", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    const { photoId } = request.params as { photoId: string };
    const photo = ID.test(photoId) ? await store().getPhoto(found.journey.id, photoId) : null;
    if (!photo) return reply.code(404).send({ error: "Not found" });
    reply.header("Cache-Control", "private, max-age=3600");
    if (photo.objectKey) {
      const s = await objectStorage();
      if (!s) return reply.code(404).send({ error: "Not found" });
      return reply.redirect(await s.url(photo.objectKey), 302);
    }
    if (!photo.bytes) return reply.code(404).send({ error: "Not found" });
    reply.header("Content-Type", photo.mime);
    reply.header("Content-Disposition", "inline");
    return reply.send(Buffer.from(photo.bytes));
  });

  // ---------- Live whereabouts ----------

  app.put("/journeys/:id/live", { bodyLimit: 8 * 1024, config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (!canAddStops(found.role)) return reply.code(403).send({ error: "Only the people on this journey can share where they are." });
    const at = now();
    if (journeyStatus(found.journey, at) === "ended") return reply.code(400).send({ error: "This journey has ended." });
    const parsed = startLiveSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { journey } = found;
    const audience = new Set([journey.ownerId, ...journey.members.map((m) => m.userId), ...(journey.audienceKind === "group" && journey.groupId ? await store().groupMemberIds(journey.groupId) : [])]);
    const viewerIds = [...new Set((parsed.data.viewerIds ?? []).filter((id) => id !== session.sub && audience.has(id)))];
    if (parsed.data.viewerIds?.length && viewerIds.length === 0) return reply.code(400).send({ error: "Choose people who can see this journey." });
    const existing = (await store().listLive([journey.id])).find((share) => share.userId === session.sub && liveActive(share, at));
    const precisionChanged = existing && existing.precision !== parsed.data.precision;
    const share = await store().upsertLive({
      journeyId: journey.id, userId: session.sub, precision: parsed.data.precision, viewerIds,
      startedAt: existing?.startedAt ?? at, expiresAt: new Date(at.getTime() + parsed.data.minutes * 60_000),
      // Switching precision drops the last position so a precise point never lingers under "coarse".
      lat: existing && !precisionChanged ? existing.lat : null,
      lng: existing && !precisionChanged ? existing.lng : null,
      accuracy: existing && !precisionChanged ? existing.accuracy : null,
      updatedAt: existing && !precisionChanged ? existing.updatedAt : null,
    });
    reply.header("Cache-Control", "no-store");
    return { live: { precision: share.precision, expiresAt: share.expiresAt.toISOString(), viewerIds: share.viewerIds } };
  });

  app.post("/journeys/:id/live/position", { bodyLimit: 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    const parsed = positionSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const at = now();
    const share = (await store().listLive([found.journey.id])).find((entry) => entry.userId === session.sub);
    if (!share || !liveActive(share, at) || !canAddStops(found.role) || journeyStatus(found.journey, at) === "ended") {
      if (share) await store().deleteLive(found.journey.id, session.sub);
      return reply.code(409).send({ error: "Live location is off.", code: "live_off" });
    }
    const rounded = roundLocation(parsed.data.lat, parsed.data.lng, share.precision);
    await store().updateLivePosition(found.journey.id, session.sub, { ...rounded, accuracy: coarseAccuracy(share.precision, parsed.data.accuracy), at });
    return { ok: true, expiresAt: share.expiresAt.toISOString() };
  });

  app.delete("/journeys/:id/live", { config: { rateLimit: WRITE_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    await store().deleteLive(found.journey.id, session.sub);
    return { ok: true };
  });

  // ---------- Sophia ----------

  async function hasConsent(userId: string) {
    if (opts.consent) return opts.consent(userId);
    try {
      const { prisma } = await import("../db.js");
      const row = await prisma.cloudSophiaConsent.findFirst({ where: { userId }, orderBy: { grantedAt: "desc" } });
      return consentIsActive(row, userId);
    } catch {
      return false;
    }
  }

  async function modelFor(request: FastifyRequest): Promise<Complete | null> {
    if (opts.complete !== undefined) return opts.complete;
    const config = opts.modelConfig ?? (await import("./sophia-avatar.js")).liveModelConfig();
    if (resolveModelMode(config) !== "real") return null;
    return async (prompt) => (await callSophiaModel({
      purpose: prompt.purpose,
      config,
      log: request.log,
      temperature: 0.7,
      maxTokens: prompt.maxTokens,
      timeoutMs: 30_000,
      responseFormat: { type: "json_object" },
      messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }],
    })).text;
  }

  /** Consent, configuration and the daily budget, then one model call parsed by accept(). */
  async function askSophia<T>(request: FastifyRequest, reply: FastifyReply, userId: string, purpose: string, maxTokens: number, prompt: { system: string; user: string }, accept: (text: string) => T | null): Promise<T | null> {
    if (!(await hasConsent(userId))) {
      reply.code(403).send({ error: "Turn on Cloud Sophia in your chat with Sophia to let her help with journeys.", code: "cloud_consent_required" });
      return null;
    }
    const complete = await modelFor(request);
    if (!complete) {
      reply.code(503).send({ error: "Sophia isn't available right now.", code: "ai_unavailable" });
      return null;
    }
    const spend = consumeJourneyAi(budget, userId, now(), aiLimit);
    if (!spend.ok) {
      reply.code(429).send({ error: "Sophia has helped with a lot of journeys today. Try again tomorrow.", code: "journey_ai_daily_limit" });
      return null;
    }
    try {
      const result = accept(await complete({ ...prompt, purpose, maxTokens }));
      if (result) return result;
      refundJourneyAi(budget, userId);
      reply.code(502).send({ error: "Sophia's answer didn't come through. Try again.", code: "model_bad_response" });
      return null;
    } catch (error) {
      refundJourneyAi(budget, userId);
      request.log.warn({ purpose, detail: error instanceof Error ? error.message : String(error) }, "journey AI call failed");
      reply.code(502).send({ error: "Sophia couldn't answer just now. Try again.", code: "model_error" });
      return null;
    }
  }

  function remaining(userId: string) {
    const used = budget.get(userId);
    const day = now().toISOString().slice(0, 10);
    return Math.max(0, aiLimit - (used && used.day === day ? used.calls : 0));
  }

  app.get("/journeys/ai/quota", async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    return { limit: aiLimit, remaining: remaining(session.sub) };
  });

  app.post("/journeys/ai/itinerary", { bodyLimit: 4 * 1024, config: { rateLimit: AI_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const parsed = itineraryRequestSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const startsAt = parsed.data.startsAt ?? now().toISOString();
    const itinerary = await askSophia(request, reply, session.sub, "journey-itinerary", 1800, itineraryPrompt({ ...parsed.data, startsAt }), (text) => acceptItinerary(text, startsAt));
    if (!itinerary) return;
    return { itinerary, remaining: remaining(session.sub) };
  });

  app.post("/journeys/:id/ai/next", { bodyLimit: 1024, config: { rateLimit: AI_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (!canAddStops(found.role)) return reply.code(403).send({ error: "Only the people on this journey can ask Sophia here." });
    const parsed = aiLanguageSchema.safeParse(request.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const stops = await store().listStops([found.journey.id]);
    const suggestion = await askSophia(request, reply, session.sub, "journey-next", 400, nextStopPrompt({ journey: found.journey, stops, language: parsed.data.language as JourneyLanguage | undefined, now: now() }), acceptNextStop);
    if (!suggestion) return;
    return { suggestion, remaining: remaining(session.sub) };
  });

  app.post("/journeys/:id/ai/caption", { bodyLimit: 1024, config: { rateLimit: AI_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    const parsed = captionRequestSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const stop = await store().getStop(found.journey.id, parsed.data.stopId);
    if (!stop) return reply.code(404).send({ error: "Stop not found" });
    if (!canEditStop(found.role, stop, session.sub)) return reply.code(403).send({ error: "You can't change this stop." });
    const result = await askSophia(request, reply, session.sub, "journey-caption", 200, captionPrompt({ journey: found.journey, stop, language: parsed.data.language }), acceptCaption);
    if (!result) return;
    const updated = await store().updateStop(stop.id, { caption: result.caption });
    return { stop: stopView(updated, now()), remaining: remaining(session.sub) };
  });

  app.post("/journeys/:id/ai/recap", { bodyLimit: 1024, config: { rateLimit: AI_LIMIT } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const found = await access(request, reply, session.sub);
    if (!found) return;
    if (!canAddStops(found.role)) return reply.code(403).send({ error: "Only the people on this journey can ask for a recap." });
    const parsed = aiLanguageSchema.safeParse(request.body ?? {});
    if (!parsed.success) return invalid(reply, parsed.error);
    const stops = await store().listStops([found.journey.id]);
    if (!stops.some((stop) => !stop.planned)) return reply.code(400).send({ error: "Add a few moments first, then Sophia can tell the story." });
    const recap = await askSophia(request, reply, session.sub, "journey-recap", 900, recapPrompt({ journey: found.journey, stops, language: parsed.data.language }), (text) => acceptRecap(text, now()));
    if (!recap) return;
    await store().updateJourney(found.journey.id, { recap });
    return { recap, remaining: remaining(session.sub) };
  });
}
