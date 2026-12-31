import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";

// Provide safe test defaults before importing routes that validate env.
process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.JWT_SECRET ??= "a".repeat(48);
process.env.TOTP_ENCRYPTION_KEY ??= "b".repeat(64);
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

import { buildAssistMessages, readAssistReply, screenAssistRequest } from "../src/chat-assist.js";
import { CLOUD_SOPHIA_CONSENT_VERSION, CLOUD_SOPHIA_PURPOSE } from "../src/cloud-sophia-policy.js";
import { buildSearchSnippet, matchesSearchTokens, normalizeSearchText, tokenizeSearchQuery } from "../src/sophia-search-text.js";
import type { UsageLedgerStore } from "../src/usage-ledger.js";

test("sophia-search-text normalizes Arabic diacritics/variants and Latin accents", () => {
  assert.equal(normalizeSearchText("أَهْلاً بِالإِسْكَنْدَرِيَّةِ"), "اهلا بالاسكندريه");
  const tokens = tokenizeSearchQuery("اهلا الاسكندرية");
  assert.equal(matchesSearchTokens("أهلاً بكم في الإسكندرية الجميلة", tokens), true);
  assert.ok(buildSearchSnippet("أهلاً بكم في الإسكندرية الجميلة", "الاسكندرية", 50).includes("الإسكندرية"));
});

test("chat-assist brief screens, builds prompt, and rejects invalid/empty output with no fallback", () => {
  const screened = screenAssistRequest({
    task: "brief",
    language: "en",
    chat: "Family group",
    rangeLabel: "Today",
    lines: [
      { from: "Mom", text: "Dinner at 7 PM?", at: "2027-01-01 10:00" },
      { from: "me", text: "Count me in!", at: "2027-01-01 10:05" },
    ],
  });
  assert.equal(screened.ok, true);
  if (!screened.ok) return;
  const prompt = buildAssistMessages(screened.request);
  assert.ok(prompt.system.includes("Family group"));
  assert.ok(prompt.user.includes("[2027-01-01 10:00] Mom: Dinner at 7 PM?"));

  assert.equal(readAssistReply("brief", "not json"), null);
  assert.equal(readAssistReply("brief", "{}"), null);

  const parsed = readAssistReply(
    "brief",
    JSON.stringify({
      headline: "Family agreed on dinner at 7 PM.",
      period: "Jan 1",
      keyPoints: ["Mom proposed dinner at 7 PM."],
      decisions: ["Dinner set for 7 PM."],
      openQuestions: [],
      forYou: ["You confirmed attendance."],
    }),
  );
  assert.equal(parsed?.headline, "Family agreed on dinner at 7 PM.");
  assert.deepEqual(parsed?.decisions, ["Dinner set for 7 PM."]);
});

test("POST /sophia/chat/assist charges credits only on success and refunds to 0 on error", async () => {
  const { chatAssistRoutes } = await import("../src/routes/chat-assist.js");
  const settledCalls: Array<Record<string, unknown>> = [];
  const fakeLedger = {
    reserve: async () => ({ ok: true, reservation: { id: "res-1" } }),
    settle: async (input: Record<string, unknown>) => { settledCalls.push(input); },
  } as unknown as UsageLedgerStore;
  const consent = {
    userId: "u1",
    versionId: CLOUD_SOPHIA_CONSENT_VERSION,
    purposeText: CLOUD_SOPHIA_PURPOSE,
    grantedAt: new Date(),
    revokedAt: null,
  };

  // Success -> settled
  const appOk = Fastify();
  await chatAssistRoutes(appOk, {
    requireUser: async () => ({ sub: "u1" }),
    loadConsent: async () => consent,
    ledger: fakeLedger,
    complete: async () =>
      JSON.stringify({
        headline: "Quick sync on launch.",
        period: "Today",
        keyPoints: ["Launch is tomorrow."],
        decisions: ["Ship Build 79."],
        openQuestions: [],
        forYou: [],
      }),
  });
  const okRes = await appOk.inject({
    method: "POST",
    url: "/sophia/chat/assist",
    payload: {
      task: "brief",
      language: "en",
      chat: "Team",
      lines: [{ from: "Ada", text: "Let's ship Build 79 tomorrow." }],
    },
  });
  assert.equal(okRes.statusCode, 200);
  assert.equal(settledCalls.length, 1);
  assert.equal(settledCalls[0]?.status, "settled");

  // Failure -> refunded with 0 credits
  settledCalls.length = 0;
  const appFail = Fastify();
  await chatAssistRoutes(appFail, {
    requireUser: async () => ({ sub: "u1" }),
    loadConsent: async () => consent,
    ledger: fakeLedger,
    complete: async () => { throw new Error("provider down"); },
  });
  const failRes = await appFail.inject({
    method: "POST",
    url: "/sophia/chat/assist",
    payload: {
      task: "brief",
      language: "en",
      chat: "Team",
      lines: [{ from: "Ada", text: "Let's ship Build 79 tomorrow." }],
    },
  });
  assert.equal(failRes.statusCode, 502);
  assert.equal(settledCalls.length, 1);
  assert.equal(settledCalls[0]?.status, "refunded");
  assert.equal(settledCalls[0]?.actualCredits, 0);
});
