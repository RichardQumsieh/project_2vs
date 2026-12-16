/**
 * Scheduled messages: pure time helpers for the picker (local time on this phone), unit tested.
 */
import { addMonths, daysInMonth, formatHm, stepTime, type Hm, type Ymd } from "./date-time-model";

export const MIN_LEAD_MS = 60_000;
export const MAX_LEAD_MS = 365 * 24 * 60 * 60 * 1000;

export function atLocal(day: Ymd, time: Hm): Date {
  return new Date(day.year, day.month - 1, day.day, time.hour, time.minute, 0, 0);
}

export function ymdOfDate(date: Date): Ymd {
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

export function addDays(day: Ymd, delta: number): Ymd {
  const date = new Date(day.year, day.month - 1, day.day + delta);
  return ymdOfDate(date);
}

export type QuickPick = { key: "sched.in1h" | "sched.tonight" | "sched.tomorrow"; at: Date };

/** One tap choices: in an hour (rounded up to 5 minutes), tonight 20:00 (if still ahead), tomorrow 09:00. */
export function quickPicks(now: Date): QuickPick[] {
  const inHour = new Date(now.getTime() + 60 * 60_000);
  inHour.setSeconds(0, 0);
  inHour.setMinutes(Math.ceil(inHour.getMinutes() / 5) * 5);
  const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0, 0, 0);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  const picks: QuickPick[] = [{ key: "sched.in1h", at: inHour }];
  if (tonight.getTime() - now.getTime() > 30 * 60_000) picks.push({ key: "sched.tonight", at: tonight });
  picks.push({ key: "sched.tomorrow", at: tomorrow });
  return picks;
}

export function scheduleProblem(at: Date, now: Date): "sched.tooSoon" | "sched.tooFar" | null {
  const lead = at.getTime() - now.getTime();
  if (!Number.isFinite(lead) || lead < MIN_LEAD_MS) return "sched.tooSoon";
  if (lead > MAX_LEAD_MS) return "sched.tooFar";
  return null;
}

/** Starting value for the picker: an hour from now, on a 5 minute step. */
export function defaultSchedule(now: Date): Date {
  return quickPicks(now)[0]!.at;
}

export function stepDay(at: Date, delta: number): Date {
  const day = addDays(ymdOfDate(at), delta);
  return atLocal(day, { hour: at.getHours(), minute: at.getMinutes() });
}

export function stepClock(at: Date, unit: "hour" | "minute", delta: number): Date {
  const next = stepTime({ hour: at.getHours(), minute: at.getMinutes() }, unit, delta, 5);
  return atLocal(ymdOfDate(at), next);
}

/** "Today, 18:30" / "Tomorrow, 09:00" / "Thu 24 Dec, 09:00" (or with the year when not this year). */
export function describeWhen(at: Date, now: Date, locale: "en" | "ar" = "en"): string {
  const time = formatHm({ hour: at.getHours(), minute: at.getMinutes() });
  const day = ymdOfDate(at);
  const today = ymdOfDate(now);
  const tomorrow = addDays(today, 1);
  const same = (a: Ymd, b: Ymd) => a.year === b.year && a.month === b.month && a.day === b.day;
  if (same(day, today)) return (locale === "ar" ? "اليوم، " : "Today, ") + time;
  if (same(day, tomorrow)) return (locale === "ar" ? "غداً، " : "Tomorrow, ") + time;
  try {
    const label = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { weekday: "short", day: "numeric", month: "short", ...(day.year !== today.year ? { year: "numeric" } : {}) }).format(at);
    return label + ", " + time;
  } catch {
    return day.year + "-" + day.month + "-" + day.day + " " + time;
  }
}

// Re-exported for the sheet's month maths.
export { addMonths, daysInMonth };
