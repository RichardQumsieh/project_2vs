/**
 * Natural-language routines, timezone-aware cron evaluation, watch-style polling
 * (e.g. price drops), usage caps, and persistent scheduler for Sophia & Oscar.
 *
 * Routines are stored in Prisma with `nextRunAt`, so they survive server restarts.
 * When a routine fires, its result is delivered BOTH as a message in the person's
 * Sophia chat conversation AND as a push notification.
 */

import { prisma } from "./db.js";
import { routineBlockMessage, isArabicText, routineSources } from "./sophia-routine-sources.js";
import { liveConnectorConfig } from "./routes/sophia-connections.js";
import type { PhoneCalendarStep } from "./sophia-routine-runner.js";
import { env } from "./env.js";
import { decryptMemoryText, encryptMemoryText } from "./sophia-memory.js";
import { callSophiaModel, consoleLogger, type ChatMessage, type SophiaLogger } from "./sophia-model.js";
import { isSophiaModelConfigured, type ModelClientConfig } from "./model-provider.js";
import { searchWeb, type SearchConfig } from "./sophia-search.js";
import type { PlannedDelivery } from "./notifications-policy.js";
import { defaultWebPushSender, sendExpoPush, sendWebPush } from "./push-delivery.js";
import type { StoredBody } from "./sophia-history.js";
import {
  parkPhoneCalendarStep,
  RoutineSourceMissingError,
  evaluateEventTrigger,
  parseEventTrigger,
  runRoutineWithTools,
  type EventConfig,
  type EventPollDeps,
} from "./sophia-routine-runner.js";
export type { EventConfig } from "./sophia-routine-runner.js";

export function liveRoutineSearchConfig(): SearchConfig {
  return {
    provider: env.SOPHIA_SEARCH_PROVIDER,
    xai: {
      apiKey: env.SOPHIA_MODEL_API_KEY,
      baseUrl: env.SOPHIA_MODEL_BASE_URL,
      model: env.SOPHIA_SEARCH_MODEL || env.SOPHIA_MODEL_NAME,
    },
    braveKey: env.BRAVE_SEARCH_API_KEY ?? null,
  };
}

const MAX_STORED_RUN_RESULT_CHARS = 16_000;

export const ROUTINE_LIMITS = {
  maxRoutinesPerUser: 10,
  maxWatchRoutinesPerUser: 4,
  maxEventRoutinesPerUser: 5,
  maxRunsPerDaySchedule: 4,
  maxRunsPerDayWatch: 6,
  maxRunsPerDayEvent: 10,
  /** Prevent per-minute spam: schedules cannot run more than once per hour. */
  minScheduleIntervalMinutes: 60,
  /** Watch routines poll at most every 2 hours (default every 6 hours). */
  minWatchIntervalMinutes: 120,
  /** Event routines poll at a modest interval (minimum every 10 minutes). */
  minEventIntervalMinutes: 10,
} as const;

export type RoutineKind = "schedule" | "watch" | "event";
export type RoutineStatus = "active" | "paused";

export type WatchConfig = {
  query: string;
  targetPrice?: number | null;
  currency?: string | null;
  lastValue?: string | null;
  lastPrice?: number | null;
  minIntervalMinutes: number;
};

export type ParsedSchedule = {
  kind: RoutineKind;
  cronExpr: string;
  scheduleText: string;
  timeZone: string;
  title: string;
  prompt: string;
  watchConfig: WatchConfig | null;
  eventConfig: EventConfig | null;
  maxRunsPerDay: number;
};

export class RoutineError extends Error {
  constructor(
    public readonly code: "invalid_schedule" | "invalid_cron" | "invalid_timezone" | "cap_reached" | "too_frequent" | "not_found",
    message: string,
  ) {
    super(message);
    this.name = "RoutineError";
  }
}

/** Validate an IANA timezone string using Intl.DateTimeFormat. */
export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(tz?: string | null): string {
  const candidate = (tz ?? "").trim();
  if (candidate && isValidTimeZone(candidate)) return candidate;
  return "UTC";
}

type CronField = Set<number>;
type ParsedCron = {
  minute: CronField;
  hour: CronField;
  dayOfMonth: CronField;
  month: CronField;
  dayOfWeek: CronField;
  domWildcard: boolean;
  dowWildcard: boolean;
};

function parseCronField(raw: string, min: number, max: number, normalizeSevenToZero = false): CronField {
  const result = new Set<number>();
  const parts = raw.split(",");
  if (parts.length === 0) throw new RoutineError("invalid_cron", `Empty cron field: ${raw}`);

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) throw new RoutineError("invalid_cron", `Invalid cron part in "${raw}"`);
    const [rangePart, stepPart] = trimmed.split("/");
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0 || step > max - min + 1) {
      throw new RoutineError("invalid_cron", `Invalid cron step "${stepPart}" in "${raw}"`);
    }

    let start = min;
    let end = max;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart!.includes("-")) {
      const [aStr, bStr] = rangePart!.split("-");
      start = Number(aStr);
      end = Number(bStr);
      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        throw new RoutineError("invalid_cron", `Invalid cron range "${rangePart}"`);
      }
    } else {
      const num = Number(rangePart);
      if (!Number.isInteger(num)) {
        throw new RoutineError("invalid_cron", `Invalid cron value "${rangePart}"`);
      }
      start = num;
      end = stepPart !== undefined ? max : num;
    }

    const maxAllowed = normalizeSevenToZero ? 7 : max;
    if (start < min || end > maxAllowed || start > end) {
      throw new RoutineError("invalid_cron", `Cron value out of range [${min}..${maxAllowed}] in "${raw}"`);
    }
    for (let v = start; v <= end; v += step) {
      result.add(normalizeSevenToZero && v === 7 ? 0 : v);
    }
  }
  if (result.size === 0) throw new RoutineError("invalid_cron", `Cron field "${raw}" matched nothing`);
  return result;
}

/** Parse and validate a standard 5-field cron expression: minute hour dayOfMonth month dayOfWeek. */
export function parseCronExpr(expr: string): ParsedCron {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new RoutineError("invalid_cron", "Cron expression must have 5 fields (minute hour day-of-month month day-of-week).");
  }
  const [minF, hourF, domF, monF, dowF] = fields as [string, string, string, string, string];
  return {
    minute: parseCronField(minF, 0, 59),
    hour: parseCronField(hourF, 0, 23),
    dayOfMonth: parseCronField(domF, 1, 31),
    month: parseCronField(monF, 1, 12),
    dayOfWeek: parseCronField(dowF, 0, 6, true),
    domWildcard: domF === "*",
    dowWildcard: dowF === "*",
  };
}

/** Ensure a cron expression does not exceed frequency limits (no per-minute spam). */
export function assertModestFrequency(expr: string, kind: RoutineKind): void {
  const parsed = parseCronExpr(expr);
  if (kind === "event") {
    const sorted = [...parsed.minute].sort((a, b) => a - b);
    let minGap = 60;
    for (let i = 1; i < sorted.length; i++) {
      minGap = Math.min(minGap, sorted[i]! - sorted[i - 1]!);
    }
    if (sorted.length > 1) {
      minGap = Math.min(minGap, 60 - sorted[sorted.length - 1]! + sorted[0]!);
    }
    if (minGap < ROUTINE_LIMITS.minEventIntervalMinutes) {
      throw new RoutineError("too_frequent", `Event routines can poll at most every ${ROUTINE_LIMITS.minEventIntervalMinutes} minutes.`);
    }
  } else if (parsed.minute.size > 1) {
    throw new RoutineError("too_frequent", "Routines can run at most once per hour to keep usage modest.");
  }
  if (kind === "watch" && parsed.hour.size > 12) {
    throw new RoutineError("too_frequent", "Watch routines poll at most every 2 hours.");
  }
}

type ZonedParts = {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  weekday: number; // 0=Sun..6=Sat
};

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = fmt.formatToParts(date);
  let year = 0, month = 1, day = 1, hour = 0, minute = 0, weekday = 0;
  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value) % 24;
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "weekday") weekday = WEEKDAY_MAP[p.value] ?? 0;
  }
  return { year, month, day, hour, minute, weekday };
}

export function localDateKey(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/**
 * Compute the next UTC Date strictly after `fromDate` that matches `cronExpr`
 * in the given IANA `timeZone`. Handles DST transitions cleanly.
 */
export function computeNextCronRun(cronExpr: string, timeZone: string, fromDate = new Date()): Date {
  const tz = normalizeTimeZone(timeZone);
  const cron = parseCronExpr(cronExpr);

  // Start at the next whole minute strictly after fromDate
  let cursor = new Date(Math.floor(fromDate.getTime() / 60_000) * 60_000 + 60_000);
  const maxCursor = fromDate.getTime() + 366 * 24 * 60 * 60 * 1000 * 2; // 2-year safety bound

  let iterations = 0;
  while (cursor.getTime() <= maxCursor && iterations < 50_000) {
    iterations += 1;
    const p = getZonedParts(cursor, tz);

    if (!cron.month.has(p.month)) {
      // Jump to start of next local day so day 1's early hours in the target month are never skipped.
      const skipMinutes = Math.max(60, (23 - p.hour) * 60 + (60 - p.minute));
      cursor = new Date(cursor.getTime() + skipMinutes * 60_000);
      continue;
    }

    const domMatch = cron.dayOfMonth.has(p.day);
    const dowMatch = cron.dayOfWeek.has(p.weekday);
    const dayOk =
      cron.domWildcard && cron.dowWildcard
        ? true
        : cron.domWildcard
          ? dowMatch
          : cron.dowWildcard
            ? domMatch
            : domMatch || dowMatch;

    if (!dayOk) {
      // Jump to near next day (subtract current hour/min, add 24h, minus 1h buffer for DST)
      const skipMinutes = Math.max(60, (23 - p.hour) * 60 + (60 - p.minute));
      cursor = new Date(cursor.getTime() + skipMinutes * 60_000);
      continue;
    }

    if (!cron.hour.has(p.hour)) {
      const skipMinutes = Math.max(1, 60 - p.minute);
      cursor = new Date(cursor.getTime() + skipMinutes * 60_000);
      continue;
    }

    if (!cron.minute.has(p.minute)) {
      cursor = new Date(cursor.getTime() + 60_000);
      continue;
    }

    return cursor;
  }

  throw new RoutineError("invalid_cron", `Could not find a next run time for cron "${cronExpr}"`);
}

// ---------------------------------------------------------------------------
// Natural-language schedule parser (English & Arabic)
// ---------------------------------------------------------------------------

const DAY_NAMES: Array<{ rx: RegExp; num: number; label: string }> = [
  { rx: /\b(?:sundays?|sun)\b|الأحد|الاحد/i, num: 0, label: "Sunday" },
  { rx: /\b(?:mondays?|mon)\b|الإثنين|الاثنين/i, num: 1, label: "Monday" },
  { rx: /\b(?:tuesdays?|tue|tues)\b|الثلاثاء/i, num: 2, label: "Tuesday" },
  { rx: /\b(?:wednesdays?|wed)\b|الأربعاء|الاربعاء/i, num: 3, label: "Wednesday" },
  { rx: /\b(?:thursdays?|thu|thur|thurs)\b|الخميس/i, num: 4, label: "Thursday" },
  { rx: /\b(?:fridays?|fri)\b|الجمعة/i, num: 5, label: "Friday" },
  { rx: /\b(?:saturdays?|sat)\b|السبت/i, num: 6, label: "Saturday" },
];

function extractTime(input: string): { hour: number; minute: number; explicit: boolean } {
  // Match "8:30 am", "9pm", "18:00", "at 7", "الساعة 8:30 مساء"
  const m12 = input.match(/(?:\bat\s+|الساعة\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|صباح[ااً]?|مساء[ااً]?)/i);
  if (m12) {
    let h = Number(m12[1]);
    const min = m12[2] ? Number(m12[2]) : 0;
    const meridiem = m12[3]!.toLowerCase();
    const isPm = meridiem.startsWith("p") || meridiem.includes("مساء");
    const isAm = meridiem.startsWith("a") || meridiem.includes("صباح");
    if (h >= 1 && h <= 12 && min >= 0 && min <= 59) {
      if (isPm && h !== 12) h += 12;
      if (isAm && h === 12) h = 0;
      return { hour: h, minute: min, explicit: true };
    }
  }
  const m24 = input.match(/(?:\bat\s+|الساعة\s+)(\d{1,2}):(\d{2})\b/);
  if (m24) {
    const h = Number(m24[1]);
    const min = Number(m24[2]);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      return { hour: h, minute: min, explicit: true };
    }
  }
  if (/\b(?:morning|breakfast)\b|صباح/i.test(input)) return { hour: 8, minute: 0, explicit: false };
  if (/\b(?:noon|midday|lunch)\b|ظهر/i.test(input)) return { hour: 12, minute: 0, explicit: false };
  if (/\b(?:afternoon)\b|عصر/i.test(input)) return { hour: 15, minute: 0, explicit: false };
  if (/\b(?:evening|dinner)\b|مساء/i.test(input)) return { hour: 19, minute: 0, explicit: false };
  if (/\b(?:night|bedtime)\b|ليل/i.test(input)) return { hour: 21, minute: 0, explicit: false };
  return { hour: 9, minute: 0, explicit: false };
}

function formatClock(hour: number, minute: number): string {
  const period = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${period}`;
}

function extractTargetPrice(input: string): { targetPrice: number | null; currency: string | null } {
  const m1 = input.match(/(?:under|below|less than|drops? to|<=?|أقل من|تحت)\s*(?:(USD|EUR|GBP|JOD|SAR|AED|\$|€|£)\s*)?([\d,]+(?:\.\d{1,2})?)\s*(USD|EUR|GBP|JOD|SAR|AED|دولار|دينار)?/i);
  if (!m1) return { targetPrice: null, currency: null };
  const num = Number(m1[2]!.replace(/,/g, ""));
  if (!Number.isFinite(num) || num <= 0) return { targetPrice: null, currency: null };
  const rawCur = (m1[1] || m1[3] || "").toUpperCase();
  const currency = rawCur === "$" ? "USD" : rawCur === "€" ? "EUR" : rawCur === "£" ? "GBP" : rawCur === "دولار" ? "USD" : rawCur === "دينار" ? "JOD" : rawCur || null;
  return { targetPrice: num, currency };
}

function buildTitle(input: string, fallback: string): string {
  const cleaned = input.replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.length <= 64 ? cleaned : cleaned.slice(0, 61).trimEnd() + "…";
}

/**
 * Parse a natural-language routine request (English or Arabic) into a timezone-aware cron schedule.
 * Examples:
 *  - "Every Sunday, plan my week" -> cron "0 9 * * 0"
 *  - "Every weekday at 7:30 AM, summarize my day" -> cron "30 7 * * 1-5"
 *  - "Remind me when that flight drops in price under $450" -> watch, cron "0 * / 6 * * *"
 *  - "كل أحد الساعة 9 صباحاً خطّط لأسبوعي" -> cron "0 9 * * 0"
 */
export function parseNaturalSchedule(input: {
  text: string;
  timeZone?: string | null;
  title?: string | null;
  cronExpr?: string | null;
  kind?: RoutineKind | null;
}): ParsedSchedule {
  const raw = input.text.trim();
  if (raw.length < 3) {
    throw new RoutineError("invalid_schedule", "Describe what you want the routine to do and when.");
  }
  const timeZone = normalizeTimeZone(input.timeZone);

  // Explicit cron override (validated for modest frequency)
  if (input.cronExpr?.trim()) {
    const kind: RoutineKind = input.kind ?? "schedule";
    const cronExpr = input.cronExpr.trim();
    assertModestFrequency(cronExpr, kind);
    return {
      kind,
      cronExpr,
      scheduleText: `Cron ${cronExpr} (${timeZone})`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Routine"),
      prompt: raw,
      watchConfig: kind === "watch" ? { query: raw, ...extractTargetPrice(raw), minIntervalMinutes: 360 } : null,
      eventConfig: kind === "event" ? (parseEventTrigger(raw)?.eventConfig ?? { eventType: "email", keywords: [raw] }) : null,
      maxRunsPerDay: kind === "watch" ? ROUTINE_LIMITS.maxRunsPerDayWatch : kind === "event" ? ROUTINE_LIMITS.maxRunsPerDayEvent : ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Detect event-triggered routines (new email, upcoming calendar event, bank transaction alert)
  const detectedEvent = input.kind === "event" || !input.kind ? parseEventTrigger(raw) : null;
  if (input.kind === "event" || detectedEvent) {
    const ev = detectedEvent ?? {
      eventConfig: { eventType: "email" as const, keywords: [raw] },
      scheduleText: "When a matching event occurs",
      cronExpr: "*/15 * * * *",
    };
    return {
      kind: "event",
      cronExpr: ev.cronExpr,
      scheduleText: ev.scheduleText,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Event routine"),
      prompt: raw,
      watchConfig: null,
      eventConfig: ev.eventConfig,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDayEvent,
    };
  }

  // Detect watch-style routines (price drops, availability alerts, monitoring)
  const isWatch =
    input.kind === "watch" ||
    /\b(drops? in price|price drops?|when .* (?:drops?|falls?|goes down|is available|comes back in stock|reaches|below|under)|watch (?:the )?price|track (?:the )?price|monitor)\b|ينخفض سعر|تتبع سعر|راقب سعر/i.test(raw);

  if (isWatch) {
    const hourIntervalMatch = raw.match(/every\s+(\d{1,2})\s*h(?:ours?|rs?)/i);
    const intervalHours = hourIntervalMatch ? Math.max(2, Math.min(24, Number(hourIntervalMatch[1]))) : 6;
    const cronExpr = intervalHours >= 24 ? "0 9 * * *" : `0 */${intervalHours} * * *`;
    const price = extractTargetPrice(raw);
    return {
      kind: "watch",
      cronExpr,
      scheduleText: intervalHours >= 24 ? "Checks once daily" : `Checks every ${intervalHours} hours`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Price watch"),
      prompt: raw,
      watchConfig: {
        query: raw,
        targetPrice: price.targetPrice,
        currency: price.currency,
        lastValue: null,
        lastPrice: null,
        minIntervalMinutes: intervalHours * 60,
      },
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDayWatch,
    };
  }

  const time = extractTime(raw);
  const clockLabel = formatClock(time.hour, time.minute);

  // Specific date reminder (e.g. from a Document Key Date card: "2027-01-15")
  const isoDateMatch = raw.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (isoDateMatch && !/\bevery\b|كل\s/i.test(raw)) {
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    const cronExpr = `${time.minute} ${time.hour} ${day} ${month} *`;
    return {
      kind: "schedule",
      cronExpr,
      scheduleText: `On ${isoDateMatch[0]} at ${clockLabel}`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, `Reminder (${isoDateMatch[0]})`),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Every N hours
  const everyHours = raw.match(/\bevery\s+(\d{1,2})\s*h(?:ours?|rs?)|كل\s+(\d{1,2})\s*ساع/i);
  if (everyHours) {
    const hours = Math.max(1, Math.min(24, Number(everyHours[1] || everyHours[2])));
    const cronExpr = hours >= 24 ? `${time.minute} ${time.hour} * * *` : `0 */${hours} * * *`;
    return {
      kind: "schedule",
      cronExpr,
      scheduleText: hours === 1 ? "Every hour" : `Every ${hours} hours`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Hourly routine"),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Weekdays / Weekends
  if (/\bweekdays?\b|أيام العمل/i.test(raw)) {
    return {
      kind: "schedule",
      cronExpr: `${time.minute} ${time.hour} * * 1-5`,
      scheduleText: `Weekdays at ${clockLabel}`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Weekday routine"),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }
  if (/\bweekends?\b|عطلة نهاية الأسبوع/i.test(raw)) {
    return {
      kind: "schedule",
      cronExpr: `${time.minute} ${time.hour} * * 0,6`,
      scheduleText: `Weekends at ${clockLabel}`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Weekend routine"),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Monthly on day N
  const monthlyMatch = raw.match(/(?:\bmonthly\b|\bevery month\b|كل شهر)[^\d]{0,16}(\d{1,2})(?:st|nd|rd|th)?|\bon the (\d{1,2})(?:st|nd|rd|th)? of (?:every|each) month\b/i);
  if (monthlyMatch) {
    const day = Math.max(1, Math.min(28, Number(monthlyMatch[1] || monthlyMatch[2] || 1)));
    return {
      kind: "schedule",
      cronExpr: `${time.minute} ${time.hour} ${day} * *`,
      scheduleText: `Monthly on day ${day} at ${clockLabel}`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Monthly routine"),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Specific day(s) of week (e.g. "Every Sunday", "Every Monday and Thursday", "كل أحد")
  const matchedDays = DAY_NAMES.filter((d) => d.rx.test(raw));
  if (matchedDays.length > 0) {
    const nums = matchedDays.map((d) => d.num).join(",");
    const labels = matchedDays.map((d) => d.label).join(" & ");
    return {
      kind: "schedule",
      cronExpr: `${time.minute} ${time.hour} * * ${nums}`,
      scheduleText: `Every ${labels} at ${clockLabel}`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, `${labels} routine`),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Weekly
  if (/\bweekly\b|\bevery week\b|كل أسبوع|أسبوعي/i.test(raw)) {
    return {
      kind: "schedule",
      cronExpr: `${time.minute} ${time.hour} * * 0`,
      scheduleText: `Weekly (Sunday) at ${clockLabel}`,
      timeZone,
      title: input.title?.trim() || buildTitle(raw, "Weekly routine"),
      prompt: raw,
      watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
    };
  }

  // Default: daily at extracted time
  return {
    kind: "schedule",
    cronExpr: `${time.minute} ${time.hour} * * *`,
    scheduleText: `Every day at ${clockLabel}`,
    timeZone,
    title: input.title?.trim() || buildTitle(raw, "Daily routine"),
    prompt: raw,
    watchConfig: null,
      eventConfig: null,
      maxRunsPerDay: ROUTINE_LIMITS.maxRunsPerDaySchedule,
  };
}

// ---------------------------------------------------------------------------
// Scheduler execution engine (survives restarts via Prisma nextRunAt)
// ---------------------------------------------------------------------------

export type RoutineExecutionDeps = {
  db?: typeof prisma;
  encryptionKey?: string;
  modelConfig?: () => (ModelClientConfig & { reasoningEffort?: string }) | null;
  searchConfig?: () => SearchConfig;
  sendPush?: (input: { userId: string; title: string; body: string; routineId: string; conversationId?: string | null }) => Promise<number>;
  runPrompt?: (input: { prompt: string; memories: string[]; title: string; kind: RoutineKind; watchConfig: WatchConfig | null }) => Promise<{ text: string; shouldNotify: boolean; nextWatchConfig?: WatchConfig | null }>;
  log?: SophiaLogger;
  eventPollDeps?: EventPollDeps;
  now?: () => Date;
};

/** Send a push notification to all active devices for a user on the Sophia AI channel. */
export async function sendRoutinePushNotification(input: {
  userId: string;
  title: string;
  body: string;
  routineId: string;
  conversationId?: string | null;
  db?: typeof prisma;
}): Promise<number> {
  const db = input.db ?? prisma;
  const devices = await db.pushDevice.findMany({
    where: { userId: input.userId, revokedAt: null },
  });
  if (devices.length === 0) return 0;

  let delivered = 0;
  const data: Record<string, string> = {
    type: "sophia_routine",
    routineId: input.routineId,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
  };

  const planned: PlannedDelivery[] = [];
  const payload = { kind: "message" as const, conversationId: input.conversationId ?? input.routineId, senderId: "sophia" };
  for (const device of devices) {
    if (device.platform === "ios" || device.platform === "android") {
      const channelId = (device.channels ?? []).includes("ai_v2") ? "ai_v2" : "messages";
      planned.push({
        userId: input.userId,
        platform: device.platform,
        token: device.token,
        title: input.title.slice(0, 80),
        body: input.body.slice(0, 220),
        badge: null,
        priority: "high",
        collapseKey: `routine-${input.routineId}`,
        ttlSeconds: 3600,
        channelId,
        sound: "default",
        payload,
      });
    } else if (device.platform === "web" && device.keys && typeof device.keys === "object") {
      const keys = device.keys as Record<string, unknown>;
      if (typeof keys.endpoint === "string" && typeof keys.p256dh === "string" && typeof keys.auth === "string") {
        planned.push({
          userId: input.userId,
          platform: "web",
          token: device.token,
          endpoint: keys.endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          title: input.title.slice(0, 80),
          body: input.body.slice(0, 220),
          badge: null,
          priority: "high",
        collapseKey: `routine-${input.routineId}`,
          ttlSeconds: 3600,
          channelId: "ai_v2",
          sound: undefined,
          payload,
        });
      }
    }
  }
  try {
    const expoRes = await sendExpoPush(planned);
    delivered += expoRes.sent;
  } catch { /* ignore */ }
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) {
    try {
      const webRes = await sendWebPush(planned, (web) =>
        defaultWebPushSender({
          ...web,
          subject: env.VAPID_SUBJECT!,
          publicKey: env.VAPID_PUBLIC_KEY!,
          privateKey: env.VAPID_PRIVATE_KEY!,
        }),
      );
      delivered += webRes.sent;
    } catch { /* ignore */ }
  }
  return delivered;
}

/** Append a routine result as an encrypted assistant message in the user's Sophia chat. */
export async function appendRoutineChatMessage(input: {
  db: typeof prisma;
  userId: string;
  conversationId: string | null;
  title: string;
  text: string;
  encryptionKey: string;
}): Promise<string> {
  const { db, userId, title, text, encryptionKey } = input;
  let conversationId = input.conversationId;
  if (conversationId) {
    const exists = await db.sophiaConversation.findFirst({ where: { id: conversationId, userId }, select: { id: true } });
    if (!exists) conversationId = null;
  }
  if (!conversationId) {
    const latest = await db.sophiaConversation.findFirst({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    });
    if (latest) {
      conversationId = latest.id;
    } else {
      const created = await db.sophiaConversation.create({
        data: { userId, titleCiphertext: encryptMemoryText(title.slice(0, 60), encryptionKey) },
      });
      conversationId = created.id;
    }
  }

  const conv = await db.sophiaConversation.findUnique({ where: { id: conversationId }, select: { lastSeq: true } });
  const nextSeq = (conv?.lastSeq ?? 0) + 1;
  const body: StoredBody = { role: "assistant", content: `**${title}**\n\n${text}` };
  await db.sophiaMessage.create({
    data: {
      conversationId,
      userId,
      seq: nextSeq,
      role: "assistant",
      ciphertext: encryptMemoryText(JSON.stringify(body), encryptionKey),
    },
  });
  await db.sophiaConversation.update({
    where: { id: conversationId },
    data: { lastSeq: nextSeq, updatedAt: new Date() },
  });
  return conversationId;
}

function extractFirstPrice(text: string): number | null {
  const match = text.match(/(?:USD|EUR|GBP|JOD|SAR|AED|\$|€|£)\s?([\d,]+(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const n = Number(match[1]!.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function defaultRunPrompt(
  input: { prompt: string; memories: string[]; title: string; kind: RoutineKind; watchConfig: WatchConfig | null },
  deps: RoutineExecutionDeps,
): Promise<{ text: string; shouldNotify: boolean; nextWatchConfig?: WatchConfig | null }> {
  const cfg = deps.modelConfig?.() ?? null;
  const searchCfg = deps.searchConfig?.();

  if (input.kind === "watch" && input.watchConfig) {
    if (!searchCfg || searchCfg.provider === "off") {
      throw new Error("Live web search is not configured on the server; watch routine could not check prices.");
    }
    const found = await searchWeb({ query: input.watchConfig.query, max: 5 }, searchCfg);
    const searchSnippets = found.items.map((item) => `- ${item.title}: ${item.snippet}`).join("\n");
    const observedPrice = extractFirstPrice(searchSnippets);

    const prevPrice = input.watchConfig.lastPrice ?? null;
    const target = input.watchConfig.targetPrice ?? null;
    const hitTarget = target !== null && observedPrice !== null && observedPrice <= target;
    const dropped = prevPrice !== null && observedPrice !== null && observedPrice < prevPrice;
    const shouldNotify = hitTarget || dropped || (prevPrice === null && observedPrice !== null && target === null);

    const nextWatchConfig: WatchConfig = {
      ...input.watchConfig,
      lastPrice: observedPrice ?? prevPrice,
      lastValue: observedPrice !== null ? String(observedPrice) : input.watchConfig.lastValue ?? null,
    };

    if (!shouldNotify) {
      return {
        text: observedPrice !== null
          ? `Checked "${input.title}": latest observed price is ${observedPrice}${input.watchConfig.currency ? ` ${input.watchConfig.currency}` : ""} (no drop yet).`
          : `Checked "${input.title}": no qualifying price drop detected yet.`,
        shouldNotify: false,
        nextWatchConfig,
      };
    }

    const summary = observedPrice !== null
      ? `Price alert for "${input.title}": spotted ${observedPrice}${input.watchConfig.currency ? ` ${input.watchConfig.currency}` : ""}${prevPrice ? ` (down from ${prevPrice})` : ""}${target ? ` — meets your target of ${target}` : ""}.`
      : `Update for "${input.title}":\n${searchSnippets.slice(0, 600)}`;
    return { text: summary, shouldNotify: true, nextWatchConfig };
  }

  // Standard scheduled routine
  if (!cfg || !isSophiaModelConfigured(cfg)) {
    throw new Error("AI model is not configured on the server; routine could not run.");
  }

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: [
        "You are Sophia running a scheduled routine the person asked you to run.",
        "Deliver a crisp, helpful, directly actionable result in the language of their prompt (Arabic or English).",
        "No filler or meta-commentary.",
        input.memories.length > 0 ? `What you remember about them:\n${input.memories.map((m) => `- ${m}`).join("\n")}` : "",
      ].filter(Boolean).join("\n\n"),
    },
    { role: "user", content: input.prompt },
  ];

  const res = await callSophiaModel({
    config: cfg,
    messages,
    temperature: 0.5,
    maxTokens: 1000,
    timeoutMs: 35_000,
    log: deps.log,
    purpose: "sophia-routine",
  });
  const trimmed = res.text.trim();
  if (!trimmed) throw new Error("AI returned an empty response for this routine.");
  return { text: trimmed, shouldNotify: true };
}

export type RoutineRunRecord = {
  id: string;
  routineId: string;
  status: "ok" | "skipped" | "error" | "awaiting_approval" | "needs_phone" | "needs_connection";
  triggerKind: "schedule" | "watch" | "event" | "manual";
  eventKey: string | null;
  summary: string;
  toolSteps: number;
  notified: boolean;
  ranAt: string;
};

type RoutineRow = NonNullable<Awaited<ReturnType<typeof prisma.sophiaRoutine.findUnique>>>;

/**
 * Records a routine that could not finish on the server: either parked until the
 * app supplies the phone calendar (needs_phone), or ended with an honest message
 * (needs_connection / error). No generic output is produced.
 */
async function parkRoutineOutcome(input: {
  db: typeof prisma;
  key: string;
  now: Date;
  routine: RoutineRow;
  triggerKind: "schedule" | "watch" | "event" | "manual";
  eventKey: string | null;
  toolSteps: number;
  log: SophiaLogger;
  needsPhone: PhoneCalendarStep | null;
  blocked: { reason: string; message: string; connect: "calendar" | "mail" | null } | null;
  sendPush?: RoutineExecutionDeps["sendPush"];
}): Promise<{ notified: boolean; skipped: boolean; errored: boolean; run: RoutineRunRecord | null }> {
  const { db, key, now, routine, triggerKind, eventKey, toolSteps, log } = input;
  const arabic = isArabicText(`${routine.title}`);
  const waiting = Boolean(input.needsPhone);
  const status: "needs_phone" | "needs_connection" | "error" = waiting
    ? "needs_phone"
    : input.blocked?.connect
      ? "needs_connection"
      : "error";
  const text = waiting
    ? routineBlockMessage("calendar_waiting_phone", arabic || isArabicText(input.needsPhone!.prompt))
    : input.blocked?.message ?? "Routine run failed";
  const created = await db.sophiaRoutineRun.create({
    data: {
      routineId: routine.id,
      userId: routine.userId,
      status,
      triggerKind,
      eventKey,
      summaryCiphertext: encryptMemoryText(text, key),
      toolSteps,
      notified: false,
      ranAt: now,
    },
  });
  if (input.needsPhone) {
    await parkPhoneCalendarStep(db, key, {
      routineId: routine.id,
      userId: routine.userId,
      conversationId: routine.conversationId,
      step: { ...input.needsPhone, runId: created.id, triggerKind },
      now,
    });
  }
  let conversationId = routine.conversationId;
  let notified = false;
  try {
    conversationId = await appendRoutineChatMessage({ db, userId: routine.userId, conversationId: routine.conversationId, title: routine.title, text, encryptionKey: key });
    const pushFn = input.sendPush ?? ((p) => sendRoutinePushNotification({ ...p, db }));
    await pushFn({ userId: routine.userId, title: routine.title, body: text, routineId: routine.id, conversationId }).catch(() => undefined);
    notified = true;
  } catch (err) {
    log.warn({ routineId: routine.id, err: err instanceof Error ? err.message : String(err) }, "[sophia-routines] could not deliver routine notice");
  }
  await db.sophiaRoutine.update({
    where: { id: routine.id },
    data: { conversationId, lastRunAt: now, lastStatus: status, lastResultCiphertext: encryptMemoryText(text, key), runCount: { increment: 1 } },
  });
  if (notified) await db.sophiaRoutineRun.update({ where: { id: created.id }, data: { notified: true } }).catch(() => undefined);
  return {
    notified,
    skipped: false,
    errored: !waiting,
    run: { id: created.id, routineId: routine.id, status, triggerKind, eventKey, summary: text, toolSteps, notified, ranAt: now.toISOString() },
  };
}

async function executeRoutineRecord(
  routine: RoutineRow,
  options: {
    deps: RoutineExecutionDeps;
    now: Date;
    manual: boolean;
  },
): Promise<{
  notified: boolean;
  skipped: boolean;
  errored: boolean;
  run: RoutineRunRecord | null;
}> {
  const { deps, now, manual } = options;
  const db = deps.db ?? prisma;
  const key = deps.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;
  const log = deps.log ?? consoleLogger;
  const todayKey = localDateKey(now, routine.timeZone);
  const runsToday = routine.runsTodayDate === todayKey ? routine.runsToday : 0;
  const kind: RoutineKind = routine.kind === "watch" ? "watch" : routine.kind === "event" ? "event" : "schedule";
  const triggerKind: "schedule" | "watch" | "event" | "manual" = manual ? "manual" : kind;

  if (!manual && runsToday >= routine.maxRunsPerDay) {
    const summary = "Daily run limit reached.";
    const created = await db.sophiaRoutineRun.create({
      data: {
        routineId: routine.id,
        userId: routine.userId,
        status: "skipped",
        triggerKind,
        eventKey: null,
        summaryCiphertext: encryptMemoryText(summary, key),
        toolSteps: 0,
        notified: false,
        ranAt: now,
      },
    });
    return {
      notified: false,
      skipped: true,
      errored: false,
      run: {
        id: created.id,
        routineId: routine.id,
        status: "skipped",
        triggerKind,
        eventKey: null,
        summary,
        toolSteps: 0,
        notified: false,
        ranAt: now.toISOString(),
      },
    };
  }

  let eventKey: string | null = null;
  let toolSteps = 0;

  try {
    const prompt = decryptMemoryText(routine.promptCiphertext, key);
    const memoryRows = await db.sophiaMemory.findMany({
      where: { userId: routine.userId },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    const memories: string[] = [];
    for (const row of memoryRows) {
      try { memories.push(decryptMemoryText(row.ciphertext, key)); } catch { /* skip */ }
    }

    const watchConfig = (routine.watchConfig && typeof routine.watchConfig === "object" ? routine.watchConfig : null) as WatchConfig | null;
    const eventConfig = (routine.eventConfig && typeof routine.eventConfig === "object" ? routine.eventConfig : null) as EventConfig | null;

    let eventContext: string | null = null;
    if (kind === "event" && eventConfig) {
      const triggered = await evaluateEventTrigger(
        { id: routine.id, userId: routine.userId, eventConfig },
        { ...(deps.eventPollDeps ?? {}), db, now, log },
      );
      if (!triggered) {
        if (manual) {
          const skipMsg = `Checked ${eventConfig.eventType.replace(/_/g, " ")} — no new matching event found right now.`;
          const created = await db.sophiaRoutineRun.create({
            data: {
              routineId: routine.id,
              userId: routine.userId,
              status: "skipped",
              triggerKind: "manual",
              eventKey: null,
              summaryCiphertext: encryptMemoryText(skipMsg, key),
              toolSteps: 0,
              notified: false,
              ranAt: now,
            },
          });
          await db.sophiaRoutine.update({
            where: { id: routine.id },
            data: {
              lastRunAt: now,
              lastStatus: "skipped",
              lastResultCiphertext: encryptMemoryText(skipMsg, key),
            },
          });
          return {
            notified: false,
            skipped: true,
            errored: false,
            run: {
              id: created.id,
              routineId: routine.id,
              status: "skipped",
              triggerKind: "manual",
              eventKey: null,
              summary: skipMsg,
              toolSteps: 0,
              notified: false,
              ranAt: now.toISOString(),
            },
          };
        }
        return { notified: false, skipped: true, errored: false, run: null };
      }
      eventKey = triggered.eventKey;
      eventContext = triggered.summary;
    }

    let awaitingApproval = false;
    let outcome: { text: string; shouldNotify: boolean; nextWatchConfig?: WatchConfig | null };
    if (deps.runPrompt) {
      outcome = await deps.runPrompt({ prompt, memories, title: routine.title, kind, watchConfig });
    } else if (kind === "watch") {
      outcome = await defaultRunPrompt({ prompt, memories, title: routine.title, kind, watchConfig }, deps);
    } else {
      const agentRes = await runRoutineWithTools(
        {
          routineId: routine.id,
          userId: routine.userId,
          conversationId: routine.conversationId,
          title: routine.title,
          prompt,
          memories,
          eventContext,
          timeZone: routine.timeZone,
        },
        {
          db,
          encryptionKey: key,
          modelConfig: deps.modelConfig,
          searchConfig: deps.searchConfig,
          now,
          log,
        },
      );
      toolSteps = agentRes.toolSteps;
      if (agentRes.needsPhone || agentRes.blocked) {
        return parkRoutineOutcome({
          db, key, now, routine, triggerKind, eventKey, toolSteps, log,
          needsPhone: agentRes.needsPhone ?? null,
          blocked: agentRes.blocked ?? null,
          sendPush: deps.sendPush,
        });
      }
      awaitingApproval = agentRes.pendingActions.length > 0;
      const approvalNotice = awaitingApproval
        ? `\n\nAction awaiting your approval (expires in 24h): ${agentRes.pendingActions.map((a) => a.title).join(", ")}. Open Routines to Approve or Decline.`
        : "";
      outcome = { text: agentRes.text + approvalNotice, shouldNotify: true };
    }

    let conversationId = routine.conversationId;
    let deliveredNotification = false;
    if (outcome.shouldNotify) {
      conversationId = await appendRoutineChatMessage({
        db,
        userId: routine.userId,
        conversationId: routine.conversationId,
        title: routine.title,
        text: outcome.text,
        encryptionKey: key,
      });
      const pushFn = deps.sendPush ?? ((p) => sendRoutinePushNotification({ ...p, db }));
      await pushFn({
        userId: routine.userId,
        title: routine.title,
        body: outcome.text,
        routineId: routine.id,
        conversationId,
      }).catch((err: unknown) => {
        log.warn({ routineId: routine.id, err: err instanceof Error ? err.message : String(err) }, "[sophia-routines] push notification failed");
      });
      deliveredNotification = true;
    }

    const storedText = outcome.text.slice(0, MAX_STORED_RUN_RESULT_CHARS);
    const runStatus: "ok" | "awaiting_approval" = awaitingApproval ? "awaiting_approval" : "ok";
    await db.sophiaRoutine.update({
      where: { id: routine.id },
      data: {
        conversationId,
        lastRunAt: now,
        lastStatus: runStatus,
        lastResultCiphertext: encryptMemoryText(storedText, key),
        runCount: { increment: 1 },
        runsToday: runsToday + 1,
        runsTodayDate: todayKey,
        ...(outcome.nextWatchConfig ? { watchConfig: outcome.nextWatchConfig as object } : {}),
      },
    });

    const createdRun = await db.sophiaRoutineRun.create({
      data: {
        routineId: routine.id,
        userId: routine.userId,
        status: runStatus,
        triggerKind,
        eventKey,
        summaryCiphertext: encryptMemoryText(storedText, key),
        toolSteps,
        notified: deliveredNotification,
        ranAt: now,
      },
    });

    return {
      notified: deliveredNotification,
      skipped: false,
      errored: false,
      run: {
        id: createdRun.id,
        routineId: routine.id,
        status: runStatus,
        triggerKind,
        eventKey,
        summary: storedText,
        toolSteps,
        notified: deliveredNotification,
        ranAt: now.toISOString(),
      },
    };
  } catch (error) {
    let msg = (error instanceof Error ? error.message : "Routine run failed").slice(0, 2000);
    let failStatus: "error" | "needs_connection" = "error";
    if (error instanceof RoutineSourceMissingError) {
      failStatus = "needs_connection";
      let promptText = "";
      try { promptText = decryptMemoryText(routine.promptCiphertext, key); } catch { /* ignore */ }
      msg = routineBlockMessage(error.reason, isArabicText(`${routine.title} ${promptText}`));
    }
    log.warn({ routineId: routine.id, triggerKind, err: msg }, "[sophia-routines] run failed");
    await db.sophiaRoutine.update({
      where: { id: routine.id },
      data: {
        lastRunAt: now,
        lastStatus: failStatus,
        lastResultCiphertext: encryptMemoryText(msg, key),
      },
    }).catch(() => undefined);
    const createdRun = await db.sophiaRoutineRun.create({
      data: {
        routineId: routine.id,
        userId: routine.userId,
        status: failStatus,
        triggerKind,
        eventKey,
        summaryCiphertext: encryptMemoryText(msg, key),
        toolSteps,
        notified: false,
        ranAt: now,
      },
    }).catch(() => null);
    return {
      notified: false,
      skipped: false,
      errored: true,
      run: createdRun
        ? {
            id: createdRun.id,
            routineId: routine.id,
            status: failStatus,
            triggerKind,
            eventKey,
            summary: msg,
            toolSteps,
            notified: false,
            ranAt: now.toISOString(),
          }
        : null,
    };
  }
}

/**
 * Execute a single routine immediately on user request ("Run now").
 * Does not touch other routines, does not unpause paused routines, and returns the persisted run record.
 */
export async function runRoutineNow(
  input: { routineId: string; userId: string },
  deps: RoutineExecutionDeps = {},
): Promise<RoutineRunRecord> {
  const db = deps.db ?? prisma;
  const now = deps.now ? deps.now() : new Date();
  const routine = await db.sophiaRoutine.findFirst({
    where: { id: input.routineId, userId: input.userId },
  });
  if (!routine) throw new RoutineError("not_found", "Routine not found.");

  const result = await executeRoutineRecord(routine, { deps, now, manual: true });
  if (!result.run) {
    throw new Error("Routine did not produce a run record.");
  }
  return result.run;
}

/**
 * Find and execute all active routines whose `nextRunAt <= now`.
 * Safe to call repeatedly on an interval and safe across server restarts.
 */
export async function runDueRoutines(deps: RoutineExecutionDeps = {}, limit = 20): Promise<{ processed: number; notified: number; skipped: number; errors: number }> {
  const db = deps.db ?? prisma;
  const now = deps.now ? deps.now() : new Date();

  const due = await db.sophiaRoutine.findMany({
    where: { status: "active", nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: limit,
  });

  let processed = 0, notified = 0, skipped = 0, errors = 0;

  for (const routine of due) {
    const nextRunAt = computeNextCronRun(routine.cronExpr, routine.timeZone, now);

    // Atomically advance nextRunAt so concurrent ticks or restarts never double-fire.
    const claimed = await db.sophiaRoutine.updateMany({
      where: { id: routine.id, status: "active", nextRunAt: routine.nextRunAt },
      data: { nextRunAt },
    });
    if (claimed.count !== 1) continue;

    const res = await executeRoutineRecord(routine, { deps, now, manual: false });
    if (res.skipped) {
      skipped += 1;
    } else {
      processed += 1;
      if (res.notified) notified += 1;
      if (res.errored) errors += 1;
    }
  }

  return { processed, notified, skipped, errors };
}

/** Start the persistent routine scheduler loop (catches up 5s after startup, then polls every 60s). */
export function startRoutineScheduler(deps: RoutineExecutionDeps = {}, intervalMs = 60_000): () => void {
  const log = deps.log ?? consoleLogger;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const res = await runDueRoutines(deps);
      if (res.processed > 0 || res.errors > 0) {
        log.info(res, "[sophia-routines] scheduler tick");
      }
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "[sophia-routines] scheduler tick failed");
    } finally {
      busy = false;
    }
  };
  const startupDelayMs = Math.min(5_000, intervalMs);
  const startupTimer = setTimeout(() => { void tick(); }, startupDelayMs);
  startupTimer.unref?.();
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return () => {
    clearTimeout(startupTimer);
    clearInterval(timer);
  };
}
