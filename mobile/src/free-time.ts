/** Free-slot finding across calendars. Pure, unit-tested. */

export type BusyEvent = { start: string; end: string; allDay?: boolean; title?: string };
export type FreeSlot = { start: string; end: string; minutes: number };

function minutesOf(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Offset in minutes of a time zone at an instant (e.g. Asia/Amman → 180). */
export function zoneOffsetMinutes(timeZone: string, at: Date) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
    return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
  } catch {
    return 0;
  }
}

/**
 * Free windows between from and to, inside working hours (local to timeZone),
 * at least `duration` minutes, merging overlapping busy events.
 */
export function findFreeSlots(input: { from: string; to: string; events: BusyEvent[]; durationMinutes?: number; dayStart?: string; dayEnd?: string; timeZone?: string }): FreeSlot[] {
  const from = Date.parse(input.from);
  const to = Date.parse(input.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  const duration = Math.max(5, input.durationMinutes ?? 30) * 60_000;
  const dayStart = minutesOf(input.dayStart ?? "09:00");
  const dayEnd = minutesOf(input.dayEnd ?? "18:00");
  const zone = input.timeZone ?? "UTC";
  const busy = input.events
    .map((event) => ({ start: Date.parse(event.start), end: Date.parse(event.end) }))
    .filter((event) => Number.isFinite(event.start) && Number.isFinite(event.end) && event.end > event.start)
    .sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const event of busy) {
    const last = merged[merged.length - 1];
    if (last && event.start <= last.end) last.end = Math.max(last.end, event.end);
    else merged.push({ ...event });
  }
  const slots: FreeSlot[] = [];
  // Walk local days.
  const offset0 = zoneOffsetMinutes(zone, new Date(from));
  const localMidnight = (instant: number) => {
    const offset = zoneOffsetMinutes(zone, new Date(instant));
    const local = instant + offset * 60_000;
    return local - (local % 86_400_000) - offset * 60_000;
  };
  void offset0;
  for (let day = localMidnight(from); day < to && slots.length < 50; day += 86_400_000) {
    const windowStart = Math.max(from, day + dayStart * 60_000);
    const windowEnd = Math.min(to, day + dayEnd * 60_000);
    if (windowEnd - windowStart < duration) continue;
    let cursor = windowStart;
    for (const event of merged) {
      if (event.end <= cursor || event.start >= windowEnd) continue;
      if (event.start - cursor >= duration) slots.push({ start: new Date(cursor).toISOString(), end: new Date(event.start).toISOString(), minutes: Math.round((event.start - cursor) / 60_000) });
      cursor = Math.max(cursor, event.end);
    }
    if (windowEnd - cursor >= duration) slots.push({ start: new Date(cursor).toISOString(), end: new Date(windowEnd).toISOString(), minutes: Math.round((windowEnd - cursor) / 60_000) });
  }
  return slots;
}
