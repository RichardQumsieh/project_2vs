import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { usageDay } from "../usage-meter.js";
import { parseAdminIds, rankUsers, shiftDay, summarizeUsage, type UsageRow } from "../usage-summary.js";
import { getUsageMeterView, PrismaUsageLedgerStore, type UsageLedgerStore } from "../usage-ledger.js";

export type UsageRouteOptions = {
  requireUser?: typeof requireUser;
  adminIds?: Set<string>;
  now?: () => Date;
  loadRows?: (filter: { userId?: string; sinceDay: string }) => Promise<UsageRow[]>;
  loadUsernames?: (ids: string[]) => Promise<Map<string, string>>;
  ledger?: UsageLedgerStore;
};

async function prismaRows(filter: { userId?: string; sinceDay: string }): Promise<UsageRow[]> {
  const { prisma } = await import("../db.js");
  const rows = await prisma.usageDaily.findMany({
    where: { ...(filter.userId ? { userId: filter.userId } : {}), day: { gte: filter.sinceDay } },
    select: { userId: true, day: true, feature: true, kind: true, calls: true, inputTokens: true, outputTokens: true, estimatedCalls: true, bytes: true },
    take: 50_000,
  });
  return rows.map((row) => ({ ...row, bytes: Number(row.bytes) }));
}

async function prismaUsernames(ids: string[]) {
  const { prisma } = await import("../db.js");
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } });
  return new Map(users.map((user) => [user.id, user.username] as [string, string]));
}

/** Usage status (informational, before billing): your own totals, and an owner-only view of everyone. */
export async function usageRoutes(app: FastifyInstance, opts: UsageRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const admins = opts.adminIds ?? parseAdminIds(env.SOPHIA_ADMIN_USER_IDS);
  const now = opts.now ?? (() => new Date());
  const loadRows = opts.loadRows ?? prismaRows;
  const loadUsernames = opts.loadUsernames ?? prismaUsernames;

  app.get("/usage/meter", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const ledger = opts.ledger ?? new PrismaUsageLedgerStore((await import("../db.js")).prisma);
    return getUsageMeterView(ledger, session.sub, now());
  });

  app.get("/usage/me", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const today = usageDay(now());
    const rows = await loadRows({ userId: session.sub, sinceDay: shiftDay(today, 29) });
    return { userId: session.sub, admin: admins.has(session.sub), asOf: today, ...summarizeUsage(rows, today) };
  });

  app.get("/admin/usage", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    if (!admins.has(session.sub)) return reply.code(404).send({ error: "Not found" });
    const today = usageDay(now());
    const rows = await loadRows({ sinceDay: shiftDay(today, 29) });
    const names = await loadUsernames([...new Set(rows.map((row) => row.userId))]);
    return { asOf: today, users: rankUsers(rows, names, today) };
  });

  app.get("/admin/usage/:userId", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    if (!admins.has(session.sub)) return reply.code(404).send({ error: "Not found" });
    const { userId } = request.params as { userId: string };
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(userId)) return reply.code(400).send({ error: "Invalid user" });
    const today = usageDay(now());
    const rows = await loadRows({ userId, sinceDay: shiftDay(today, 29) });
    const names = await loadUsernames([userId]);
    return { userId, username: names.get(userId) ?? null, asOf: today, ...summarizeUsage(rows, today) };
  });
}
