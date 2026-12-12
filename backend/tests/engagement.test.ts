import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MARKETING_GAP_MS,
  announceUpdate,
  engagementTick,
  flushPending,
  isQuietHours,
  levelAllows,
  makeUnsubscribeToken,
  missStage,
  queueWelcome,
  readUnsubscribeToken,
  scanDigests,
  scanNudges,
  type DigestSignalProvider,
  type EngagementDeps,
} from "../src/engagement.js";
import { MemoryMail, type SentMail } from "./helpers/memory-mail.js";

const DAY = 86_400_000;
const NOON = new Date("2026-12-12T12:00:00Z"); // 15:00 in Amman, 04:00 in LA
const SECRET = "k".repeat(40);

function setup(opts: { enabled?: boolean; signals?: DigestSignalProvider[] } = {}) {
  const repo = new MemoryMail();
  const clock = { now: new Date(NOON) };
  const sent: SentMail[] = [];
  const state = { enabled: opts.enabled ?? true, fail: false };
  const deps: EngagementDeps = {
    repo,
    now: () => clock.now,
    send: async (message) => {
      if (state.fail) return { ok: false, reason: "send_failed" };
      sent.push(message);
      return { ok: true };
    },
    enabled: () => state.enabled,
    appUrl: () => "https://app.example.com",
    apiOrigin: () => "https://api.example.com",
    secret: () => SECRET,
    signals: () => opts.signals ?? [],
    dailyLimit: () => 300,
  };
  const user = (id: string, extra: Record<string, unknown> = {}) =>
    repo.addUser({ id, username: id, email: id + "@example.com", emailVerifiedAt: new Date("2026-01-02T00:00:00Z"), timezone: "Asia/Amman", ...extra });
  return { repo, deps, sent, clock, state, user };
}

describe("preferences and quiet hours", () => {
  it("maps off < essential < all", () => {
    assert.equal(levelAllows("off", "welcome"), false);
    assert.equal(levelAllows("essential", "welcome"), true);
    assert.equal(levelAllows("essential", "update"), true);
    assert.equal(levelAllows("essential", "digest"), false);
    assert.equal(levelAllows("essential", "miss_7"), false);
    assert.equal(levelAllows("all", "miss_21"), true);
    assert.equal(levelAllows("garbage", "digest"), false);
  });

  it("is quiet from 21:00 to 08:00 in the user's own timezone", () => {
    assert.equal(isQuietHours(new Date("2026-12-12T12:00:00Z"), "Asia/Amman"), false); // 15:00
    assert.equal(isQuietHours(new Date("2026-12-12T19:00:00Z"), "Asia/Amman"), true); // 22:00
    assert.equal(isQuietHours(new Date("2026-12-12T04:00:00Z"), "Asia/Amman"), true); // 07:00
    assert.equal(isQuietHours(new Date("2026-12-12T05:00:00Z"), "Asia/Amman"), false); // 08:00
    assert.equal(isQuietHours(new Date("2026-12-12T12:00:00Z"), "America/Los_Angeles"), true); // 04:00
  });

  it("uses a narrow UTC window when the timezone is unknown or invalid", () => {
    assert.equal(isQuietHours(new Date("2026-12-12T12:00:00Z"), null), false);
    assert.equal(isQuietHours(new Date("2026-12-12T03:00:00Z"), null), true);
    assert.equal(isQuietHours(new Date("2026-12-12T12:00:00Z"), "Not/AZone"), false);
    assert.equal(isQuietHours(new Date("2026-12-12T18:00:00Z"), "Not/AZone"), true);
  });
});

describe("welcome", () => {
  it("sends right away to verified users with a one-click unsubscribe header", async () => {
    const { deps, user, sent } = setup();
    user("u1");
    assert.equal(await queueWelcome(deps, "u1"), true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, "u1@example.com");
    assert.match(sent[0]!.headers!["List-Unsubscribe"]!, /^<https:\/\/api\.example\.com\/email\/unsubscribe\?t=/);
    assert.equal(sent[0]!.headers!["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.match(sent[0]!.html, /Unsubscribe in one tap/);
    assert.match(sent[0]!.text, /Unsubscribe in one tap: https:\/\/api\.example\.com\/email\/unsubscribe/);
    assert.equal(await queueWelcome(deps, "u1"), false, "idempotent");
    assert.equal(sent.length, 1);
  });

  it("never sends when engagement is off, or to unverified or opted-out users", async () => {
    const off = setup({ enabled: false });
    off.user("u1");
    assert.equal(await queueWelcome(off.deps, "u1"), false);
    assert.equal(off.sent.length, 0);

    const { deps, user, sent, repo } = setup();
    user("u2", { emailVerifiedAt: null });
    user("u3", { emailPrefs: "off" });
    await queueWelcome(deps, "u2");
    await queueWelcome(deps, "u3");
    assert.equal(sent.length, 0);
    assert.deepEqual(repo.sends.map((row) => row.status), ["skipped", "skipped"]);
  });
});

describe("we miss you", () => {
  it("picks the stage by idle days and stops after 60", () => {
    assert.equal(missStage(3), null);
    assert.equal(missStage(7), 7);
    assert.equal(missStage(20.9), 7);
    assert.equal(missStage(21), 21);
    assert.equal(missStage(60), 21);
    assert.equal(missStage(61), null);
  });

  it("sends at 7 days, again at 21 days, and then never again", async () => {
    const { deps, user, sent, clock, repo } = setup();
    const lastActive = new Date(NOON.getTime() - 8 * DAY);
    user("u1", { lastActiveAt: lastActive });
    await engagementTick(deps, { scan: true });
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.subject, /misses you/);
    await engagementTick(deps, { scan: true });
    assert.equal(sent.length, 1, "no repeat of the 7-day email");

    clock.now = new Date(lastActive.getTime() + 22 * DAY);
    await engagementTick(deps, { scan: true });
    assert.equal(sent.length, 2);
    assert.match(sent[1]!.subject, /last hello/i);

    clock.now = new Date(lastActive.getTime() + 40 * DAY);
    await engagementTick(deps, { scan: true });
    clock.now = new Date(lastActive.getTime() + 90 * DAY);
    await engagementTick(deps, { scan: true });
    assert.equal(sent.length, 2, "then stop");
    assert.equal(repo.sends.filter((row) => row.kind.startsWith("miss")).length, 2);
  });

  it("leaves active users, unverified users and anyone below 'all' alone", async () => {
    const { deps, user, sent } = setup();
    const idle = new Date(NOON.getTime() - 10 * DAY);
    user("active", { lastActiveAt: new Date(NOON.getTime() - DAY) });
    user("unverified", { lastActiveAt: idle, emailVerifiedAt: null });
    user("essential", { lastActiveAt: idle, emailPrefs: "essential" });
    user("off", { lastActiveAt: idle, emailPrefs: "off" });
    assert.equal(await scanNudges(deps), 0);
    await flushPending(deps);
    assert.equal(sent.length, 0);
  });

  it("is idempotent across overlapping ticks", async () => {
    const { deps, user, repo } = setup();
    user("u1", { lastActiveAt: new Date(NOON.getTime() - 9 * DAY) });
    const [a, b] = await Promise.all([scanNudges(deps), scanNudges(deps)]);
    assert.equal(a + b, 1);
    assert.equal(repo.sends.length, 1);
  });
});

describe("frequency cap and quiet hours", () => {
  it("allows at most one marketing email per 3 days, deferring the rest", async () => {
    const { deps, user, sent, clock, repo } = setup();
    user("u1", { lastActiveAt: new Date(NOON.getTime() - 2 * DAY) });
    await announceUpdate(deps, { version: "1.0.0", notes: ["A"], url: "https://get.example.com" });
    assert.equal(sent.length, 1);
    await announceUpdate(deps, { version: "1.1.0", notes: ["B"], url: "https://get.example.com" });
    assert.equal(sent.length, 1, "second update is held back");
    assert.equal(repo.sends.filter((row) => row.status === "pending").length, 1);

    clock.now = new Date(NOON.getTime() + MARKETING_GAP_MS - 60_000);
    await flushPending(deps);
    assert.equal(sent.length, 1, "still inside the 3-day window");
    clock.now = new Date(NOON.getTime() + MARKETING_GAP_MS + 60_000);
    await flushPending(deps);
    assert.equal(sent.length, 2);
    assert.match(sent[1]!.subject, /1\.1\.0/);
  });

  it("does not let the welcome email be blocked, but counts it toward the cap", async () => {
    const { deps, user, sent } = setup();
    user("u1", { lastActiveAt: new Date(NOON.getTime() - 2 * DAY) });
    await queueWelcome(deps, "u1");
    await announceUpdate(deps, { version: "2.0.0", notes: [], url: "https://get.example.com" });
    assert.equal(sent.length, 1);
  });

  it("holds emails during quiet hours and sends them in the morning", async () => {
    const { deps, user, sent, clock } = setup();
    user("u1", { lastActiveAt: new Date(NOON.getTime() - DAY) });
    clock.now = new Date("2026-12-12T20:00:00Z"); // 23:00 in Amman
    await announceUpdate(deps, { version: "3.0.0", notes: [], url: "https://get.example.com" });
    assert.equal(sent.length, 0);
    clock.now = new Date("2026-12-13T06:00:00Z"); // 09:00 in Amman
    await flushPending(deps);
    assert.equal(sent.length, 1);
  });

  it("drops pending mail after 14 days, and respects a daily limit", async () => {
    const { deps, user, sent, clock, repo } = setup();
    user("u1");
    user("u2");
    clock.now = new Date("2026-12-12T20:00:00Z");
    await announceUpdate(deps, { version: "4.0.0", notes: [], url: "https://get.example.com" });
    clock.now = new Date("2026-12-30T12:00:00Z");
    await flushPending(deps);
    assert.equal(sent.length, 0);
    assert.ok(repo.sends.every((row) => row.status === "skipped"));

    const limited = setup();
    limited.user("a");
    limited.user("b");
    limited.deps.dailyLimit = () => 1;
    await announceUpdate(limited.deps, { version: "5.0.0", notes: [], url: "https://get.example.com" });
    assert.equal(limited.sent.length, 1);
  });

  it("retries a failed send up to 3 times, then gives up", async () => {
    const { deps, user, state, repo } = setup();
    user("u1");
    state.fail = true;
    await announceUpdate(deps, { version: "6.0.0", notes: [], url: "https://get.example.com" });
    await flushPending(deps);
    await flushPending(deps);
    await flushPending(deps);
    assert.equal(repo.sends[0]!.status, "failed");
    assert.equal(repo.sends[0]!.attempts, 3);
  });
});

describe("weekly digest", () => {
  const signals: DigestSignalProvider[] = [
    async (userId) => (userId === "busy" ? [{ count: 2, singular: "deal waiting", plural: "deals waiting" }, { count: 1, singular: "promise due", plural: "promises due" }] : [{ count: 0, singular: "deal waiting", plural: "deals waiting" }]),
  ];

  it("goes only to people with something waiting, with counts and no message content", async () => {
    const { deps, user, sent } = setup({ signals });
    const base = { lastActiveAt: new Date(NOON.getTime() - 2 * DAY), createdAt: new Date(NOON.getTime() - 30 * DAY) };
    user("busy", base);
    user("quiet", base);
    assert.equal(await scanDigests(deps), 1);
    await flushPending(deps);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, "busy@example.com");
    assert.match(sent[0]!.subject, /2 deals waiting, 1 promise due/);
    assert.match(sent[0]!.html, /2 deals waiting/);
    assert.match(sent[0]!.text, /- 1 promise due/);
  });

  it("is weekly, skips brand-new accounts and lets a broken signal fail alone", async () => {
    const broken: DigestSignalProvider = async () => { throw new Error("boom"); };
    const { deps, user, clock, sent } = setup({ signals: [broken, ...signals] });
    user("busy", { lastActiveAt: new Date(NOON.getTime() - DAY), createdAt: new Date(NOON.getTime() - 2 * DAY) });
    assert.equal(await scanDigests(deps), 0, "account younger than a week");
    clock.now = new Date(NOON.getTime() + 8 * DAY);
    deps.repo.getUser("busy").then((u) => u && (u.lastActiveAt = new Date(clock.now.getTime() - DAY)));
    assert.equal(await scanDigests(deps), 1);
    await flushPending(deps);
    assert.equal(sent.length, 1);
    clock.now = new Date(clock.now.getTime() + 2 * DAY);
    assert.equal(await scanDigests(deps), 0, "not again within the week");
  });
});

describe("update announcements", () => {
  it("reaches verified users who allow product updates, once per version", async () => {
    const { deps, user, sent } = setup();
    user("a", { emailPrefs: "all" });
    user("b", { emailPrefs: "essential" });
    user("c", { emailPrefs: "off" });
    user("d", { emailVerifiedAt: null });
    const first = await announceUpdate(deps, { version: "1.4.0", notes: ["Sealed bids", "Promise receipts"], url: "https://get.example.com/1.4.0" });
    assert.deepEqual(first, { enabled: true, queued: 2, sent: 2 });
    assert.deepEqual(sent.map((m) => m.to).sort(), ["a@example.com", "b@example.com"]);
    assert.match(sent[0]!.html, /Sealed bids/);
    assert.match(sent[0]!.html, /https:\/\/get\.example\.com\/1\.4\.0/);
    const again = await announceUpdate(deps, { version: "1.4.0", notes: [], url: "https://get.example.com/1.4.0" });
    assert.equal(again.enabled && again.queued, 0);
  });

  it("does nothing while the owner switch is off", async () => {
    const { deps, user, sent } = setup({ enabled: false });
    user("a");
    assert.deepEqual(await announceUpdate(deps, { version: "1.0.0", notes: [], url: "https://x.example" }), { enabled: false, queued: 0, sent: 0 });
    assert.equal(sent.length, 0);
  });
});

describe("unsubscribe tokens", () => {
  it("round-trips, and rejects tampering", () => {
    const token = makeUnsubscribeToken(SECRET, "user-123");
    assert.equal(readUnsubscribeToken(SECRET, token), "user-123");
    assert.equal(readUnsubscribeToken(SECRET, token.replace("user-123", "user-124")), null);
    assert.equal(readUnsubscribeToken("z".repeat(40), token), null);
    assert.equal(readUnsubscribeToken(SECRET, "nodot"), null);
    assert.equal(readUnsubscribeToken(SECRET, "user-123."), null);
  });
});
