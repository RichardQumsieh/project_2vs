/**
 * Server-side data sources and phone hand-off for unattended routines.
 *
 * Routines run on the server with no phone attached. Tools that the interactive
 * chat runs on the phone (calendar reads, email) can still run here when the
 * person has a connected account:
 *  - SophiaConnectedAccount (Settings > Connected apps: Google / Microsoft), live API.
 *  - IntegrationConnection (Google Calendar / Outlook Calendar / Gmail / Outlook Mail),
 *    read from its synced mirror tables.
 * When a routine needs the calendar and no account is connected, the step is
 * parked as a phone step (SophiaRoutinePendingAction, actionType
 * "phone_calendar_read") that the app finishes from the phone's own calendar the
 * next time it opens. If the phone calendar isn't allowed either, the routine
 * ends with an honest message asking to connect a calendar.
 */

import { prisma } from "./db.js";
import { listAccounts, type ConnectorDeps } from "./sophia-connectors.js";

export const PHONE_CALENDAR_ACTION = "phone_calendar_read";
export const PHONE_STEP_EXPIRY_HOURS = 72;

export type RoutineSources = {
  /** A mail account the server can read (connected apps or a synced mail integration). */
  mail: boolean;
  /** Mail that supports reading a full message body (connected apps only). */
  mailBody: boolean;
  /** Where calendar reads come from on the server. */
  calendar: "connected_apps" | "integration_mirror" | null;
};

type IntegrationRow = { provider: string; lastSyncAt: Date | null };

async function integrationRows(db: typeof prisma, userId: string): Promise<IntegrationRow[]> {
  const table = (db as unknown as { integrationConnection?: { findMany(args: unknown): Promise<IntegrationRow[]> } }).integrationConnection;
  if (!table) return [];
  try {
    return await table.findMany({
      where: { ownerUserId: userId, status: "CONNECTED" },
      select: { provider: true, lastSyncAt: true },
    });
  } catch {
    return [];
  }
}

export async function routineSources(db: typeof prisma, userId: string, connDeps: ConnectorDeps): Promise<RoutineSources> {
  const [accounts, integrations] = await Promise.all([
    listAccounts(connDeps, userId).catch(() => []),
    integrationRows(db, userId),
  ]);
  const live = accounts.filter((a) => a.status === "connected");
  const sophiaMail = live.some((a) => a.mail);
  const sophiaCalendar = live.some((a) => a.calendar);
  const mirrorMail = integrations.some((r) => r.provider === "GMAIL" || r.provider === "OUTLOOK_MAIL");
  // A calendar integration only counts once it has synced at least once; an unsynced mirror would look like an empty calendar.
  const mirrorCalendar = integrations.some((r) => (r.provider === "GOOGLE_CALENDAR" || r.provider === "OUTLOOK_CALENDAR") && r.lastSyncAt !== null);
  return {
    mail: sophiaMail || mirrorMail,
    mailBody: sophiaMail,
    calendar: sophiaCalendar ? "connected_apps" : mirrorCalendar ? "integration_mirror" : null,
  };
}

export type MirrorEvent = {
  id: string;
  provider: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: null;
  attendees: string[];
};

export async function listMirrorEvents(db: typeof prisma, userId: string, from: string, to: string): Promise<MirrorEvent[]> {
  const rows = await db.calendarEventMirror.findMany({
    where: {
      ownerUserId: userId,
      startsAt: { lt: new Date(to) },
      endsAt: { gt: new Date(from) },
      connection: { status: "CONNECTED", provider: { in: ["GOOGLE_CALENDAR", "OUTLOOK_CALENDAR"] } },
    },
    include: { connection: { select: { provider: true } } },
    orderBy: { startsAt: "asc" },
    take: 100,
  });
  return rows.map((row) => ({
    id: `integration:${row.id}`,
    provider: row.connection.provider === "OUTLOOK_CALENDAR" ? "microsoft" : "google",
    title: row.title,
    start: row.startsAt.toISOString(),
    end: row.endsAt.toISOString(),
    allDay: row.allDay,
    location: null,
    attendees: [],
  }));
}

export async function listMirrorEmails(db: typeof prisma, userId: string, input: { query?: string; max?: number }) {
  const q = input.query?.trim();
  const rows = await db.mailMessageMirror.findMany({
    where: {
      ownerUserId: userId,
      connection: { status: "CONNECTED", provider: { in: ["GMAIL", "OUTLOOK_MAIL"] } },
      ...(q
        ? { OR: [{ subject: { contains: q, mode: "insensitive" as const } }, { fromAddress: { contains: q, mode: "insensitive" as const } }, { snippet: { contains: q, mode: "insensitive" as const } }] }
        : {}),
    },
    include: { connection: { select: { provider: true } } },
    orderBy: { receivedAt: "desc" },
    take: Math.max(1, Math.min(10, input.max ?? 5)),
  });
  return rows.map((row) => ({
    id: `integration:${row.id}`,
    provider: row.connection.provider === "OUTLOOK_MAIL" ? "microsoft" : "google",
    from: row.fromAddress,
    subject: row.subject,
    date: row.receivedAt.toISOString(),
    snippet: row.snippet,
  }));
}

// ------------------------------------------------------------ free time ---

function zoneOffsetMinutes(zone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return Math.round((asUtc - at.getTime()) / 60_000);
  } catch {
    return 0;
  }
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export type FreeSlot = { start: string; end: string; minutes: number };

/** Same slot logic as the phone's find_free_time (mobile/src/free-time.ts). */
export function findFreeSlots(input: { from: string; to: string; events: Array<{ start: string; end: string }>; durationMinutes?: number; dayStart?: string; dayEnd?: string; timeZone?: string }): FreeSlot[] {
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
  const localMidnight = (instant: number) => {
    const offset = zoneOffsetMinutes(zone, new Date(instant));
    const local = instant + offset * 60_000;
    return local - (local % 86_400_000) - offset * 60_000;
  };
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

// -------------------------------------------------------------- wording ---

export function isArabicText(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export type RoutineBlockReason = "calendar_waiting_phone" | "calendar_unavailable" | "mail_unavailable" | "chats_phone_only" | "phone_only";

export function routineBlockMessage(reason: RoutineBlockReason, arabic: boolean, tool?: string): string {
  switch (reason) {
    case "calendar_waiting_phone":
      return arabic
        ? "هذا الروتين يحتاج إلى تقويمك، ولا يوجد تقويم Google أو Outlook متصل. ستقرأ Sophia تقويم هاتفك وتكمل الروتين في المرة القادمة التي تفتح فيها التطبيق. ليعمل الروتين والتطبيق مغلق، اربط تقويم Google أو Outlook من الإعدادات > التطبيقات المتصلة."
        : "This routine needs your calendar, and no Google or Outlook calendar is connected. Sophia will read your phone calendar and finish the routine the next time you open the app. To let it run while the app is closed, connect Google or Outlook calendar in Settings > Connected apps.";
    case "calendar_unavailable":
      return arabic
        ? "لم يكتمل هذا الروتين لأنه يحتاج إلى تقويمك. لا يوجد تقويم Google أو Outlook متصل، وتقويم الهاتف غير مسموح به. اربط تقويم Google أو Outlook من الإعدادات > التطبيقات المتصلة. لم يتم خصم أي رصيد."
        : "This routine didn't finish because it needs your calendar. No Google or Outlook calendar is connected, and the phone calendar isn't allowed. Connect Google or Outlook calendar in Settings > Connected apps. No credits were charged.";
    case "mail_unavailable":
      return arabic
        ? "لم يكتمل هذا الروتين لأنه يحتاج إلى بريدك، ولا يوجد حساب Gmail أو Outlook متصل. اربط Gmail أو Outlook من الإعدادات > التطبيقات المتصلة. لم يتم خصم أي رصيد."
        : "This routine didn't finish because it needs your email, and no Gmail or Outlook account is connected. Connect Gmail or Outlook in Settings > Connected apps. No credits were charged.";
    case "chats_phone_only":
      return arabic
        ? "لم يكتمل هذا الروتين لأنه يحتاج إلى محادثاتك المشفرة على هاتفك، ولا يمكن قراءتها أو الإرسال فيها أثناء تشغيل الروتين في الخلفية. افتح المحادثة واطلب ذلك من Sophia مباشرة. لم يتم خصم أي رصيد."
        : "This routine didn't finish because it needs your encrypted chats, which only your phone can read and which can't be used while a routine runs in the background. Open the chat and ask Sophia directly. No credits were charged.";
    case "phone_only":
      return arabic
        ? `لم يكتمل هذا الروتين لأنه يحتاج إلى إجراء على الهاتف (${tool ?? "phone"}) لا يمكن تنفيذه أثناء تشغيل الروتين في الخلفية. لم يتم خصم أي رصيد.`
        : `This routine didn't finish because it needs a phone action (${tool ?? "phone"}) that can't run while a routine runs in the background. No credits were charged.`;
  }
}

const CALENDAR_NEED = /\b(calendar|agenda|meetings?|appointments?|events? (today|tomorrow|this week)|my (day|schedule|week)|schedule for|free time|availability|plan my (day|week)|daily brief)\b|تقويم|مواعيد|موعد|اجتماع|أجندة|اجندة|جدولي|يومي|خطتي لليوم|وقت فراغ/i;
const MAIL_NEED = /\b(e-?mails?|inbox|gmail|outlook mail|unread mail)\b|بريد|إيميل|ايميل|الإيميلات|رسائلي/i;

export function routineMentionsCalendar(text: string): boolean {
  return CALENDAR_NEED.test(text);
}

export function routineMentionsMail(text: string): boolean {
  return MAIL_NEED.test(text);
}

/** Default window for a parked calendar step: start of yesterday to 7 days ahead. */
export function defaultCalendarWindow(now: Date): { from: string; to: string } {
  return {
    from: new Date(now.getTime() - 86_400_000).toISOString(),
    to: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
  };
}
