import { createHmac, timingSafeEqual } from "node:crypto";
import type { MailMessage, MailResult } from "./mailer.js";
import { digestMail, missYouMail, updateMail, welcomeMail, type DigestItem, type Rendered } from "./email-templates.js";

/**
 * Re-engagement email rules, kept pure so the caps, quiet hours and preferences are unit tested.
 *
 *  - Only verified addresses. Nothing is sent unless SMTP works AND SOPHIA_ENGAGEMENT_EMAILS=on.
 *  - Preferences: off (security mail only) < essential (+ welcome, update notices) < all (+ nudges, digest).
 *  - At most one marketing email per user per 3 days; quiet hours 21:00-08:00 in the user's timezone.
 *  - Every email carries a one-click unsubscribe link and a List-Unsubscribe header.
 *  - Nothing here reads, counts or quotes message content (chats are end-to-end encrypted).
 */
export type EmailLevel = "off" | "essential" | "all";
export type EngagementKind = "welcome" | "miss_7" | "miss_21" | "digest" | "update";

export const ENGAGEMENT_KINDS: EngagementKind[] = ["welcome", "miss_7", "miss_21", "digest", "update"];
export const MARKETING_GAP_MS = 3 * 24 * 60 * 60 * 1000;
export const PENDING_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_SEND_ATTEMPTS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const MIN_LEVEL: Record<EngagementKind, EmailLevel> = {
  welcome: "essential",
  update: "essential",
  miss_7: "all",
  miss_21: "all",
  digest: "all",
};
const RANK: Record<EmailLevel, number> = { off: 0, essential: 1, all: 2 };

export function normalizeLevel(value: unknown): EmailLevel {
  return value === "off" || value === "essential" || value === "all" ? value : "essential";
}

export function levelAllows(prefs: string, kind: EngagementKind) {
  return RANK[normalizeLevel(prefs)] >= RANK[MIN_LEVEL[kind]];
}

export function validTimezone(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Local hour 0-23 in the zone, or the UTC hour when the zone is unknown or invalid. */
export function localHour(now: Date, timezone: string | null) {
  if (timezone && validTimezone(timezone)) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).formatToParts(now);
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    if (Number.isInteger(hour)) return hour % 24;
  }
  return now.getUTCHours();
}

/**
 * Quiet from 21:00 to 08:00 local. With no known timezone we cannot tell, so we only send in a
 * conservative 10:00-16:00 UTC window.
 */
export function isQuietHours(now: Date, timezone: string | null) {
  const hour = localHour(now, timezone && validTimezone(timezone) ? timezone : null);
  if (!timezone || !validTimezone(timezone)) return hour < 10 || hour >= 16;
  return hour >= 21 || hour < 8;
}

export type EngUser = {
  id: string;
  username: string;
  displayName: string | null;
  email: string;
  emailVerifiedAt: Date | null;
  emailPrefs: string;
  timezone: string | null;
  lastActiveAt: Date | null;
  createdAt: Date;
};

export type SendRow = {
  id: string;
  userId: string;
  kind: EngagementKind;
  dedupeKey: string;
  status: string;
  attempts: number;
  payload: Record<string, unknown> | null;
  createdAt: Date;
};

export interface EngagementRepo {
  getUser(id: string): Promise<EngUser | null>;
  /** Inserts a pending row, or returns null when dedupeKey already exists (idempotent). */
  enqueue(input: { userId: string; kind: EngagementKind; dedupeKey: string; payload: Record<string, unknown> | null; now: Date }): Promise<SendRow | null>;
  pending(limit: number): Promise<SendRow[]>;
  mark(id: string, patch: { status: string; attempts?: number; sentAt?: Date }): Promise<void>;
  /** Most recent sent engagement email of any kind (feeds the 3-day cap). */
  lastSentAt(userId: string): Promise<Date | null>;
  lastSentOfKind(userId: string, kind: EngagementKind): Promise<Date | null>;
  countSentSince(since: Date): Promise<number>;
  /** Verified users with at least this level, ordered by id, after the cursor. */
  verifiedUsers(minLevel: EmailLevel, afterId: string | null, limit: number): Promise<EngUser[]>;
}

export type DigestSignal = { singular: string; plural: string; count: number };
export type DigestSignalProvider = (userId: string, now: Date) => Promise<DigestSignal[]>;

export type EngagementDeps = {
  repo: EngagementRepo;
  now: () => Date;
  send: (message: MailMessage) => Promise<MailResult>;
  /** SMTP configured AND SOPHIA_ENGAGEMENT_EMAILS=on AND an API origin for unsubscribe links. */
  enabled: () => boolean;
  appUrl: () => string;
  /** Public API origin: where /email/unsubscribe lives. */
  apiOrigin: () => string;
  secret: () => string;
  signals: () => DigestSignalProvider[];
  dailyLimit?: () => number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
};

/* ---------------------------------- unsubscribe tokens ---------------------------------- */

function sign(secret: string, userId: string) {
  return createHmac("sha256", secret).update("unsubscribe:" + userId).digest("base64url").slice(0, 32);
}

export function makeUnsubscribeToken(secret: string, userId: string) {
  return userId + "." + sign(secret, userId);
}

export function readUnsubscribeToken(secret: string, token: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const userId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(secret, userId));
  return given.length === expected.length && timingSafeEqual(given, expected) ? userId : null;
}

export function unsubscribeUrl(deps: Pick<EngagementDeps, "apiOrigin" | "secret">, userId: string) {
  return deps.apiOrigin().replace(/\/+$/, "") + "/email/unsubscribe?t=" + encodeURIComponent(makeUnsubscribeToken(deps.secret(), userId));
}

/* ------------------------------------ rendering ------------------------------------ */

export function renderEngagement(deps: Pick<EngagementDeps, "apiOrigin" | "secret" | "appUrl">, user: Pick<EngUser, "id" | "displayName" | "username">, kind: EngagementKind, payload: Record<string, unknown> | null): Rendered {
  const name = user.displayName ?? user.username;
  const unsub = unsubscribeUrl(deps, user.id);
  const appUrl = deps.appUrl() || deps.apiOrigin();
  switch (kind) {
    case "welcome":
      return welcomeMail({ name, appUrl, unsubscribeUrl: unsub });
    case "miss_7":
      return missYouMail({ name, stage: 7, appUrl, unsubscribeUrl: unsub });
    case "miss_21":
      return missYouMail({ name, stage: 21, appUrl, unsubscribeUrl: unsub });
    case "digest": {
      const items = Array.isArray(payload?.items) ? (payload!.items as DigestItem[]) : [];
      return digestMail({ name, items, appUrl, unsubscribeUrl: unsub });
    }
    case "update": {
      const notes = Array.isArray(payload?.notes) ? (payload!.notes as unknown[]).filter((n): n is string => typeof n === "string") : [];
      return updateMail({ name, version: String(payload?.version ?? ""), notes, url: String(payload?.url ?? appUrl), unsubscribeUrl: unsub });
    }
  }
}

export function listUnsubscribeHeaders(url: string): Record<string, string> {
  return { "List-Unsubscribe": "<" + url + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

/* ------------------------------------- sending ------------------------------------- */

export type FlushCounts = { sent: number; skipped: number; deferred: number; failed: number };

/** Sends pending rows that are allowed right now. Rows blocked by the cap or quiet hours stay pending. */
export async function flushPending(deps: EngagementDeps, limit = 200): Promise<FlushCounts> {
  const counts: FlushCounts = { sent: 0, skipped: 0, deferred: 0, failed: 0 };
  if (!deps.enabled()) return counts;
  const now = deps.now();
  const dailyLimit = deps.dailyLimit?.() ?? 300;
  let sentToday = await deps.repo.countSentSince(new Date(now.getTime() - DAY_MS));
  for (const row of await deps.repo.pending(limit)) {
    if (now.getTime() - row.createdAt.getTime() > PENDING_TTL_MS) {
      await deps.repo.mark(row.id, { status: "skipped" });
      counts.skipped += 1;
      continue;
    }
    const user = await deps.repo.getUser(row.userId);
    if (!user || !user.emailVerifiedAt || !levelAllows(user.emailPrefs, row.kind)) {
      await deps.repo.mark(row.id, { status: "skipped" });
      counts.skipped += 1;
      continue;
    }
    if (sentToday >= dailyLimit) {
      counts.deferred += 1;
      continue;
    }
    if (row.kind !== "welcome") {
      const last = await deps.repo.lastSentAt(user.id);
      if (isQuietHours(now, user.timezone) || (last && now.getTime() - last.getTime() < MARKETING_GAP_MS)) {
        counts.deferred += 1;
        continue;
      }
    }
    const rendered = renderEngagement(deps, user, row.kind, row.payload);
    const result = await deps.send({
      to: user.email,
      ...rendered,
      headers: listUnsubscribeHeaders(unsubscribeUrl(deps, user.id)),
    });
    if (result.ok) {
      await deps.repo.mark(row.id, { status: "sent", sentAt: now, attempts: row.attempts + 1 });
      counts.sent += 1;
      sentToday += 1;
    } else {
      const attempts = row.attempts + 1;
      await deps.repo.mark(row.id, { status: attempts >= MAX_SEND_ATTEMPTS ? "failed" : "pending", attempts });
      counts.failed += 1;
    }
  }
  return counts;
}

/* --------------------------------------- scans --------------------------------------- */

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function isoWeekKey(date: Date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return d.getUTCFullYear() + "-W" + String(Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7)).padStart(2, "0");
}

/** The nudge stage for someone idle this long, or null. 7-20 days: first nudge. 21-60 days: last nudge. Then stop. */
export function missStage(idleDays: number): 7 | 21 | null {
  if (idleDays >= 21 && idleDays <= 60) return 21;
  if (idleDays >= 7 && idleDays < 21) return 7;
  return null;
}

export async function scanNudges(deps: EngagementDeps): Promise<number> {
  if (!deps.enabled()) return 0;
  const now = deps.now();
  let queued = 0;
  let cursor: string | null = null;
  for (;;) {
    const users = await deps.repo.verifiedUsers("all", cursor, 200);
    if (!users.length) break;
    for (const user of users) {
      const lastActive = user.lastActiveAt ?? user.createdAt;
      const stage = missStage((now.getTime() - lastActive.getTime()) / DAY_MS);
      if (!stage) continue;
      const kind: EngagementKind = stage === 7 ? "miss_7" : "miss_21";
      // One per inactivity period: the key changes only after the person comes back and goes quiet again.
      const row = await deps.repo.enqueue({ userId: user.id, kind, dedupeKey: kind + ":" + user.id + ":" + dayKey(lastActive), payload: null, now });
      if (row) queued += 1;
    }
    cursor = users[users.length - 1]!.id;
    if (users.length < 200) break;
  }
  return queued;
}

export async function collectDigestItems(deps: Pick<EngagementDeps, "signals">, userId: string, now: Date): Promise<DigestItem[]> {
  const items: DigestItem[] = [];
  for (const provider of deps.signals()) {
    try {
      for (const signal of await provider(userId, now)) {
        if (signal.count > 0) items.push({ count: signal.count, label: signal.count === 1 ? signal.singular : signal.plural });
      }
    } catch {
      // One broken signal must not block the others.
    }
  }
  return items;
}

/** Weekly digest, only when there is something to say, and never to people who have gone quiet for 45+ days. */
export async function scanDigests(deps: EngagementDeps): Promise<number> {
  if (!deps.enabled()) return 0;
  const now = deps.now();
  let queued = 0;
  let cursor: string | null = null;
  for (;;) {
    const users = await deps.repo.verifiedUsers("all", cursor, 200);
    if (!users.length) break;
    for (const user of users) {
      if (now.getTime() - user.createdAt.getTime() < 7 * DAY_MS) continue;
      const lastActive = user.lastActiveAt ?? user.createdAt;
      if (now.getTime() - lastActive.getTime() > 45 * DAY_MS) continue;
      const last = await deps.repo.lastSentOfKind(user.id, "digest");
      if (last && now.getTime() - last.getTime() < 7 * DAY_MS - 60 * 60 * 1000) continue;
      const items = await collectDigestItems(deps, user.id, now);
      if (!items.length) continue;
      const row = await deps.repo.enqueue({ userId: user.id, kind: "digest", dedupeKey: "digest:" + user.id + ":" + isoWeekKey(now), payload: { items }, now });
      if (row) queued += 1;
    }
    cursor = users[users.length - 1]!.id;
    if (users.length < 200) break;
  }
  return queued;
}

export async function queueWelcome(deps: EngagementDeps, userId: string): Promise<boolean> {
  if (!deps.enabled()) return false;
  const row = await deps.repo.enqueue({ userId, kind: "welcome", dedupeKey: "welcome:" + userId, payload: null, now: deps.now() });
  if (!row) return false;
  await flushPending(deps, 20);
  return true;
}

/**
 * Queues a "new version available" email for every verified user who allows product updates, then sends
 * what the cap and quiet hours allow right now. The rest goes out on later scheduler ticks (for up to 14 days).
 */
export async function announceUpdate(deps: EngagementDeps, input: { version: string; notes: string[]; url: string }) {
  if (!deps.enabled()) return { enabled: false as const, queued: 0, sent: 0 };
  const now = deps.now();
  let queued = 0;
  let cursor: string | null = null;
  for (;;) {
    const users = await deps.repo.verifiedUsers("essential", cursor, 200);
    if (!users.length) break;
    for (const user of users) {
      const row = await deps.repo.enqueue({
        userId: user.id,
        kind: "update",
        dedupeKey: "update:" + input.version + ":" + user.id,
        payload: { version: input.version, notes: input.notes.slice(0, 6), url: input.url },
        now,
      });
      if (row) queued += 1;
    }
    cursor = users[users.length - 1]!.id;
    if (users.length < 200) break;
  }
  const flushed = await flushPending(deps, 200);
  return { enabled: true as const, queued, sent: flushed.sent };
}

export async function engagementTick(deps: EngagementDeps, options: { scan: boolean }) {
  if (!deps.enabled()) return null;
  const queued = options.scan ? (await scanNudges(deps)) + (await scanDigests(deps)) : 0;
  const flushed = await flushPending(deps, 200);
  return { queued, ...flushed };
}
