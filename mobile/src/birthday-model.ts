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

export function monthName(month: number, locale: "en" | "ar") {
  try { return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { month: "long" }).format(new Date(2000, month - 1, 1)); } catch { return String(month); }
}

export function formatBirthday(month: number, day: number, locale: "en" | "ar") {
  try { return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { month: "long", day: "numeric" }).format(new Date(2000, month - 1, day)); } catch { return day + "/" + month; }
}
