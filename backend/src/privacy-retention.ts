import { prisma } from "./db.js";

/**
 * Scheduled retention cleanup for data that is no longer needed.
 * Periods are stated in the privacy policy (section 7) and docs/privacy/ropa.md.
 */
export const RETENTION = {
  /** Expired or revoked sessions, tokens, trusted browsers and email codes are removed this long after they expire. */
  expiredTokenGraceDays: 7,
  accountActivityMonths: 12,
  /** Closed safety/content reports. ContentReport has no resolution timestamp, so the clock starts at filing. */
  closedReportMonths: 12,
  emailSendDays: 90,
  /** Listen-together chat is stored in plaintext on the server and only needed during a session. */
  listenTogetherDays: 30,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(now: Date, days: number) {
  return new Date(now.getTime() - days * DAY_MS);
}

function monthsAgo(now: Date, months: number) {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

export type RetentionResult = Record<string, number>;

type RetentionDb = typeof prisma;

export async function runPrivacyRetention(options: { db?: RetentionDb; now?: Date } = {}): Promise<RetentionResult> {
  const db = options.db ?? prisma;
  const now = options.now ?? new Date();
  const tokenCutoff = daysAgo(now, RETENTION.expiredTokenGraceDays);
  const result: RetentionResult = {};

  const run = async (name: string, fn: () => Promise<{ count: number }>) => {
    try {
      result[name] = (await fn()).count;
    } catch {
      // Table missing (schema not pushed yet) or transient DB error: try again next run.
      result[name] = 0;
    }
  };

  await run("authSessions", () =>
    db.authSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: tokenCutoff } }, { revokedAt: { lt: tokenCutoff } }] },
    }),
  );
  await run("authTokens", () =>
    db.authToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: tokenCutoff } }, { consumedAt: { lt: tokenCutoff } }] },
    }),
  );
  await run("trustedBrowsers", () => db.trustedBrowser.deleteMany({ where: { expiresAt: { lt: tokenCutoff } } }));
  await run("emailChallenges", () =>
    db.emailChallenge.deleteMany({
      where: { OR: [{ expiresAt: { lt: tokenCutoff } }, { consumedAt: { lt: tokenCutoff } }] },
    }),
  );
  await run("accountActivity", () =>
    db.accountActivityEvent.deleteMany({ where: { occurredAt: { lt: monthsAgo(now, RETENTION.accountActivityMonths) } } }),
  );
  await run("closedReports", () =>
    db.contentReport.deleteMany({
      where: {
        status: { in: ["reviewed", "actioned", "dismissed"] },
        createdAt: { lt: monthsAgo(now, RETENTION.closedReportMonths) },
      },
    }),
  );
  await run("emailSends", () =>
    db.emailSend.deleteMany({ where: { createdAt: { lt: daysAgo(now, RETENTION.emailSendDays) } } }),
  );
  await run("listenTogetherMessages", () =>
    db.listenTogetherMessage.deleteMany({ where: { createdAt: { lt: daysAgo(now, RETENTION.listenTogetherDays) } } }),
  );

  return result;
}

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function startPrivacyRetention(log?: (fields: RetentionResult) => void) {
  const tick = () => {
    void runPrivacyRetention()
      .then((fields) => {
        if (log && Object.values(fields).some((n) => n > 0)) log(fields);
      })
      .catch(() => undefined);
  };
  const first = setTimeout(tick, 60_000);
  first.unref?.();
  const timer = setInterval(tick, RETENTION_INTERVAL_MS);
  timer.unref?.();
  return timer;
}
