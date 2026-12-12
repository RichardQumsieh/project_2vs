import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import Fastify from "fastify";
import {
  applySet, compareVersions, emptySet, envReleaseOverrides, loadReleaseFile, parseReleaseSet,
  type ReleasePatch, type ReleasePlatform,
} from "../src/app-release.js";


process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { appReleaseRoutes } = await import("../src/routes/app-release.js");
type ReleaseOverrideStore = import("../src/routes/app-release.js").ReleaseOverrideStore;

function memoryStore(): ReleaseOverrideStore & { value: Partial<Record<ReleasePlatform, ReleasePatch>> | null } {
  const store = {
    value: null as Partial<Record<ReleasePlatform, ReleasePatch>> | null,
    async load() { return store.value; },
    async save(value: Partial<Record<ReleasePlatform, ReleasePatch>>) { store.value = value; },
    async clear() { store.value = null; },
  };
  return store;
}

const fileSet = {
  android: { version: "1.0.0", build: 44, notes: ["Photo editor"], downloadUrl: "https://example.com/a.apk", minSupportedBuild: 40, publishedAt: "2026-12-10T00:00:00.000Z" },
};

async function server(opts: { admins?: string[]; store?: ReleaseOverrideStore; envVars?: Record<string, string | undefined> } = {}) {
  const app = Fastify();
  const requireUser = (async (request: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
    const sub = request.headers["x-test-user"];
    if (typeof sub !== "string") { reply.code(401).send({ error: "Unauthorized" }); return null; }
    return { sub };
  }) as never;
  await app.register(appReleaseRoutes, { requireUser, adminIds: new Set(opts.admins ?? ["admin-1"]), store: opts.store ?? memoryStore(), fileSet, envVars: opts.envVars ?? {} });
  return app;
}

describe("version comparison", () => {
  it("compares numerically, not as text", () => {
    assert.ok(compareVersions("1.2.10", "1.2.9") > 0);
    assert.ok(compareVersions("1.10.0", "1.9.9") > 0);
    assert.ok(compareVersions("2.0", "1.99.99") > 0);
    assert.equal(compareVersions("1.0.0", "1.0"), 0);
    assert.equal(compareVersions("v1.2.3", "1.2.3"), 0);
    assert.ok(compareVersions("1.0.0", "1.0.1") < 0);
  });
});

describe("release parsing", () => {
  it("reads keyed and flat shapes and rejects bad fields when strict", () => {
    const keyed = parseReleaseSet({ android: { build: "45", notes: "- One\n- Two" } }, true);
    assert.deepEqual(keyed.set.android, { build: 45, notes: ["One", "Two"] });
    const flat = parseReleaseSet({ platform: "ios", build: 3 }, true);
    assert.deepEqual(flat.set, { ios: { build: 3 } });
    const both = parseReleaseSet({ build: 7 }, true);
    assert.deepEqual(Object.keys(both.set).sort(), ["android", "ios"]);
    assert.ok(parseReleaseSet({ android: { downloadUrl: "http://insecure" } }, true).errors.length);
    assert.ok(parseReleaseSet({ android: { build: -1 } }, true).errors.length);
    assert.ok(parseReleaseSet({ android: { version: "soon" } }, true).errors.length);
  });

  it("applies env overrides per platform", () => {
    const set = envReleaseOverrides({ SOPHIA_APP_RELEASE_BUILD: "50", SOPHIA_APP_RELEASE_ANDROID_NOTES: "A|B", SOPHIA_APP_RELEASE_IOS_BUILD: "2" });
    const merged = applySet(applySet(emptySet(), fileSet), set);
    assert.equal(merged.android.build, 50);
    assert.deepEqual(merged.android.notes, ["A", "B"]);
    assert.equal(merged.ios.build, 2);
  });

  it("loads the committed app-release.json", () => {
    const loaded = loadReleaseFile();
    assert.ok(loaded.path, "app-release.json should be found");
    assert.equal(loaded.error, undefined);
    assert.ok(loaded.set.android);
    const dir = mkdtempSync(join(tmpdir(), "rel-"));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{nope");
    assert.ok(loadReleaseFile(bad).error);
  });
});

describe("GET /app/latest", () => {
  it("is public and returns the release for a platform", async () => {
    const app = await server();
    const res = await app.inject({ url: "/app/latest" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.platform, "android");
    assert.equal(body.build, 44);
    assert.equal(body.version, "1.0.0");
    assert.deepEqual(body.notes, ["Photo editor"]);
    assert.equal(body.downloadUrl, "https://example.com/a.apk");
    assert.equal(body.minSupportedBuild, 40);
    assert.equal(body.publishedAt, "2026-12-10T00:00:00.000Z");
    const ios = await app.inject({ url: "/app/latest?platform=ios" });
    assert.equal(ios.json().build, 0);
    assert.equal((await app.inject({ url: "/app/latest?platform=windows" })).statusCode, 400);
    await app.close();
  });
});

describe("POST /admin/app-release", () => {
  it("is admin only", async () => {
    const app = await server();
    assert.equal((await app.inject({ method: "POST", url: "/admin/app-release", payload: { build: 45 } })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: "/admin/app-release", payload: { build: 45 }, headers: { "x-test-user": "member" } })).statusCode, 404);
    assert.equal((await app.inject({ url: "/admin/app-release", headers: { "x-test-user": "member" } })).statusCode, 404);
    const none = await server({ admins: [] });
    assert.equal((await none.inject({ method: "POST", url: "/admin/app-release", payload: { build: 45 }, headers: { "x-test-user": "admin-1" } })).statusCode, 404);
    await app.close();
    await none.close();
  });

  it("persists an override that wins over the file, merges, and can be cleared", async () => {
    const store = memoryStore();
    const app = await server({ store });
    const headers = { "x-test-user": "admin-1" };
    const set = await app.inject({ method: "POST", url: "/admin/app-release", payload: { platform: "android", build: 45, notes: ["New"] }, headers });
    assert.equal(set.statusCode, 200);
    let latest = (await app.inject({ url: "/app/latest" })).json();
    assert.equal(latest.build, 45);
    assert.deepEqual(latest.notes, ["New"]);
    assert.equal(latest.downloadUrl, "https://example.com/a.apk");
    await app.inject({ method: "POST", url: "/admin/app-release", payload: { android: { minSupportedBuild: 44 } }, headers });
    latest = (await app.inject({ url: "/app/latest" })).json();
    assert.equal(latest.build, 45);
    assert.equal(latest.minSupportedBuild, 44);
    assert.equal((await app.inject({ method: "POST", url: "/admin/app-release", payload: { build: "x" }, headers })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: "/admin/app-release", payload: {}, headers })).statusCode, 400);
    const cleared = await app.inject({ method: "POST", url: "/admin/app-release", payload: { clear: true }, headers });
    assert.equal(cleared.json().cleared, true);
    assert.equal((await app.inject({ url: "/app/latest" })).json().build, 44);
    await app.close();
  });
});
