/** Pure date/time helpers behind the in-app picker (local time, no timezone maths beyond the device's). */

const pad = (n: number) => String(n).padStart(2, "0");

export type Ymd = { year: number; month: number; day: number }; // month: 1-12
export type Hm = { hour: number; minute: number };

export function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

export function parseYmd(value: string): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function formatYmd(d: Ymd) {
  return d.year + "-" + pad(d.month) + "-" + pad(d.day);
}

export function ymdOf(date: Date): Ymd {
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

export function compareYmd(a: Ymd, b: Ymd) {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

export function parseHm(value: string): Hm | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const hour = Number(m[1]), minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function formatHm(t: Hm) {
  return pad(t.hour) + ":" + pad(t.minute);
}

/** Moves a time by whole hours or by minutes, wrapping around the day. */
export function stepTime(t: Hm, unit: "hour" | "minute", delta: number, minuteStep = 5): Hm {
  if (unit === "hour") return { hour: (((t.hour + delta) % 24) + 24) % 24, minute: t.minute };
  const total = t.hour * 60 + t.minute;
  // Snap to the step grid first so 19:32 + 5 → 19:35, not 19:37.
  const snapped = delta > 0 ? Math.floor(total / minuteStep) * minuteStep + minuteStep * delta : Math.ceil(total / minuteStep) * minuteStep + minuteStep * delta;
  const wrapped = ((snapped % 1440) + 1440) % 1440;
  return { hour: Math.floor(wrapped / 60), minute: wrapped % 60 };
}

export function addMonths(year: number, month: number, delta: number) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * The month as 6 rows of 7 cells (null = padding), starting on weekStart (0 = Sunday, 1 = Monday, 6 = Saturday).
 * Always 42 cells so the sheet never changes height between months.
 */
export function monthGrid(year: number, month: number, weekStart = 0): (number | null)[] {
  const first = new Date(year, month - 1, 1).getDay();
  const lead = (first - weekStart + 7) % 7;
  const cells: (number | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysInMonth(year, month); day += 1) cells.push(day);
  while (cells.length < 42) cells.push(null);
  return cells;
}

export function weekdayLabels(weekStart = 0) {
  const names = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  return names.map((_, i) => names[(i + weekStart) % 7]);
}

/** Friendly text for a field: "Thu 24 Dec 2026". */
export function describeYmd(d: Ymd) {
  const date = new Date(d.year, d.month - 1, d.day);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getDay()];
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.month - 1];
  return weekday + " " + d.day + " " + month + " " + d.year;
}
