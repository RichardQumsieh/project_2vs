/**
 * Journeys: pure helpers shared by the screens (no React Native imports, so they are unit tested).
 */

export type JourneyMood = "joy" | "calm" | "awe" | "adventure" | "cozy" | "love" | "hungry" | "tired";
export type LocationPrecision = "coarse" | "precise";
export type JourneyStatus = "upcoming" | "active" | "ended";
export type JourneyRole = "owner" | "participant" | "viewer";

export type JourneyPerson = { id: string; username: string; displayName: string | null; avatarUrl: string | null };
export type JourneySummary = {
  id: string; ownerId: string; title: string; cover: string | null; startsAt: string; endsAt: string | null; status: JourneyStatus;
  role: JourneyRole; audienceKind: "contacts" | "group"; stopCount: number; lastPlace: string | null; liveCount: number; updatedAt: string;
};
export type JourneyStop = {
  id: string; authorId: string; place: string; note: string | null; mood: JourneyMood | null; at: string; planned: boolean;
  location: { lat: number; lng: number; precision: LocationPrecision; expiresAt: string } | null; photoIds: string[]; caption: string | null;
};
export type JourneyLive = { userId: string; precision: LocationPrecision; startedAt: string; expiresAt: string; position: { lat: number; lng: number; accuracy: number | null; at: string | null } | null };
export type JourneyDetail = JourneySummary & {
  groupId: string | null;
  members: { userId: string; role: "participant" | "viewer" }[];
  recap: { title: string; story: string; createdAt: string } | null;
  stops: JourneyStop[];
  currentIndex: number;
  live: JourneyLive[];
  myLive: { precision: LocationPrecision; expiresAt: string; viewerIds: string[] } | null;
};
export type ItineraryStop = { day: number; time: string | null; place: string; note: string | null; mood: JourneyMood | null; at: string | null };
export type Itinerary = { title: string; summary: string | null; stops: ItineraryStop[] };

export const MOODS: readonly { id: JourneyMood; emoji: string }[] = [
  { id: "joy", emoji: "😄" }, { id: "calm", emoji: "😌" }, { id: "awe", emoji: "🤩" }, { id: "adventure", emoji: "🧭" },
  { id: "cozy", emoji: "☕" }, { id: "love", emoji: "🥰" }, { id: "hungry", emoji: "🍽️" }, { id: "tired", emoji: "😴" },
];

export function moodEmoji(mood: JourneyMood | null | undefined) {
  return MOODS.find((entry) => entry.id === mood)?.emoji ?? null;
}

/** Cover gradients (content colours, independent of the app theme). "neon" is the Vice City one. */
export const COVER_GRADIENTS: Record<string, readonly [string, string, string]> = {
  dusk: ["#FF9A8B", "#C86DD7", "#4B3A8C"],
  desert: ["#FDE68A", "#F59E0B", "#B4532A"],
  ocean: ["#67E8F9", "#2563EB", "#1E1B4B"],
  aurora: ["#6EE7B7", "#22D3EE", "#7C3AED"],
  neon: ["#FF2D95", "#A855F7", "#00E5FF"],
  forest: ["#BBF7D0", "#4E806B", "#14352A"],
  rose: ["#FFE4E6", "#FB7185", "#9F1239"],
  night: ["#818CF8", "#312E81", "#0B1024"],
};
export const COVER_IDS = Object.keys(COVER_GRADIENTS);

export function coverGradient(cover: string | null | undefined): readonly [string, string, string] {
  const id = cover?.startsWith("gradient:") ? cover.slice(9) : "dusk";
  return COVER_GRADIENTS[id] ?? COVER_GRADIENTS.dusk!;
}

export function coverPhotoId(cover: string | null | undefined) {
  return cover?.startsWith("photo:") ? cover.slice(6) : null;
}

/** The glow colour of the timeline: the middle colour of the cover gradient. */
export function glowColor(cover: string | null | undefined) {
  return coverGradient(cover)[1];
}

export const LIVE_DURATIONS = [15, 60, 180, 480, 720] as const;
export const KEEP_DAYS = [1, 7, 30] as const;

export function durationParts(minutes: number) {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/** Minutes until an ISO time, never negative. */
export function minutesLeft(iso: string, now: Date) {
  return Math.max(0, Math.ceil((Date.parse(iso) - now.getTime()) / 60_000));
}

export type DaySection<T> = { key: string; date: Date; items: { stop: T; index: number }[] };

/** Groups (already sorted) stops into calendar days in the device's time zone. */
export function groupByDay<T extends { at: string }>(stops: T[]): DaySection<T>[] {
  const sections: DaySection<T>[] = [];
  stops.forEach((stop, index) => {
    const date = new Date(stop.at);
    const key = date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
    let section = sections[sections.length - 1];
    if (!section || section.key !== key) {
      section = { key, date, items: [] };
      sections.push(section);
    }
    section.items.push({ stop, index });
  });
  return sections;
}

export function formatClock(iso: string, locale: "en" | "ar") {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return new Date(iso).toTimeString().slice(0, 5);
  }
}

export function formatDay(date: Date, locale: "en" | "ar") {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { weekday: "long", day: "numeric", month: "long" }).format(date);
  } catch {
    return date.toDateString();
  }
}

export function formatRange(startsAt: string, endsAt: string | null, locale: "en" | "ar") {
  try {
    const format = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { day: "numeric", month: "short" });
    const start = format.format(new Date(startsAt));
    return endsAt ? start + " – " + format.format(new Date(endsAt)) : start;
  } catch {
    return startsAt.slice(0, 10);
  }
}

export const START_CHOICES = ["now", "tomorrow", "nextWeek"] as const;
export type StartChoice = (typeof START_CHOICES)[number];
export const LENGTH_CHOICES = ["open", "day", "weekend", "week"] as const;
export type LengthChoice = (typeof LENGTH_CHOICES)[number];

/** Start and end times from the composer's simple choices. Tomorrow and next week start at 09:00 local time. */
export function journeyDates(start: StartChoice, length: LengthChoice, now: Date) {
  const startsAt = new Date(now);
  if (start !== "now") {
    startsAt.setDate(startsAt.getDate() + (start === "tomorrow" ? 1 : 7));
    startsAt.setHours(9, 0, 0, 0);
  }
  const days = length === "day" ? 1 : length === "weekend" ? 3 : length === "week" ? 7 : 0;
  const endsAt = days ? new Date(startsAt.getTime() + days * 86_400_000) : null;
  return { startsAt, endsAt };
}

/** Shifts an itinerary (planned from "now") to a chosen start, keeping each stop's day and time. */
export function planFromItinerary(itinerary: Itinerary, startsAt: Date) {
  return itinerary.stops.map((stop) => {
    const at = new Date(startsAt);
    at.setDate(at.getDate() + Math.max(0, stop.day - 1));
    const match = stop.time ? /^(\d{1,2}):(\d{2})$/.exec(stop.time) : null;
    at.setHours(match ? Number(match[1]) : 9 + Math.min(8, itinerary.stops.filter((other) => other.day === stop.day).indexOf(stop) * 2), match ? Number(match[2]) : 0, 0, 0);
    return { place: stop.place, ...(stop.note ? { note: stop.note } : {}), mood: stop.mood, at: at.toISOString() };
  });
}

// ---------- Live location ----------

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Sends a position when it moved enough for the precision, or every 2 minutes as a heartbeat; never faster than 15 s. */
export function shouldSendPosition(last: { lat: number; lng: number; at: number } | null, next: { lat: number; lng: number }, now: number, precision: LocationPrecision) {
  if (!last) return true;
  const elapsed = now - last.at;
  if (elapsed < 15_000) return false;
  if (elapsed >= 120_000) return true;
  return distanceMeters(last, next) >= (precision === "coarse" ? 500 : 40);
}

// ---------- Mini map ----------

/**
 * Projects lat/lng points into a width x height box (equirectangular, aspect kept, padded),
 * for the small route sketch. Mirrored horizontally never: maps keep east on the right in every language.
 */
export function projectPoints(points: { lat: number; lng: number }[], width: number, height: number, pad = 18) {
  if (points.length === 0) return [];
  const lat0 = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
  const k = Math.cos((lat0 * Math.PI) / 180) || 1;
  const xs = points.map((p) => p.lng * k);
  const ys = points.map((p) => -p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = Math.max(maxX - minX, 1e-4);
  const spanY = Math.max(maxY - minY, 1e-4);
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  // Centre on the real extent, so a single point (or a straight line) sits in the middle.
  const offsetX = (width - (maxX - minX) * scale) / 2;
  const offsetY = (height - (maxY - minY) * scale) / 2;
  return xs.map((x, i) => ({ x: offsetX + (x - minX) * scale, y: offsetY + (ys[i]! - minY) * scale }));
}

/** A smooth SVG path through points (Catmull-Rom to cubic Bézier). */
export function smoothPath(points: { x: number; y: number }[]) {
  if (points.length === 0) return "";
  if (points.length === 1) return "M" + points[0]!.x + " " + points[0]!.y;
  let d = "M" + points[0]!.x.toFixed(1) + " " + points[0]!.y.toFixed(1);
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += " C" + [c1.x, c1.y, c2.x, c2.y, p2.x, p2.y].map((v) => v.toFixed(1)).join(" ");
  }
  return d;
}

export type AiErrorKind = "consent" | "limit" | "unavailable" | "other";
export function aiErrorKind(code: string | undefined): AiErrorKind {
  if (code === "cloud_consent_required") return "consent";
  if (code === "journey_ai_daily_limit") return "limit";
  if (code === "ai_unavailable") return "unavailable";
  return "other";
}

export function personName(person: JourneyPerson | undefined | null, fallback: string) {
  return person ? person.displayName || person.username : fallback;
}

// ---------- Past journeys and memories ----------

export type MemoryItem = { journeyId: string; title: string; cover: string | null; yearsAgo: number; date: string; stop: JourneyStop | null };
export type ReelJourney = { id: string; ownerId: string; title: string; cover: string | null; startsAt: string; endsAt: string | null; role: JourneyRole; stopCount: number; photoIds: string[]; places: string[]; recapTitle: string | null };
export type MemoriesReply = { onThisDay: MemoryItem[]; reel: ReelJourney[]; people: Record<string, JourneyPerson> };

/** The device's local date as YYYY-MM-DD and its UTC offset in minutes (east positive). */
export function localToday(now: Date) {
  const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
  return { date: y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"), tz: -now.getTimezoneOffset() };
}

export function startOfDay(date: Date) {
  const out = new Date(date);
  out.setHours(0, 0, 0, 0);
  return out;
}

export function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** A past trip from its first to its last day: 09:00 on the first day to 21:00 on the last (local time). */
export function pastJourneyDates(from: Date, to: Date) {
  const [first, last] = from.getTime() <= to.getTime() ? [from, to] : [to, from];
  const startsAt = startOfDay(first);
  startsAt.setHours(9, 0, 0, 0);
  const endsAt = startOfDay(last);
  endsAt.setHours(21, 0, 0, 0);
  return { startsAt, endsAt };
}

/** Weeks of a month for a calendar: null for the blank cells before the 1st (weeks start on Saturday or Sunday). */
export function monthGrid(year: number, month: number, weekStartsOn: 0 | 6 = 0) {
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const lead = (first.getDay() - weekStartsOn + 7) % 7;
  const cells: (number | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Calendar days of a journey (at most maxDays), for picking when a memory happened. */
export function journeyDays(startsAt: string, endsAt: string | null, now: Date, maxDays = 31) {
  const start = startOfDay(new Date(startsAt));
  const endRaw = endsAt ? new Date(endsAt) : now;
  const end = startOfDay(endRaw.getTime() < start.getTime() ? start : endRaw);
  const days: Date[] = [];
  for (let d = new Date(start); d.getTime() <= end.getTime() && days.length < maxDays; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  return days;
}

/** A moment time on a day at minutes after midnight, clamped to the journey and never in the future. */
export function momentTime(day: Date, minutes: number, journey: { startsAt: string; endsAt: string | null }, now: Date) {
  const at = startOfDay(day);
  at.setMinutes(Math.max(0, Math.min(24 * 60 - 1, minutes)));
  const min = Date.parse(journey.startsAt);
  const max = Math.min(journey.endsAt ? Date.parse(journey.endsAt) : now.getTime(), now.getTime());
  return new Date(Math.min(Math.max(at.getTime(), min), Math.max(min, max)));
}

export function yearsAgoLabelKey(years: number) {
  return years === 1 ? "mem.oneYearAgo" as const : "mem.yearsAgo" as const;
}
