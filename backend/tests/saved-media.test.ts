import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
const { encryptMemoryText } = await import("../src/sophia-memory.ts");
const { MemoryMediaStore } = await import("../src/sophia-media.ts");
const { listMedia, listSavedMedia, readMediaBytes, saveMedia, sweepMedia } = await import("../src/sophia-media-service.ts");
const { SAVED_FOREVER } = await import("../src/saved-media-archive.ts");
type MediaDeps = import("../src/sophia-media-service.ts").MediaDeps;
type SavedArchive = import("../src/saved-media-archive.ts").SavedArchive;

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const USER = "user-1";
const HOUR = 3_600_000;
const ID = "11111111-1111-4111-8111-111111111111";

function fakeTable(rows: Record<string, unknown>[]) {
  const match = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === "object" && !(v instanceof Date)) {
        const cond = v as { lt?: Date; in?: unknown[] };
        if (cond.lt !== undefined) return (row[k] as Date).getTime() < cond.lt.getTime();
        if (cond.in) return cond.in.includes(row[k]);
      }
      return row[k] === v;
    });
  return {
    rows,
    findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => match(r, where)) ?? null,
    findMany: async ({ where, take }: { where?: Record<string, unknown>; take?: number } = {}) => {
      const out = rows.filter((r) => match(r, where)).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
      return take ? out.slice(0, take) : out;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data, { updatedAt: new Date() });
      return { ...row };
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (match(rows[i]!, where)) { rows.splice(i, 1); count += 1; }
      return { count };
    },
  };
}

function memoryArchive(remote = true) {
  const objects = new Map<string, Uint8Array>();
  const archive: SavedArchive & { objects: Map<string, Uint8Array>; fail: boolean } = {
    objects,
    fail: false,
    remote,
    async put(key, bytes) { if (archive.fail) throw new Error("b2 down"); objects.set(key, bytes); },
    async get(key) { return objects.get(key) ?? null; },
    async delete(key) { objects.delete(key); },
  };
  return archive;
}

function setup(options: { remote?: boolean; saved?: boolean; expiresAt?: Date } = {}) {
  const now = Date.now();
  const row = {
    id: ID, userId: USER, kind: "video", status: "ready", progress: 100,
    promptCiphertext: encryptMemoryText("Petra at sunset", KEY), provider: "xai", model: "m", providerRequestId: null,
    mime: "video/mp4", bytes: 4, durationSeconds: 10, error: null, saved: options.saved ?? false,
    expiresAt: options.expiresAt ?? new Date(now + 24 * HOUR), createdAt: new Date(now), updatedAt: new Date(now),
    savedObjectKey: null, savedData: null, savedAt: null,
  };
  const table = fakeTable([row]);
  const store = new MemoryMediaStore();
  void store.put(ID, new Uint8Array([1, 2, 3, 4]));
  const archive = memoryArchive(options.remote ?? true);
  const deps = { db: { sophiaMedia: table }, store, provider: null, key: KEY, buckets: new Map(), archive } as unknown as MediaDeps;
  return { deps, table, store, archive, row };
}

describe("saved Sophia media is durable", () => {
  it("copies a saved item to B2 and never expires it", async () => {
    const { deps, archive, row } = setup();
    const view = await saveMedia(deps, USER, ID, true);
    assert.equal(view?.saved, true);
    assert.equal(view?.durable, true);
    assert.equal(row.savedObjectKey, "sophia-saved/user-1/" + ID);
    assert.equal(archive.objects.size, 1);
    assert.equal(row.savedData, null);
    assert.equal(row.expiresAt.getTime(), SAVED_FOREVER.getTime());
  });

  it("keeps the bytes in the database when B2 isn't configured", async () => {
    const { deps, row } = setup({ remote: false });
    await saveMedia(deps, USER, ID, true);
    assert.equal(row.savedObjectKey, null);
    assert.deepEqual([...new Uint8Array(row.savedData as Uint8Array)], [1, 2, 3, 4]);
  });

  it("falls back to the database when the B2 upload fails", async () => {
    const { deps, row, archive } = setup();
    archive.fail = true;
    await saveMedia(deps, USER, ID, true);
    assert.equal(row.saved, true);
    assert.ok(row.savedData);
  });

  it("still serves a saved file after the temporary disk is wiped by a redeploy", async () => {
    const { deps, store } = setup();
    await saveMedia(deps, USER, ID, true);
    await store.delete(ID);
    const bytes = await readMediaBytes(deps, (await deps.db.sophiaMedia.findFirst({ where: { id: ID } })) as never);
    assert.deepEqual([...(bytes ?? [])], [1, 2, 3, 4]);
  });

  it("listing never deletes saved items, even past their old 30-day expiry", async () => {
    const { deps, table } = setup({ saved: true, expiresAt: new Date(Date.now() - HOUR) });
    const list = await listMedia(deps, USER);
    assert.equal(list.length, 1);
    assert.equal(table.rows.length, 1);
    const saved = await listSavedMedia(deps, USER);
    assert.equal(saved.length, 1);
    assert.equal((table.rows[0]!.expiresAt as Date).getTime(), SAVED_FOREVER.getTime());
    assert.equal(table.rows[0]!.savedObjectKey, "sophia-saved/user-1/" + ID, "older saved items are promoted");
  });

  it("the sweep skips saved files", async () => {
    const { deps, store } = setup();
    await saveMedia(deps, USER, ID, true);
    let kept: ReadonlySet<string> | undefined;
    store.sweep = async (_age: number, keep?: ReadonlySet<string>) => { kept = keep; return 0; };
    await sweepMedia(deps, 1);
    assert.ok(kept?.has(ID));
  });

  it("unsave restores normal expiry, removes the durable copy and puts the file back on disk", async () => {
    const { deps, store, archive, row } = setup();
    await saveMedia(deps, USER, ID, true);
    await store.delete(ID);
    const before = Date.now();
    const view = await saveMedia(deps, USER, ID, false);
    assert.equal(view?.saved, false);
    assert.equal(archive.objects.size, 0);
    assert.equal(row.savedObjectKey, null);
    assert.ok(row.expiresAt.getTime() >= before + 23 * HOUR && row.expiresAt.getTime() <= before + 25 * HOUR);
    assert.deepEqual([...((await store.get(ID)) ?? [])], [1, 2, 3, 4]);
  });

  it("refuses to save a file that is already gone", async () => {
    const { deps, store } = setup();
    await store.delete(ID);
    await assert.rejects(() => saveMedia(deps, USER, ID, true));
  });
});

describe("saved media routes", () => {
  it("serves saved files from the durable copy and lists them with ?saved=1", async () => {
    const { sophiaChatRoutes } = await import("../src/routes/sophia-chat.ts");
    const { deps, store, table, archive } = setup();
    const app = Fastify({ logger: false });
    await app.register(sophiaChatRoutes, {
      requireUser: async () => ({ sub: USER, username: "r", sessionId: "s", expiresAt: new Date(Date.now() + 60_000) }) as never,
      db: deps.db as never,
      mediaProvider: null,
      mediaStore: store,
      savedArchive: archive,
      encryptionKey: KEY,
    });
    const save = await app.inject({ method: "POST", url: "/sophia/media/" + ID + "/save", payload: { saved: true } });
    assert.equal(save.statusCode, 200, save.body);
    await store.delete(ID);
    table.rows[0]!.expiresAt = new Date(Date.now() - HOUR);
    const file = await app.inject({ method: "GET", url: "/sophia/media/" + ID + "/file" });
    assert.equal(file.statusCode, 200, file.body);
    assert.deepEqual([...file.rawPayload], [1, 2, 3, 4]);
    const list = await app.inject({ method: "GET", url: "/sophia/media?saved=1" });
    assert.equal(list.statusCode, 200);
    assert.equal(list.json().media.length, 1);
    assert.equal(list.json().media[0].saved, true);
    await app.close();
  });
});
