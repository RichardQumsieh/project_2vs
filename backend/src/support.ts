/**
 * Customer support: tickets users send from the in-app Help center, answered by an admin
 * within 72 hours. No live chat. Pure rules live here so they are unit tested without a database.
 */
import { SUPPORT_CATEGORIES, isSupportCategory, type SupportCategory } from "./support-faq.js";

export const SUPPORT_SLA_MS = 72 * 60 * 60 * 1000;
export const SUPPORT_MESSAGE_MIN = 10;
export const SUPPORT_MESSAGE_MAX = 4000;
export const SUPPORT_REPLY_MIN = 1;
export const SUPPORT_SCREENSHOT_MAX_BYTES = 3 * 1024 * 1024;
/** New tickets one user may open per day. */
export const SUPPORT_TICKETS_PER_DAY = 5;
/** Messages one user may add per hour (new tickets and replies). */
export const SUPPORT_MESSAGES_PER_HOUR = 20;
/** Open (not resolved) tickets one user may have at once. */
export const SUPPORT_MAX_OPEN_TICKETS = 10;

export const SUPPORT_STATUSES = ["open", "awaiting_user", "resolved"] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

/**
 * Ticket types. "support" is the in-app contact form. "ai_report" and "user_report" are reserved
 * for AI-content and person-to-person reports (legal work), so they can appear in the same inbox later.
 */
export const SUPPORT_TICKET_TYPES = ["support", "ai_report", "user_report"] as const;
export type SupportTicketType = (typeof SUPPORT_TICKET_TYPES)[number];

export type SupportLanguage = "en" | "ar";

export function isSupportStatus(value: unknown): value is SupportStatus {
  return typeof value === "string" && (SUPPORT_STATUSES as readonly string[]).includes(value);
}

export function isSupportTicketType(value: unknown): value is SupportTicketType {
  return typeof value === "string" && (SUPPORT_TICKET_TYPES as readonly string[]).includes(value);
}

export function supportLanguage(value: unknown): SupportLanguage {
  return typeof value === "string" && value.toLowerCase().startsWith("ar") ? "ar" : "en";
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string; code: string };

function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  // Strip control characters except newlines and tabs.
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\r\n?/g, "\n").trim();
}

export function validateMessage(value: unknown, min = SUPPORT_MESSAGE_MIN): Validation<string> {
  const text = cleanText(value);
  if (text.length < min) return { ok: false, error: min > 1 ? `Please write at least ${min} characters.` : "Please write a reply.", code: "message_too_short" };
  if (text.length > SUPPORT_MESSAGE_MAX) return { ok: false, error: `Please keep the message under ${SUPPORT_MESSAGE_MAX} characters.`, code: "message_too_long" };
  return { ok: true, value: text };
}

export function validateCategory(value: unknown): Validation<SupportCategory> {
  if (!isSupportCategory(value)) return { ok: false, error: "Choose a category.", code: "invalid_category" };
  return { ok: true, value };
}

export type Screenshot = { mime: "image/jpeg" | "image/png" | "image/webp"; bytes: Uint8Array };

function sniffImage(bytes: Uint8Array): Screenshot["mime"] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return null;
}

/** Optional screenshot sent as base64 (with or without a data: prefix). The type is read from the bytes, not trusted from the client. */
export function validateScreenshot(value: unknown): Validation<Screenshot | null> {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  const raw = typeof value === "string" ? value : typeof value === "object" && value && typeof (value as { base64?: unknown }).base64 === "string" ? (value as { base64: string }).base64 : null;
  if (raw === null) return { ok: false, error: "The screenshot could not be read.", code: "invalid_screenshot" };
  const base64 = raw.replace(/^data:[a-z/+.-]+;base64,/i, "").replace(/\s+/g, "");
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { ok: false, error: "The screenshot could not be read.", code: "invalid_screenshot" };
  if (base64.length > Math.ceil(SUPPORT_SCREENSHOT_MAX_BYTES / 3) * 4 + 4) return { ok: false, error: "The screenshot is too large (3 MB max).", code: "screenshot_too_large" };
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  if (bytes.byteLength > SUPPORT_SCREENSHOT_MAX_BYTES) return { ok: false, error: "The screenshot is too large (3 MB max).", code: "screenshot_too_large" };
  const mime = sniffImage(bytes);
  if (!mime) return { ok: false, error: "Attach a JPEG, PNG or WebP screenshot.", code: "invalid_screenshot" };
  return { ok: true, value: { mime, bytes } };
}

function shortField(value: unknown, max: number): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  const text = cleanText(value).replace(/\n/g, " ").slice(0, max);
  return text || null;
}

export type TicketContext = {
  appVersion: string | null;
  appBuild: string | null;
  device: string | null;
  platform: string | null;
};

export function readContext(body: Record<string, unknown>): TicketContext {
  return {
    appVersion: shortField(body.appVersion, 40),
    appBuild: shortField(body.appBuild, 20),
    device: shortField(body.device, 120),
    platform: shortField(body.platform, 20),
  };
}

export type SlaState = {
  /** When the 72 hours run out. Null when the ticket isn't waiting on the admin. */
  dueAt: string | null;
  /** Milliseconds left; negative when overdue. Null when not waiting on the admin. */
  remainingMs: number | null;
  overdue: boolean;
};

/** The clock starts when the user last wrote and the ticket is waiting on the admin (status open). */
export function slaState(ticket: { status: string; lastUserMessageAt: Date }, now: Date): SlaState {
  if (ticket.status !== "open") return { dueAt: null, remainingMs: null, overdue: false };
  const due = ticket.lastUserMessageAt.getTime() + SUPPORT_SLA_MS;
  const remainingMs = due - now.getTime();
  return { dueAt: new Date(due).toISOString(), remainingMs, overdue: remainingMs < 0 };
}

/** Admin inbox order: tickets waiting on the admin first, least time left first (overdue at the top). */
export function compareForAdminInbox(
  a: { status: string; lastUserMessageAt: Date; updatedAt: Date },
  b: { status: string; lastUserMessageAt: Date; updatedAt: Date },
): number {
  const rank = (status: string) => (status === "open" ? 0 : status === "awaiting_user" ? 1 : 2);
  const diff = rank(a.status) - rank(b.status);
  if (diff !== 0) return diff;
  if (a.status === "open") return a.lastUserMessageAt.getTime() - b.lastUserMessageAt.getTime();
  return b.updatedAt.getTime() - a.updatedAt.getTime();
}

/** ADMIN_USER_IDS plus the existing SOPHIA_ADMIN_USER_IDS, comma or space separated. */
export function supportAdminIds(...values: (string | undefined | null)[]): Set<string> {
  const ids = new Set<string>();
  for (const value of values) {
    for (const id of String(value ?? "").split(/[\s,]+/)) {
      const trimmed = id.trim();
      if (/^[A-Za-z0-9_-]{6,64}$/.test(trimmed)) ids.add(trimmed);
    }
  }
  return ids;
}

export function ticketReference(number: number): string {
  return `S-${String(number).padStart(4, "0")}`;
}

export { SUPPORT_CATEGORIES };

export function pushCopy(kind: "admin_reply" | "new_ticket" | "user_reply", language: SupportLanguage, reference: string) {
  if (kind === "admin_reply") {
    return language === "ar"
      ? { title: "رد من دعم Sophia", body: `وصل رد على تذكرتك ${reference}. افتح المساعدة والدعم لقراءته.` }
      : { title: "Reply from Sophia support", body: `Your ticket ${reference} has a reply. Open Help & support to read it.` };
  }
  if (kind === "new_ticket") {
    return { title: "New support ticket", body: `Ticket ${reference} is waiting. Reply within 72 hours.` };
  }
  return { title: "Support ticket updated", body: `The user replied on ticket ${reference}.` };
}
