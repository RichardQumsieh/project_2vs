import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";

const { listLibrary, getLibraryItem, setLibraryBookmark, deleteLibraryItem, importLocalSong, recordMediaInLibrary } =
  await import("../src/sophia-library.ts");
const { sophiaLibraryRoutes } = await import("../src/routes/sophia-library.ts");
const { listMedia } = await import("../src/sophia-media-service.ts");
const { MemoryMediaVault } = await import("../src/media-vault.ts");
const { encryptMemoryText } = await import("../src/sophia-memory.ts");
const { MemoryMediaStore } = await import("../src/sophia-media.ts");

type Row = Record<string, any>;
const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const HOUR = 3_600_000;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v === null) return row[k] === null || row[k] === undefined;
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const c = v as Row;
      if (c.in) return c.in.includes(row[k]);
      if (c.lt !== undefined) return row[k] < c.lt;
      if ("not" in c) return c.not === null ? row[k] !== null && row[k] !== undefined : row[k] !== c.not;
    }
    return row[k] === v;
  });
}

function table(rows: Row[], defaults: Row = {}) {
  return {
    rows,
    findFirst: async ({ where }: any) => rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where, take, select }: any = {}) => {
      let out = rows.filter((r) => matches(r, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      if (take) out = out.slice(0, take);
      if (select) return out.map((r) => Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])));
      return out.map((r) => ({ ...r }));
    },
    create: async ({ data }: any) => {
      const row = { bookmarked: false, createdAt: new Date(), ...defaults, ...data };
      rows.push(row);
      return { ...row };
    },
    upsert: async ({ where, create, update }: any) => {
      const key = where.groupId_slot;
      const found = rows.find((r) => r.groupId === key.groupId && r.slot === key.slot);
      if (found) { Object.assign(found, update); return { ...found }; }
      const row = { bookmarked: false, ...defaults, ...create };
      rows.push(row);
      return { ...row };
    },
    update: async ({ where, data }: any) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data);
      return { ...row };
    },
    updateMany: async ({ where, data }: any) => {
      let count = 0;
      for (const r of rows) if (matches(r, where)) { Object.assign(r, data); count += 1; }
      return { count };
    },
    deleteMany: async ({ where }: any) => {
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i]!, where)) { rows.splice(i, 1); count += 1; }
      return { count };
    },
  };
}

let seq = 0;
function artifact(partial: Row): Row {
  seq += 1;
  return {
    id: partial.id ?? "art-" + seq,
    userId: "u1",
    groupId: null,
    slot: null,
    title: null,
    filename: "file.bin",
    mimeType: "application/octet-stream",
    bytes: 10,
    objectKey: null,
    backend: "disk",
    metaJson: null,
    createdAt: new Date(Date.now() - seq * 1000),
    expiresAt: null,
    bookmarked: false,
    ...partial,
  };
}

function setup() {
  const artifacts = [
    artifact({ id: "deck-pptx", kind: "presentation", groupId: "doc_aaaaaaaa", slot: "pptx", title: "Petra Engineering", filename: "petra.pptx", metaJson: JSON.stringify({ language: "en" }) }),
    artifact({ id: "deck-pdf", kind: "presentation", groupId: "doc_aaaaaaaa", slot: "pdf", title: "Petra Engineering", filename: "petra.pdf", mimeType: "application/pdf" }),
    artifact({ id: "deck-img", kind: "doc_image", groupId: "doc_aaaaaaaa", slot: "img:slide-0", filename: "slide-0.png" }),
    artifact({ id: "doc-docx", kind: "document", groupId: "doc_bbbbbbbb", slot: "docx", title: "Water report", filename: "water.docx" }),
    artifact({ id: "song-1", kind: "music", groupId: "song_1", slot: "mp3", title: "Desert Dawn", filename: "desert-dawn.mp3", mimeType: "audio/mpeg", objectKey: "users/u1/music/song_1.mp3" }),
    artifact({ id: "other-user", userId: "u2", kind: "music", groupId: "song_x", slot: "mp3", title: "Not mine", filename: "x.mp3" }),
  ];
  const media = [
    {
      id: "media-img", userId: "u1", kind: "image", status: "ready", progress: 100,
      promptCiphertext: encryptMemoryText("Petra at sunrise", KEY), provider: "x", model: "m", providerRequestId: null,
      mime: "image/png", bytes: 4, durationSeconds: null, error: null, saved: false,
      expiresAt: new Date(Date.now() - HOUR), createdAt: new Date(Date.now() - 30 * HOUR), updatedAt: new Date(),
      savedObjectKey: "sophia-saved/u1/media-img", savedData: null, savedAt: null,
    },
    {
      id: "media-gone", userId: "u1", kind: "image", status: "ready", progress: 100,
      promptCiphertext: encryptMemoryText("No copy", KEY), provider: "x", model: "m", providerRequestId: null,
      mime: "image/png", bytes: 4, durationSeconds: null, error: null, saved: false,
      expiresAt: new Date(Date.now() - HOUR), createdAt: new Date(Date.now() - 30 * HOUR), updatedAt: new Date(),
      savedObjectKey: null, savedData: null, savedAt: null,
    },
  ];
  const videos = [
    {
      id: "lv-1", userId: "u1", status: "ready", promptCiphertext: encryptMemoryText("Siq flythrough", KEY),
      storageKey: "users/u1/videos/lv-1.mp4", storageBackend: "disk", mime: "video/mp4", bytes: 99n, actualSeconds: 60,
      createdAt: new Date(Date.now() - 2 * HOUR),
    },
  ];
  const db = {
    sophiaArtifact: table(artifacts),
    sophiaMedia: table(media),
    longVideoJob: table(videos),
  };
  const vault = new MemoryMediaVault();
  const deps = { db: db as any, vault: vault as any, memoryKey: KEY };
  return { db, deps, vault, artifacts, media };
}

describe("My files library", () => {
  it("lists decks, docs, music, older images and long videos, grouped per document", async () => {
    const { deps } = setup();
    const result = await listLibrary("u1", {}, deps);
    const titles = result.items.map((i) => i.title).sort();
    assert.deepEqual(titles, ["Desert Dawn", "Petra Engineering", "Petra at sunrise", "Siq flythrough", "Water report"]);
    const deck = result.items.find((i) => i.title === "Petra Engineering")!;
    assert.equal(deck.type, "decks");
    assert.deepEqual(deck.formats, ["pptx", "pdf"]);
    assert.equal(deck.hasPdf, true);
    assert.equal(deck.thumbnailUrl, "/sophia/docs/doc_aaaaaaaa/image/slide-0");
    assert.equal(result.counts.pdfs, 1);
    assert.equal(result.counts.images, 1);
    assert.equal(result.counts.videos, 1);
  });

  it("filters by type, pdf, search and bookmarks", async () => {
    const { deps } = setup();
    assert.deepEqual((await listLibrary("u1", { type: "music" }, deps)).items.map((i) => i.title), ["Desert Dawn"]);
    assert.deepEqual((await listLibrary("u1", { type: "pdfs" }, deps)).items.map((i) => i.title), ["Petra Engineering"]);
    assert.deepEqual((await listLibrary("u1", { q: "water" }, deps)).items.map((i) => i.title), ["Water report"]);
    await setLibraryBookmark("u1", "song-1", true, deps);
    assert.deepEqual((await listLibrary("u1", { bookmarked: true }, deps)).items.map((i) => i.title), ["Desert Dawn"]);
  });

  it("paginates with a cursor", async () => {
    const { deps } = setup();
    const first = await listLibrary("u1", { limit: 2 }, deps);
    assert.equal(first.items.length, 2);
    assert.ok(first.nextCursor);
    const second = await listLibrary("u1", { limit: 2, cursor: first.nextCursor! }, deps);
    const third = await listLibrary("u1", { limit: 2, cursor: second.nextCursor! }, deps);
    const ids = [...first.items, ...second.items, ...third.items].map((i) => i.id);
    assert.equal(new Set(ids).size, 5);
    assert.equal(third.nextCursor, null);
  });

  it("bookmarks a whole document group and never exposes another user's files", async () => {
    const { deps, artifacts } = setup();
    const marked = await setLibraryBookmark("u1", "deck-pdf", undefined, deps);
    assert.equal(marked?.bookmarked, true);
    assert.equal(artifacts.find((a) => a.id === "deck-pptx")!.bookmarked, true);
    assert.equal(await setLibraryBookmark("u2", "song-1", true, deps), null);
    assert.equal(await getLibraryItem("u2", "song-1", deps), null);
    assert.equal(await deleteLibraryItem("u2", "song-1", deps), false);
  });

  it("returns detail with file links", async () => {
    const { deps } = setup();
    const detail = await getLibraryItem("u1", "deck-pptx", deps);
    assert.deepEqual(detail?.files.map((f) => f.url), ["/sophia/docs/doc_aaaaaaaa/file/pptx", "/sophia/docs/doc_aaaaaaaa/file/pdf"]);
    const song = await getLibraryItem("u1", "song-1", deps);
    assert.equal(song?.files[0]?.url, "/sophia/library/song-1/file");
  });

  it("deletes a generated image together with its media row", async () => {
    const { deps, db } = setup();
    await listLibrary("u1", {}, deps);
    const image = db.sophiaArtifact.rows.find((a: Row) => a.groupId === "media-img")!;
    assert.equal(await deleteLibraryItem("u1", image.id, deps), true);
    assert.equal(db.sophiaMedia.rows.some((m: Row) => m.id === "media-img"), false);
    const again = await listLibrary("u1", { type: "images" }, deps);
    assert.equal(again.items.length, 0);
  });

  it("imports a phone-only song once", async () => {
    const { deps } = setup();
    const first = await importLocalSong("u1", { localId: "song-abc", title: "Old song", mimeType: "audio/mpeg", bytes: new Uint8Array([1, 2]), favorite: true }, deps);
    const second = await importLocalSong("u1", { localId: "song-abc", title: "Old song", mimeType: "audio/mpeg", bytes: new Uint8Array([1, 2]) }, deps);
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(first.id, second.id);
    const music = await listLibrary("u1", { type: "music", bookmarked: true }, deps);
    assert.deepEqual(music.items.map((i) => i.title), ["Old song"]);
  });

  it("records a finished image with its prompt as the title", async () => {
    const { deps, db } = setup();
    await recordMediaInLibrary({ ...db.sophiaMedia.rows[0], id: "media-new", savedObjectKey: null }, deps);
    const row = db.sophiaArtifact.rows.find((a: Row) => a.groupId === "media-new")!;
    assert.equal(row.title, "Petra at sunrise");
    assert.equal(row.kind, "image");
  });

  it("serves routes per user and rejects anonymous calls", async () => {
    const { deps } = setup();
    let user: string | null = "u1";
    const app = Fastify();
    await app.register(sophiaLibraryRoutes, {
      deps,
      requireUser: async (_req: any, reply: any) => {
        if (!user) { reply.code(401).send({ error: "Sign in." }); return null; }
        return { sub: user } as never;
      },
    });
    const list = await app.inject({ method: "GET", url: "/sophia/library?type=docs" });
    assert.equal(list.statusCode, 200);
    assert.deepEqual(list.json().items.map((i: any) => i.title), ["Water report"]);
    const star = await app.inject({ method: "POST", url: "/sophia/library/song-1/bookmark", payload: { bookmarked: true } });
    assert.equal(star.json().bookmarked, true);
    user = "u2";
    assert.equal((await app.inject({ method: "GET", url: "/sophia/library/song-1" })).statusCode, 404);
    assert.equal((await app.inject({ method: "DELETE", url: "/sophia/library/song-1" })).statusCode, 404);
    user = null;
    assert.equal((await app.inject({ method: "GET", url: "/sophia/library" })).statusCode, 401);
    await app.close();
  });
});

describe("expired generated media with a lasting copy", () => {
  it("keeps expired unsaved media that has a cloud copy and drops media without one", async () => {
    const { deps, db } = setup();
    const store = new MemoryMediaStore();
    const mediaDeps = { db, store, provider: null, key: KEY, buckets: new Map() } as any;
    const views = await listMedia(mediaDeps, "u1");
    assert.deepEqual(views.map((v) => v.id), ["media-img"]);
  });
});
