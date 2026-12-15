import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { parseAdminIds } from "../usage-summary.js";
import {
  applySet, emptySet, envReleaseOverrides, isReleasePlatform, loadReleaseFile, parseReleaseSet,
  type AppReleaseSet, type ReleasePatch, type ReleasePlatform,
} from "../app-release.js";

export type ReleaseOverrideStore = {
  load: () => Promise<Partial<Record<ReleasePlatform, ReleasePatch>> | null>;
  save: (value: Partial<Record<ReleasePlatform, ReleasePatch>>) => Promise<void>;
  clear: () => Promise<void>;
};

const SETTING_KEY = "app-release";

/** Persisted in AppSetting (created by prisma db push on container start). Failures fall back to file/env. */
const prismaStore: ReleaseOverrideStore = {
  async load() {
    try {
      const { prisma } = await import("../db.js");
      const row = await prisma.appSetting.findUnique({ where: { key: SETTING_KEY } });
      if (!row) return null;
      return parseReleaseSet(JSON.parse(row.value), false).set;
    } catch {
      return null;
    }
  },
  async save(value) {
    const { prisma } = await import("../db.js");
    const text = JSON.stringify(value);
    await prisma.appSetting.upsert({ where: { key: SETTING_KEY }, create: { key: SETTING_KEY, value: text }, update: { value: text } });
  },
  async clear() {
    const { prisma } = await import("../db.js");
    await prisma.appSetting.deleteMany({ where: { key: SETTING_KEY } });
  },
};

export type AppReleaseRouteOptions = {
  requireUser?: typeof requireUser;
  adminIds?: Set<string>;
  store?: ReleaseOverrideStore;
  fileSet?: Partial<Record<ReleasePlatform, ReleasePatch>>;
  envVars?: Record<string, string | undefined>;
};

/**
 * TODO(update-email): when the mailer branch lands, call its
 * sendUpdateAnnouncement(version, notes, url) after a release is published
 * (from scripts/publish-release-notice.mjs or here when the admin sets a newer build).
 * Not wired here on purpose: email is owned by the mailer work.
 */
export async function appReleaseRoutes(app: FastifyInstance, opts: AppReleaseRouteOptions = {}) {
  const authenticate = opts.requireUser ?? requireUser;
  const admins = opts.adminIds ?? parseAdminIds(env.SOPHIA_ADMIN_USER_IDS);
  const store = opts.store ?? prismaStore;
  let fileSet = opts.fileSet;
  let filePath: string | null = null;
  if (!fileSet) {
    const loaded = loadReleaseFile(process.env.SOPHIA_APP_RELEASE_FILE || undefined);
    fileSet = loaded.set;
    filePath = loaded.path;
    if (!loaded.path) app.log.warn({ searched: loaded.searched }, "[app-release] app-release.json not found: /app/latest will report build 0");
    else if (loaded.error) app.log.warn({ path: loaded.path }, "[app-release] " + loaded.error);
    else app.log.info({ path: loaded.path, androidBuild: loaded.set.android?.build ?? null }, "[app-release] loaded release file");
  }
  const envSet = envReleaseOverrides(opts.envVars ?? process.env);

  async function current(): Promise<{ releases: AppReleaseSet; source: "file" | "admin" }> {
    const base = applySet(applySet(emptySet(), fileSet ?? {}), envSet);
    const override = await store.load();
    return override ? { releases: applySet(base, override), source: "admin" } : { releases: base, source: "file" };
  }

  app.get("/app/latest", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const query = request.query as { platform?: string };
    const platform = query.platform ?? "android";
    if (!isReleasePlatform(platform)) return reply.code(400).send({ error: "platform must be android or ios" });
    const { releases } = await current();
    reply.header("Cache-Control", "public, max-age=300");
    return { platform, ...releases[platform], platforms: releases };
  });

  async function admin(request: FastifyRequest, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) {
    const session = await authenticate(request, reply as never);
    if (!session) return null;
    if (!admins.has(session.sub)) {
      reply.code(404).send({ error: "Not found" });
      return null;
    }
    return session;
  }

  app.get("/admin/app-release", async (request, reply) => {
    if (!(await admin(request, reply))) return;
    const { releases, source } = await current();
    return { source, releases, override: await store.load(), file: opts.fileSet ? "injected" : filePath, envOverride: envSet };
  });

  /**
   * Body: { android: {...}, ios: {...} } or { platform?: "android"|"ios", version, build, notes, downloadUrl, minSupportedBuild, publishedAt }.
   * Fields are merged into the current admin override. { clear: true } removes the override (back to file/env).
   */
  app.post("/admin/app-release", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!(await admin(request, reply))) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (body.clear === true) {
      await store.clear();
      const { releases, source } = await current();
      return { ok: true, cleared: true, source, releases };
    }
    const parsed = parseReleaseSet(body, true);
    if (parsed.errors.length) return reply.code(400).send({ error: "Invalid release", details: parsed.errors });
    if (!Object.values(parsed.set).some((patch) => patch && Object.keys(patch).length)) {
      return reply.code(400).send({ error: "Nothing to update" });
    }
    const existing = (await store.load()) ?? {};
    const next: Partial<Record<ReleasePlatform, ReleasePatch>> = { ...existing };
    for (const platform of ["android", "ios"] as const) {
      if (parsed.set[platform]) next[platform] = { ...(existing[platform] ?? {}), ...parsed.set[platform] };
    }
    await store.save(next);
    const { releases, source } = await current();

    // TODO(update-email): announce to users by email here via the mailer's
    // sendUpdateAnnouncement(version, notes, url) once that branch is merged.

    return { ok: true, source, releases };
  });
}
