/**
 * Birthdays: pure helpers for the screens (unit tested).
 */
export const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function daysInMonth(month: number, year?: number | null) {
  if (month === 2 && year) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return DAYS_IN_MONTH[month - 1] ?? 31;
}

/** Clamps the day when the month (or year) changes, e.g. 31 → 30 in April. */
export function clampDay(day: number, month: number, year?: number | null) {
  return Math.min(day, daysInMonth(month, year));
}

/** Parses an optional birth year typed by the person. */
export function parseYear(text: string, now: Date): number | null | "invalid" {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const western = trimmed.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  if (!/^\d{4}$/.test(western)) return "invalid";
  const year = Number(western);
  return year >= 1900 && year <= now.getFullYear() ? year : "invalid";
}

export type WhenKey = { key: "bday.today" | "bday.tomorrow" | "bday.inDays"; count?: number };
export function whenLabel(inDays: number): WhenKey {
  if (inDays <= 0) return { key: "bday.today" };
  if (inDays === 1) return { key: "bday.tomorrow" };
  return { key: "bday.inDays", count: inDays };
}

/**
 * A calendar day as a Date that names the same day in every time zone reading: noon UTC, always
 * formatted with timeZone "UTC". Building it at local midnight (new Date(2000, 1, 1)) and letting
 * the formatter pick a zone shifted it a day: Hermes on Android formats in UTC, so local midnight
 * on 1 February in Amman (UTC+3) is 21:00 on 31 January UTC and showed as "January 31".
 */
export function calendarDate(month: number, day: number, year = 2000) {
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function formatDay(locale: "en" | "ar", options: Intl.DateTimeFormatOptions, date: Date) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { ...options, timeZone: "UTC" }).format(date);
}

export function monthName(month: number, locale: "en" | "ar") {
  try { return formatDay(locale, { month: "long" }, calendarDate(month, 1)); } catch { return String(month); }
}

export function formatBirthday(month: number, day: number, locale: "en" | "ar") {
  try { return formatDay(locale, { month: "long", day: "numeric" }, calendarDate(month, day)); } catch { return day + "/" + month; }
}

/**
 * The birthday calendar: a weekday-aligned month (6 rows of 7, null = padding) from whole-number
 * date maths (no Date parsing, no UTC), so the cell you tap is exactly the month and day saved.
 * Without a year the layout uses 2000 (a leap year, so 29 February is offered).
 */
export function weekdayOf(year: number, month: number, day: number) {
  // Sakamoto's method: 0 = Sunday … 6 = Saturday.
  const offsets = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const y = month < 3 ? year - 1 : year;
  return (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + offsets[month - 1]! + day) % 7;
}

export function birthdayCells(month: number, year?: number | null, weekStart = 0): (number | null)[] {
  const layoutYear = year ?? 2000;
  const lead = (weekdayOf(layoutYear, month, 1) - weekStart + 7) % 7;
  const cells: (number | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysInMonth(month, layoutYear); day += 1) cells.push(day);
  while (cells.length < 42) cells.push(null);
  return cells;
}

/** Month arrows wrap around the year. */
export function stepMonth(month: number, delta: number) {
  return ((((month - 1 + delta) % 12) + 12) % 12) + 1;
}

export function weekdayInitials(locale: "en" | "ar", weekStart = 0) {
  return Array.from({ length: 7 }, (_, i) => {
    const weekday = (i + weekStart) % 7;
    // 2 January 2000 was a Sunday.
    try { return formatDay(locale, { weekday: "narrow" }, calendarDate(1, 2 + weekday)); } catch { return "SMTWTFS"[weekday]!; }
  });
}
