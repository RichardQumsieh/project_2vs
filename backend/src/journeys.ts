/**
 * Journeys: trips and outings shared as a timeline with chosen people.
 *
 * Pure rules (validation, who may see what, location rounding and expiry, AI prompts and
 * parsing, the daily AI budget) live here so they are unit tested without a database.
 *
 * Privacy model
 * - A journey is visible only to its owner, its participants, the contacts it was shared with,
 *   or the members of the one group it was shared with. There is no public view.
 * - Locations are optional and opt-in per stop. Each stop location expires (1, 7 or 30 days) and is
 *   then wiped; the place name stays. Coarse locations are rounded on the server (~1 km). The author
 *   may instead choose "keep" (keepDays 0) for a memory pinned on the map; it stays until removed and
 *   is still visible only to the journey's audience.
 * - Live whereabouts are opt-in per journey, have an auto-stop time (at most 12 hours), can be
 *   limited to some of the audience, and are deleted when stopped or expired.
 * - Coordinates are never sent to the AI; Sophia only sees place names, times, notes and moods.
 */
import { z } from "zod";
import { languageRule } from "./sophia-prompt.js";

export const JOURNEY_TITLE_MAX = 80;
export const JOURNEY_PLACE_MAX = 80;
export const JOURNEY_NOTE_MAX = 600;
export const JOURNEY_CAPTION_MAX = 300;
export const JOURNEY_AUDIENCE_MAX = 50;
export const JOURNEY_PARTICIPANTS_MAX = 12;
export const JOURNEY_STOPS_MAX = 120;
export const JOURNEY_PHOTOS_PER_STOP = 6;
export const JOURNEY_PHOTO_MAX_BYTES = 1536 * 1024;
/** Sophia calls (itinerary, next stop, caption, recap) one person may make per UTC day. */
export const JOURNEY_AI_DAILY_LIMIT = 25;
export const LIVE_MIN_MINUTES = 15;
export const LIVE_MAX_MINUTES = 12 * 60;
export const LOCATION_KEEP_DAYS = [1, 7, 30] as const;
/** keepDays 0 = keep the pin with the memory until it is removed (about 100 years). */
export const LOCATION_KEEP_FOREVER_MS = 100 * 365 * 86_400_000;
/** "On this day" looks back at most this many years; the memories reel lists at most this many journeys. */
export const MEMORIES_MAX_YEARS = 30;
export const MEMORIES_REEL_MAX = 60;
/** Friends' journeys stay in the Journeys list this long after they end. */
export const FRIEND_ENDED_GRACE_MS = 3 * 86_400_000;

export const MOODS = ["joy", "calm", "awe", "adventure", "cozy", "love", "hungry", "tired"] as const;
export type Mood = (typeof MOODS)[number];
export const PRECISIONS = ["coarse", "precise"] as const;
export type Precision = (typeof PRECISIONS)[number];
export const COVER_GRADIENTS = ["dusk", "desert", "ocean", "aurora", "neon", "forest", "rose", "night"] as const;
export type JourneyLanguage = "en" | "ar";

export type MemberRole = "participant" | "viewer";
export type JourneyRole = "owner" | MemberRole;
export type AudienceKind = "contacts" | "group";

export type JourneyMember = { userId: string; role: MemberRole };
export type JourneyRecap = { title: string; story: string; createdAt: string };

export type JourneyRecord = {
  id: string;
  ownerId: string;
  title: string;
  /** "gradient:<name>" or "photo:<journey photo id>". */
  cover: string | null;
  startsAt: Date;
  endsAt: Date | null;
  audienceKind: AudienceKind;
  groupId: string | null;
  recap: JourneyRecap | null;
  createdAt: Date;
  updatedAt: Date;
  members: JourneyMember[];
};

export type StopRecord = {
  id: string;
  journeyId: string;
  authorId: string;
  place: string;
  note: string | null;
  mood: Mood | null;
  at: Date;
  /** Planned (from an itinerary) and not reached yet. */
  planned: boolean;
  lat: number | null;
  lng: number | null;
  precision: Precision | null;
  locationExpiresAt: Date | null;
  photoIds: string[];
  caption: string | null;
  createdAt: Date;
};

export type LiveShareRecord = {
  journeyId: string;
  userId: string;
  precision: Precision;
  /** Empty means everyone who can see the journey. */
  viewerIds: string[];
  startedAt: Date;
  expiresAt: Date;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  updatedAt: Date | null;
};

const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F\u2028\u2029]/;
const LINE_CONTROL = /[\u0000-\u001F\u007F\u2028\u2029]/;
const uuid = z.string().regex(/^[0-9a-f-]{36}$/i, "Invalid id");
const iso = z.string().datetime({ offset: true });
const oneLine = (max: number) => z.string().trim().min(1).max(max).refine((value) => !LINE_CONTROL.test(value), "Use a single line");
const multiLine = (max: number) => z.string().trim().max(max).refine((value) => !CONTROL.test(value), "Invalid text");
const cover = z.string().max(64).refine((value) => isValidCover(value), "Unknown cover");

export function isValidCover(value: string) {
  if (value.startsWith("gradient:")) return (COVER_GRADIENTS as readonly string[]).includes(value.slice(9));
  if (value.startsWith("photo:")) return /^[0-9a-f-]{36}$/i.test(value.slice(6));
  return false;
}

const locationInput = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  precision: z.enum(PRECISIONS),
  keepDays: z.union([z.literal(0), z.literal(1), z.literal(7), z.literal(30)]).optional(),
}).strict();

const plannedStop = z.object({
  place: oneLine(JOURNEY_PLACE_MAX),
  note: multiLine(JOURNEY_NOTE_MAX).optional(),
  mood: z.enum(MOODS).nullable().optional(),
  at: iso.optional(),
}).strict();

export const createJourneySchema = z.object({
  title: oneLine(JOURNEY_TITLE_MAX),
  cover: cover.nullable().optional(),
  startsAt: iso,
  endsAt: iso.nullable().optional(),
  audience: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("contacts"), userIds: z.array(uuid).max(JOURNEY_AUDIENCE_MAX) }).strict(),
    z.object({ kind: z.literal("group"), groupId: uuid }).strict(),
  ]),
  participantIds: z.array(uuid).max(JOURNEY_PARTICIPANTS_MAX).optional(),
  /** Stops from a Sophia itinerary, saved as planned. */
  plan: z.array(plannedStop).max(40).optional(),
}).strict().refine((value) => !value.endsAt || Date.parse(value.endsAt) > Date.parse(value.startsAt), "The end must be after the start");

export const updateJourneySchema = z.object({
  title: oneLine(JOURNEY_TITLE_MAX).optional(),
  cover: cover.nullable().optional(),
  startsAt: iso.optional(),
  endsAt: iso.nullable().optional(),
  /** Ends the journey now. */
  end: z.literal(true).optional(),
  audienceUserIds: z.array(uuid).max(JOURNEY_AUDIENCE_MAX).optional(),
  participantIds: z.array(uuid).max(JOURNEY_PARTICIPANTS_MAX).optional(),
}).strict().refine((value) => Object.values(value).some((entry) => entry !== undefined), "Nothing to update");

export const createStopSchema = z.object({
  place: oneLine(JOURNEY_PLACE_MAX),
  note: multiLine(JOURNEY_NOTE_MAX).optional(),
  mood: z.enum(MOODS).nullable().optional(),
  at: iso.optional(),
  planned: z.boolean().optional(),
  location: locationInput.nullable().optional(),
  photoIds: z.array(uuid).max(JOURNEY_PHOTOS_PER_STOP).optional(),
}).strict();

export const updateStopSchema = z.object({
  place: oneLine(JOURNEY_PLACE_MAX).optional(),
  note: multiLine(JOURNEY_NOTE_MAX).nullable().optional(),
  mood: z.enum(MOODS).nullable().optional(),
  at: iso.optional(),
  planned: z.boolean().optional(),
  location: locationInput.nullable().optional(),
  photoIds: z.array(uuid).max(JOURNEY_PHOTOS_PER_STOP).optional(),
  caption: multiLine(JOURNEY_CAPTION_MAX).nullable().optional(),
}).strict().refine((value) => Object.values(value).some((entry) => entry !== undefined), "Nothing to update");

export const startLiveSchema = z.object({
  precision: z.enum(PRECISIONS),
  minutes: z.number().int().min(LIVE_MIN_MINUTES).max(LIVE_MAX_MINUTES),
  viewerIds: z.array(uuid).max(JOURNEY_AUDIENCE_MAX).optional(),
}).strict();

export const positionSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().min(0).max(100_000).optional(),
}).strict();

export const uploadPhotoSchema = z.object({
  mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.string().min(16).max(Math.ceil((JOURNEY_PHOTO_MAX_BYTES * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

const language = z.enum(["en", "ar"]).optional();
export const itineraryRequestSchema = z.object({
  prompt: z.string().trim().min(3).max(400).refine((value) => !CONTROL.test(value), "Invalid text"),
  language,
  startsAt: iso.optional(),
}).strict();
export const aiLanguageSchema = z.object({ language }).strict();
export const captionRequestSchema = z.object({ stopId: uuid, language }).strict();

// ---------- Access ----------

/** The viewer's role, or null when they may not see the journey at all. */
export function journeyRole(journey: Pick<JourneyRecord, "ownerId" | "members" | "audienceKind" | "groupId">, userId: string, inGroup: boolean): JourneyRole | null {
  if (journey.ownerId === userId) return "owner";
  const member = journey.members.find((entry) => entry.userId === userId);
  if (member) return member.role;
  if (journey.audienceKind === "group" && journey.groupId && inGroup) return "viewer";
  return null;
}

export function canAddStops(role: JourneyRole | null) {
  return role === "owner" || role === "participant";
}

export function canEditStop(role: JourneyRole | null, stop: Pick<StopRecord, "authorId">, userId: string) {
  return role === "owner" || (role === "participant" && stop.authorId === userId);
}

/**
 * Builds the member list from the owner's choices. Participants must be in the audience
 * (or, for a group journey, members of the group); the owner is never a member row.
 */
export function buildMembers(input: { ownerId: string; audienceUserIds: string[]; participantIds: string[]; allowedParticipantIds?: Set<string> }): JourneyMember[] {
  const participants = new Set(input.participantIds.filter((id) => id !== input.ownerId));
  const members = new Map<string, JourneyMember>();
  for (const id of input.audienceUserIds) {
    if (id === input.ownerId) continue;
    members.set(id, { userId: id, role: participants.has(id) ? "participant" : "viewer" });
  }
  for (const id of participants) {
    if (members.has(id)) continue;
    if (input.allowedParticipantIds && !input.allowedParticipantIds.has(id)) continue;
    members.set(id, { userId: id, role: "participant" });
  }
  return [...members.values()];
}

export function journeyStatus(journey: Pick<JourneyRecord, "startsAt" | "endsAt">, now: Date): "upcoming" | "active" | "ended" {
  if (now.getTime() < journey.startsAt.getTime()) return "upcoming";
  if (journey.endsAt && now.getTime() >= journey.endsAt.getTime()) return "ended";
  return "active";
}

/** Friends see upcoming and active journeys, and ended ones for a few days. */
export function showInFriendsList(journey: Pick<JourneyRecord, "startsAt" | "endsAt">, now: Date) {
  const status = journeyStatus(journey, now);
  if (status !== "ended") return true;
  return now.getTime() - (journey.endsAt?.getTime() ?? 0) < FRIEND_ENDED_GRACE_MS;
}

// ---------- Locations ----------

/** Coarse is ~1 km (2 decimals); precise keeps ~1 m (5 decimals). */
export function roundLocation(lat: number, lng: number, precision: Precision) {
  const digits = precision === "coarse" ? 2 : 5;
  const factor = 10 ** digits;
  const round = (value: number) => Math.round(value * factor) / factor;
  return { lat: round(lat), lng: round(lng) };
}

export function coarseAccuracy(precision: Precision, accuracy: number | undefined | null) {
  if (precision === "coarse") return Math.max(1000, Math.round(accuracy ?? 0));
  return accuracy === undefined || accuracy === null ? null : Math.round(accuracy);
}

export function stopLocationFields(location: z.infer<typeof locationInput> | null | undefined, now: Date) {
  if (!location) return { lat: null, lng: null, precision: null, locationExpiresAt: null };
  const rounded = roundLocation(location.lat, location.lng, location.precision);
  const days = location.keepDays ?? 7;
  const keepMs = days === 0 ? LOCATION_KEEP_FOREVER_MS : days * 86_400_000;
  return { ...rounded, precision: location.precision, locationExpiresAt: new Date(now.getTime() + keepMs) };
}

export function locationVisible(stop: Pick<StopRecord, "lat" | "lng" | "locationExpiresAt">, now: Date) {
  return stop.lat !== null && stop.lng !== null && stop.locationExpiresAt !== null && stop.locationExpiresAt.getTime() > now.getTime();
}

export function liveActive(share: Pick<LiveShareRecord, "expiresAt">, now: Date) {
  return share.expiresAt.getTime() > now.getTime();
}

/** Whether the viewer may see this live share's position. */
export function canSeeLive(share: Pick<LiveShareRecord, "userId" | "viewerIds" | "expiresAt">, viewerId: string, now: Date) {
  if (!liveActive(share, now)) return false;
  if (share.userId === viewerId) return true;
  return share.viewerIds.length === 0 || share.viewerIds.includes(viewerId);
}

// ---------- Views ----------

export function stopView(stop: StopRecord, now: Date) {
  const visible = locationVisible(stop, now);
  return {
    id: stop.id,
    authorId: stop.authorId,
    place: stop.place,
    note: stop.note,
    mood: stop.mood,
    at: stop.at.toISOString(),
    planned: stop.planned,
    location: visible ? { lat: stop.lat!, lng: stop.lng!, precision: stop.precision ?? "coarse", expiresAt: stop.locationExpiresAt!.toISOString() } : null,
    photoIds: stop.photoIds,
    caption: stop.caption,
  };
}

export function liveView(share: LiveShareRecord) {
  return {
    userId: share.userId,
    precision: share.precision,
    startedAt: share.startedAt.toISOString(),
    expiresAt: share.expiresAt.toISOString(),
    position: share.lat !== null && share.lng !== null ? { lat: share.lat, lng: share.lng, accuracy: share.accuracy, at: share.updatedAt?.toISOString() ?? null } : null,
  };
}

export function sortStops(stops: StopRecord[]) {
  return [...stops].sort((a, b) => a.at.getTime() - b.at.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
}

/** Index of the "you are here" stop: the latest reached stop, or -1 when none is reached yet. */
export function currentStopIndex(stops: Pick<StopRecord, "planned" | "at">[], now: Date) {
  let index = -1;
  stops.forEach((stop, i) => {
    if (!stop.planned && stop.at.getTime() <= now.getTime()) index = i;
  });
  return index;
}

export function journeySummary(journey: JourneyRecord, role: JourneyRole, now: Date, extra: { stopCount: number; lastPlace: string | null; liveCount: number }) {
  return {
    id: journey.id,
    ownerId: journey.ownerId,
    title: journey.title,
    cover: journey.cover,
    startsAt: journey.startsAt.toISOString(),
    endsAt: journey.endsAt?.toISOString() ?? null,
    status: journeyStatus(journey, now),
    role,
    audienceKind: journey.audienceKind,
    stopCount: extra.stopCount,
    lastPlace: extra.lastPlace,
    liveCount: extra.liveCount,
    updatedAt: journey.updatedAt.toISOString(),
  };
}

export function journeyDetail(input: { journey: JourneyRecord; role: JourneyRole; viewerId: string; stops: StopRecord[]; live: LiveShareRecord[]; now: Date }) {
  const { journey, role, viewerId, now } = input;
  const stops = sortStops(input.stops);
  const visibleLive = input.live.filter((share) => canSeeLive(share, viewerId, now));
  const mine = input.live.find((share) => share.userId === viewerId && liveActive(share, now));
  return {
    ...journeySummary(journey, role, now, { stopCount: stops.length, lastPlace: lastReachedPlace(stops, now), liveCount: visibleLive.length }),
    groupId: role === "owner" ? journey.groupId : null,
    // Only the owner sees exactly who else the journey was shared with.
    members: role === "owner" ? journey.members : journey.members.filter((member) => member.role === "participant"),
    recap: journey.recap,
    stops: stops.map((stop) => stopView(stop, now)),
    currentIndex: currentStopIndex(stops, now),
    live: visibleLive.map(liveView),
    myLive: mine ? { precision: mine.precision, expiresAt: mine.expiresAt.toISOString(), viewerIds: mine.viewerIds } : null,
  };
}

function lastReachedPlace(stops: StopRecord[], now: Date) {
  const index = currentStopIndex(stops, now);
  return index >= 0 ? stops[index]!.place : null;
}

// ---------- Memories ----------

export const memoriesQuerySchema = z.object({
  /** The viewer's local calendar date. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The viewer's UTC offset in minutes (east positive, e.g. 180 for Amman). */
  tz: z.coerce.number().int().min(-14 * 60).max(14 * 60).optional(),
}).strict();

/** The local calendar date (YYYY-MM-DD) of an instant at a UTC offset. */
export function localDate(at: Date, tzMinutes: number) {
  return new Date(at.getTime() + tzMinutes * 60_000).toISOString().slice(0, 10);
}

/** Feb 29 memories surface on Feb 28 in years without one. */
function sameDayOfYear(memory: string, today: string) {
  const md = memory.slice(5);
  const todayMd = today.slice(5);
  if (md === todayMd) return true;
  const year = Number(today.slice(0, 4));
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return md === "02-29" && todayMd === "02-28" && !leap;
}

export type OnThisDayItem = {
  journeyId: string; title: string; cover: string | null; yearsAgo: number; date: string;
  stop: ReturnType<typeof stopView> | null;
};

/**
 * "On this day": reached moments (and journeys that started) on today's month and day in earlier years.
 * One item per journey and year, preferring a moment with photos. Planned stops never count.
 */
export function onThisDay(input: { journeys: JourneyRecord[]; stops: StopRecord[]; today: string; tzMinutes: number; now: Date }): OnThisDayItem[] {
  const { today, tzMinutes, now } = input;
  const thisYear = Number(today.slice(0, 4));
  const best = new Map<string, OnThisDayItem & { score: number }>();
  const consider = (journey: JourneyRecord, date: string, stop: StopRecord | null) => {
    const years = thisYear - Number(date.slice(0, 4));
    if (years < 1 || years > MEMORIES_MAX_YEARS || !sameDayOfYear(date, today)) return;
    const key = journey.id + ":" + years;
    const score = stop ? 1 + Math.min(stop.photoIds.length, 6) + (stop.caption || stop.note ? 1 : 0) : 0;
    const existing = best.get(key);
    if (existing && existing.score >= score) return;
    best.set(key, { journeyId: journey.id, title: journey.title, cover: journey.cover, yearsAgo: years, date, stop: stop ? stopView(stop, now) : null, score });
  };
  const byId = new Map(input.journeys.map((journey) => [journey.id, journey]));
  for (const journey of input.journeys) consider(journey, localDate(journey.startsAt, tzMinutes), null);
  for (const stop of input.stops) {
    const journey = byId.get(stop.journeyId);
    if (!journey || stop.planned) continue;
    consider(journey, localDate(stop.at, tzMinutes), stop);
  }
  return [...best.values()]
    .sort((a, b) => a.yearsAgo - b.yearsAgo || b.score - a.score)
    .slice(0, 12)
    .map(({ score: _score, ...item }) => item);
}

/** Past journeys as a reel: newest first, with a few photos and places from each. */
export function memoriesReel(input: { journeys: JourneyRecord[]; stops: StopRecord[]; roles: Map<string, JourneyRole>; now: Date }) {
  const ended = input.journeys.filter((journey) => journeyStatus(journey, input.now) === "ended");
  return ended
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
    .slice(0, MEMORIES_REEL_MAX)
    .map((journey) => {
      const reached = sortStops(input.stops.filter((stop) => stop.journeyId === journey.id && !stop.planned));
      const photos = reached.flatMap((stop) => stop.photoIds).slice(0, 6);
      const places = [...new Set(reached.map((stop) => stop.place))].slice(0, 3);
      return {
        id: journey.id, ownerId: journey.ownerId, title: journey.title, cover: journey.cover,
        startsAt: journey.startsAt.toISOString(), endsAt: journey.endsAt?.toISOString() ?? null,
        role: input.roles.get(journey.id) ?? "viewer", stopCount: reached.length, photoIds: photos, places,
        recapTitle: journey.recap?.title ?? null,
      };
    });
}

// ---------- Daily AI budget ----------

export type JourneyAiBudget = Map<string, { day: string; calls: number }>;

export function consumeJourneyAi(budget: JourneyAiBudget, userId: string, now: Date, limit = JOURNEY_AI_DAILY_LIMIT) {
  const day = now.toISOString().slice(0, 10);
  const used = budget.get(userId);
  const calls = used && used.day === day ? used.calls : 0;
  if (calls >= limit) return { ok: false as const, remaining: 0 };
  budget.set(userId, { day, calls: calls + 1 });
  if (budget.size > 5_000) for (const [key, entry] of budget) if (entry.day !== day) budget.delete(key);
  return { ok: true as const, remaining: limit - calls - 1 };
}

/** Gives the call back when the model failed, so errors don't eat the budget. */
export function refundJourneyAi(budget: JourneyAiBudget, userId: string) {
  const used = budget.get(userId);
  if (used && used.calls > 0) used.calls -= 1;
}

// ---------- Sophia prompts ----------

type Prompt = { system: string; user: string };

function persona(language: JourneyLanguage | undefined) {
  return [
    "You are Sophia, a warm, well-travelled companion inside a private messenger.",
    "You help friends plan and remember journeys. Be vivid but concise; no hashtags, no emoji spam (one emoji at most).",
    "Never invent private facts about people. Never mention coordinates. Keep content neutral and inclusive; avoid religious framing.",
    languageRule(language ?? "en"),
    "Return only a JSON object, no markdown.",
  ].filter(Boolean).join("\n");
}

function stopLine(stop: Pick<StopRecord, "place" | "at" | "note" | "mood" | "planned">) {
  const parts = [stop.at.toISOString().slice(0, 16).replace("T", " "), stop.place];
  if (stop.planned) parts.push("(planned)");
  if (stop.mood) parts.push("mood: " + stop.mood);
  if (stop.note) parts.push("note: " + stop.note.slice(0, 200));
  return "- " + parts.join(" | ");
}

export function itineraryPrompt(input: { prompt: string; language?: JourneyLanguage; startsAt?: string }): Prompt {
  return {
    system: [
      persona(input.language),
      'Plan a realistic itinerary. JSON shape: {"title":"short journey title","summary":"one or two sentences","stops":[{"day":1,"time":"09:00","place":"place name","note":"what to do, one or two sentences","mood":"' + MOODS.join("|") + '"}]}',
      "3 to 6 stops per day, at most 30 stops. Times are local 24h HH:MM. Order stops by day and time. Include travel and rest sensibly.",
    ].join("\n"),
    user: "Request: " + input.prompt + (input.startsAt ? "\nStarts: " + input.startsAt.slice(0, 10) : ""),
  };
}

export function nextStopPrompt(input: { journey: Pick<JourneyRecord, "title">; stops: StopRecord[]; language?: JourneyLanguage; now: Date }): Prompt {
  const stops = sortStops(input.stops).slice(-12);
  return {
    system: [persona(input.language), 'Suggest the single best next stop. JSON shape: {"place":"place name","note":"what to do there, one sentence","why":"why now, one short sentence","mood":"' + MOODS.join("|") + '"}'].join("\n"),
    user: ["Journey: " + input.journey.title, "Now: " + input.now.toISOString().slice(0, 16).replace("T", " ") + " UTC", "Timeline so far:", ...(stops.length ? stops.map(stopLine) : ["(nothing yet)"])].join("\n"),
  };
}

export function captionPrompt(input: { journey: Pick<JourneyRecord, "title">; stop: StopRecord; language?: JourneyLanguage }): Prompt {
  return {
    system: [persona(input.language), 'Write a short, evocative caption (max 140 characters) for this moment. JSON shape: {"caption":"..."}'].join("\n"),
    user: ["Journey: " + input.journey.title, "Moment:", stopLine(input.stop), input.stop.photoIds.length ? "It has " + input.stop.photoIds.length + " photo(s)." : ""].filter(Boolean).join("\n"),
  };
}

export function recapPrompt(input: { journey: Pick<JourneyRecord, "title" | "startsAt" | "endsAt">; stops: StopRecord[]; language?: JourneyLanguage }): Prompt {
  const stops = sortStops(input.stops).filter((stop) => !stop.planned).slice(0, 60);
  return {
    system: [persona(input.language), 'Write an end-of-journey recap story told warmly in second person plural ("you"), 120 to 220 words, in short paragraphs, following the timeline. JSON shape: {"title":"a poetic recap title","story":"..."}'].join("\n"),
    user: ["Journey: " + input.journey.title, "From " + input.journey.startsAt.toISOString().slice(0, 10) + (input.journey.endsAt ? " to " + input.journey.endsAt.toISOString().slice(0, 10) : ""), "Moments:", ...(stops.length ? stops.map(stopLine) : ["(no moments recorded)"])].join("\n"),
  };
}

function parseJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\x60\x60\x60$/, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(trimmed.slice(start, end + 1));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function clean(value: unknown, max: number, multiline = false): string | null {
  if (typeof value !== "string") return null;
  let text = value.replace(multiline ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F\u2028\u2029]+/g, " ").trim();
  if (!multiline) text = text.replace(/\s+/g, " ");
  if (!text) return null;
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

function moodOf(value: unknown): Mood | null {
  return typeof value === "string" && (MOODS as readonly string[]).includes(value) ? value as Mood : null;
}

export type ItineraryStop = { day: number; time: string | null; place: string; note: string | null; mood: Mood | null; at: string | null };
export type Itinerary = { title: string; summary: string | null; stops: ItineraryStop[] };

/** Turns a day number and HH:MM into an ISO time relative to the start date (UTC wall clock). */
export function itineraryTime(startsAt: string | undefined, day: number, time: string | null) {
  if (!startsAt) return null;
  const base = new Date(startsAt);
  if (Number.isNaN(base.getTime())) return null;
  const match = time ? /^(\d{1,2}):(\d{2})$/.exec(time) : null;
  const hours = match ? Math.min(23, Number(match[1])) : 9;
  const minutes = match ? Math.min(59, Number(match[2])) : 0;
  const date = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + Math.max(0, day - 1), hours, minutes));
  return date.toISOString();
}

export function acceptItinerary(text: string, startsAt?: string): Itinerary | null {
  const json = parseJson(text);
  if (!json) return null;
  const title = clean(json.title, JOURNEY_TITLE_MAX);
  if (!title || !Array.isArray(json.stops)) return null;
  const stops: ItineraryStop[] = [];
  for (const raw of json.stops.slice(0, 30)) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const place = clean(entry.place, JOURNEY_PLACE_MAX);
    if (!place) continue;
    const day = typeof entry.day === "number" && Number.isFinite(entry.day) ? Math.min(30, Math.max(1, Math.round(entry.day))) : 1;
    const time = typeof entry.time === "string" && /^\d{1,2}:\d{2}$/.test(entry.time.trim()) ? entry.time.trim().padStart(5, "0") : null;
    stops.push({ day, time, place, note: clean(entry.note, JOURNEY_NOTE_MAX), mood: moodOf(entry.mood), at: itineraryTime(startsAt, day, time) });
  }
  if (stops.length === 0) return null;
  stops.sort((a, b) => a.day - b.day || (a.time ?? "").localeCompare(b.time ?? ""));
  return { title, summary: clean(json.summary, 300), stops };
}

export function acceptNextStop(text: string) {
  const json = parseJson(text);
  const place = clean(json?.place, JOURNEY_PLACE_MAX);
  if (!json || !place) return null;
  return { place, note: clean(json.note, JOURNEY_NOTE_MAX), why: clean(json.why, 200), mood: moodOf(json.mood) };
}

export function acceptCaption(text: string) {
  const caption = clean(parseJson(text)?.caption, JOURNEY_CAPTION_MAX);
  return caption ? { caption } : null;
}

export function acceptRecap(text: string, now: Date): JourneyRecap | null {
  const json = parseJson(text);
  const title = clean(json?.title, 120);
  const story = clean(json?.story, 4000, true);
  if (!title || !story || story.length < 40) return null;
  return { title, story, createdAt: now.toISOString() };
}

export function readRecap(value: unknown): JourneyRecap | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.title !== "string" || typeof record.story !== "string") return null;
  return { title: record.title, story: record.story, createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date(0).toISOString() };
}
