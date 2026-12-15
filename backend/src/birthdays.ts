/**
 * Birthdays: people may add their birthday and choose who sees it. Friends see upcoming birthdays in
 * Moments and can send wishes from there.
 *
 * Privacy model
 * - Never public. "contacts" = people who share a direct (one-to-one) chat with you; "chosen" = only
 *   the people you picked (who must also be direct contacts); "nobody" = hidden from everyone.
 * - The birth year is optional; an age is shown only when the owner turns on showYear.
 * - The "whereabouts" tie-in only reuses journeys the viewer can already see (and live shares the
 *   viewer is already allowed to see). It never adds location access and never returns coordinates.
 */
import { z } from "zod";

export const BIRTHDAY_VISIBILITIES = ["contacts", "chosen", "nobody"] as const;
export type BirthdayVisibility = (typeof BIRTHDAY_VISIBILITIES)[number];
export const BIRTHDAY_VIEWERS_MAX = 200;
export const UPCOMING_DAYS_DEFAULT = 30;
export const UPCOMING_DAYS_MAX = 60;

export type BirthdayRecord = {
  userId: string;
  month: number;
  day: number;
  year: number | null;
  showYear: boolean;
  visibility: BirthdayVisibility;
  viewerIds: string[];
  updatedAt: Date;
};

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const uuid = z.string().regex(/^[0-9a-f-]{36}$/i, "Invalid id");

export function isValidMonthDay(month: number, day: number) {
  return Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1]!;
}

export function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export const putBirthdaySchema = (now: Date) => z.object({
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
  year: z.number().int().min(1900).max(now.getUTCFullYear()).nullable().optional(),
  showYear: z.boolean().optional(),
  visibility: z.enum(BIRTHDAY_VISIBILITIES),
  viewerIds: z.array(uuid).max(BIRTHDAY_VIEWERS_MAX).optional(),
}).strict()
  .refine((value) => isValidMonthDay(value.month, value.day), "That date doesn't exist")
  .refine((value) => !(value.year && value.month === 2 && value.day === 29 && !isLeapYear(value.year)), "That year has no 29 February")
  .refine((value) => {
    if (!value.year) return true;
    const birth = Date.UTC(value.year, value.month - 1, value.day);
    return birth <= now.getTime();
  }, "That date is in the future");

export const upcomingQuerySchema = z.object({
  /** The viewer's local calendar date. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days: z.coerce.number().int().min(1).max(UPCOMING_DAYS_MAX).optional(),
}).strict();

/** Whether the viewer may see the person's birthday. directContact = they share a one-to-one chat. */
export function canSeeBirthday(birthday: Pick<BirthdayRecord, "userId" | "visibility" | "viewerIds">, viewerId: string, directContact: boolean) {
  if (birthday.userId === viewerId) return true;
  if (!directContact) return false;
  if (birthday.visibility === "contacts") return true;
  if (birthday.visibility === "chosen") return birthday.viewerIds.includes(viewerId);
  return false;
}

function parseDay(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
}

/** The next date (YYYY-MM-DD, today included) the birthday falls on. 29 Feb is celebrated on 28 Feb in other years. */
export function nextBirthday(month: number, day: number, today: string) {
  const { y, m, d } = parseDay(today);
  const on = (year: number) => {
    const dd = month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
    return { year, month, day: dd };
  };
  let next = on(y);
  if (next.month < m || (next.month === m && next.day < d)) next = on(y + 1);
  return next.year + "-" + String(next.month).padStart(2, "0") + "-" + String(next.day).padStart(2, "0");
}

/** Whole days from today to a later date (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string) {
  const a = parseDay(from);
  const b = parseDay(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/** The age the person turns on their next birthday, only when they chose to show the year. */
export function turningAge(birthday: Pick<BirthdayRecord, "year" | "showYear">, nextDate: string) {
  if (!birthday.year || !birthday.showYear) return null;
  return Number(nextDate.slice(0, 4)) - birthday.year;
}

export function ownBirthdayView(birthday: BirthdayRecord | null) {
  if (!birthday) return null;
  return { month: birthday.month, day: birthday.day, year: birthday.year, showYear: birthday.showYear, visibility: birthday.visibility, viewerIds: birthday.viewerIds };
}

/** Friends' birthdays within the window, soonest first. The year is never returned to others. */
export function upcomingBirthdays(input: { birthdays: BirthdayRecord[]; viewerId: string; contactIds: Set<string>; today: string; days: number }) {
  const rows: { userId: string; month: number; day: number; date: string; inDays: number; turning: number | null }[] = [];
  for (const birthday of input.birthdays) {
    if (birthday.userId === input.viewerId) continue;
    if (!canSeeBirthday(birthday, input.viewerId, input.contactIds.has(birthday.userId))) continue;
    const date = nextBirthday(birthday.month, birthday.day, input.today);
    const inDays = daysBetween(input.today, date);
    if (inDays < 0 || inDays > input.days) continue;
    rows.push({ userId: birthday.userId, month: birthday.month, day: birthday.day, date, inDays, turning: turningAge(birthday, date) });
  }
  return rows.sort((a, b) => a.inDays - b.inDays || a.userId.localeCompare(b.userId));
}
