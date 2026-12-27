/**
 * "My files": one cloud library of everything Sophia generated for a person.
 *
 * Sources, all stored as SophiaArtifact rows:
 *  - presentations and documents (one entry per doc group; pptx/docx/pdf are its formats)
 *  - generated music (audio kept in the vault)
 *  - generated images and videos (SophiaMedia), and long videos (LongVideoJob vault outputs)
 *
 * Images, videos and long videos are mirrored into SophiaArtifact when they finish, and any
 * older ones still on the server are mirrored lazily when the library is listed, so files made
 * before this library existed show up too. Entries never expire from the library while a copy
 * of the file exists.
 */

import { randomUUID } from "node:crypto";
import { prisma } from "./db.js";
import { createLiveMediaVault, type MediaVault } from "./media-vault.js";
import { decryptMemoryText } from "./sophia-memory.js";

export type LibraryType = "all" | "decks" | "docs" | "pdfs" | "images" | "videos" | "music";

export type LibraryFile = {
  format: string;
  filename: string;
  mimeType: string;
  bytes: number;
  /** Authenticated API path that streams the bytes. */
  url: string;
  /** Fresh signed cloud URL when the file lives in S3/B2. */
  signedUrl: string | null;
};

export type LibraryItem = {
  id: string;
  type: Exclude<LibraryType, "all" | "pdfs">;
  kind: string;
  title: string;
  bookmarked: boolean;
  createdAt: string;
  bytes: number;
  mimeType: string;
  filename: string;
  formats: string[];
  hasPdf: boolean;
  thumbnailUrl: string | null;
  fileUrl: string;
  sourceId: string | null;
  docId: string | null;
  language: "en" | "ar" | null;
};

export type LibraryDetail = LibraryItem & {
  files: LibraryFile[];
  signedUrl: string | null;
  prompt: string | null;
};

type ArtifactRow = {
  id: string;
  userId: string;
  kind: string;
  groupId: string | null;
  slot: string | null;
  title: string | null;
  filename: string;
  mimeType: string;
  bytes: number;
  objectKey: string | null;
  backend: string;
  metaJson: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  bookmarked?: boolean;
};

type Db = typeof prisma;

export type LibraryDeps = {
  db?: Db;
  vault?: MediaVault;
  /** Reads SophiaMedia bytes that only exist in temporary server storage. */
  readMediaStore?: (mediaId: string) => Promise<Uint8Array | null>;
  memoryKey?: string;
};

const SIGNED_SECONDS = 60 * 60;
const MEDIA_SLOT = "media";
const LONG_VIDEO_SLOT = "long-video";
const DOC_KINDS = ["presentation", "document"];

function dbOf(deps: LibraryDeps): Db {
  return deps.db ?? prisma;
}
function vaultOf(deps: LibraryDeps): MediaVault {
  return deps.vault ?? createLiveMediaVault();
}

function parseMeta(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extForMime(mime: string | null | undefined, fallback: string) {
  if (!mime) return fallback;
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return fallback;
}

function safeName(title: string, ext: string) {
  const base = title.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return (base || "sophia") + "." + ext;
}

async function upsertMirror(
  db: Db,
  input: {
    userId: string;
    kind: "image" | "video";
    groupId: string;
    slot: string;
    title: string;
    filename: string;
    mimeType: string;
    bytes: number;
    objectKey: string | null;
    backend: string;
    meta: Record<string, unknown>;
    createdAt: Date;
  },
) {
  const metaJson = JSON.stringify(input.meta);
  try {
    await db.sophiaArtifact.upsert({
      where: { groupId_slot: { groupId: input.groupId, slot: input.slot } },
      create: {
        id: randomUUID(),
        userId: input.userId,
        kind: input.kind,
        groupId: input.groupId,
        slot: input.slot,
        title: input.title.slice(0, 200),
        filename: input.filename,
        mimeType: input.mimeType,
        bytes: input.bytes,
        objectKey: input.objectKey,
        backend: input.backend,
        metaJson,
        createdAt: input.createdAt,
        expiresAt: null,
      },
      update: {
        objectKey: input.objectKey,
        backend: input.backend,
        bytes: input.bytes,
        mimeType: input.mimeType,
        metaJson,
      },
    });
  } catch (error) {
    console.warn("[library] could not record generated media:", error instanceof Error ? error.message : String(error));
  }
}

/** Record a finished generated image or video (SophiaMedia) in the library. */
export async function recordMediaInLibrary(
  row: {
    id: string;
    userId: string;
    kind: string;
    status: string;
    promptCiphertext: string;
    mime: string | null;
    bytes: number | null;
    durationSeconds: number | null;
    savedObjectKey?: string | null;
    createdAt: Date;
  },
  deps: LibraryDeps = {},
) {
  if (row.status !== "ready") return;
  const kind = row.kind === "video" ? "video" : "image";
  let prompt = "";
  if (deps.memoryKey) {
    try { prompt = decryptMemoryText(row.promptCiphertext, deps.memoryKey); } catch { prompt = ""; }
  }
  const title = prompt.trim().slice(0, 120) || (kind === "video" ? "Generated video" : "Generated image");
  const ext = extForMime(row.mime, kind === "video" ? "mp4" : "jpg");
  await upsertMirror(dbOf(deps), {
    userId: row.userId,
    kind,
    groupId: row.id,
    slot: MEDIA_SLOT,
    title,
    filename: safeName(title, ext),
    mimeType: row.mime ?? (kind === "video" ? "video/mp4" : "image/jpeg"),
    bytes: row.bytes ?? 0,
    objectKey: row.savedObjectKey ?? null,
    backend: row.savedObjectKey ? "s3" : "media-store",
    meta: { source: "media", mediaId: row.id, durationSeconds: row.durationSeconds ?? null, prompt: title },
    createdAt: row.createdAt,
  });
}

/** Record a finished long video (LongVideoJob vault output) in the library. */
export async function recordLongVideoInLibrary(
  row: {
    id: string;
    userId: string;
    status: string;
    promptCiphertext: string;
    storageKey: string | null;
    storageBackend: string | null;
    mime: string | null;
    bytes: bigint | number | null;
    actualSeconds: number | null;
    createdAt: Date;
  },
  deps: LibraryDeps = {},
) {
  if (row.status !== "ready" || !row.storageKey) return;
  let prompt = "";
  if (deps.memoryKey) {
    try { prompt = decryptMemoryText(row.promptCiphertext, deps.memoryKey); } catch { prompt = ""; }
  }
  const title = prompt.trim().slice(0, 120) || "Long video";
  await upsertMirror(dbOf(deps), {
    userId: row.userId,
    kind: "video",
    groupId: row.id,
    slot: LONG_VIDEO_SLOT,
    title,
    filename: safeName(title, "mp4"),
    mimeType: row.mime ?? "video/mp4",
    bytes: Number(row.bytes ?? 0),
    objectKey: row.storageKey,
    backend: row.storageBackend ?? "disk",
    meta: { source: "long-video", jobId: row.id, durationSeconds: row.actualSeconds ?? null, prompt: title },
    createdAt: row.createdAt,
  });
}

/** Mirror older images, videos and long videos that are still on the server but not yet in the library. */
export async function syncLibrarySources(userId: string, deps: LibraryDeps = {}) {
  const db = dbOf(deps);
  try {
    const [media, videos, existing] = await Promise.all([
      db.sophiaMedia.findMany({ where: { userId, status: "ready" }, orderBy: { createdAt: "desc" }, take: 500 }),
      db.longVideoJob.findMany({ where: { userId, status: "ready" }, orderBy: { createdAt: "desc" }, take: 200 }),
      db.sophiaArtifact.findMany({ where: { userId, kind: { in: ["image", "video"] } }, select: { groupId: true } }),
    ]);
    const known = new Set(existing.map((row) => row.groupId).filter(Boolean));
    const now = Date.now();
    for (const row of media) {
      // Expired media without a lasting copy is gone; don't list a file that can't be opened.
      const expired = !row.saved && row.expiresAt.getTime() < now && !row.savedObjectKey && !row.savedData;
      if (expired) continue;
      if (!known.has(row.id)) await recordMediaInLibrary(row, deps);
    }
    for (const row of videos) {
      if (!known.has(row.id)) await recordLongVideoInLibrary(row, deps);
    }
  } catch (error) {
    console.warn("[library] sync skipped:", error instanceof Error ? error.message : String(error));
  }
}

type Group = {
  key: string;
  rows: ArtifactRow[];
  primary: ArtifactRow;
  createdAt: Date;
};

function groupRows(rows: ArtifactRow[]): Group[] {
  const groups = new Map<string, ArtifactRow[]>();
  for (const row of rows) {
    if (row.kind === "doc_image") continue;
    const key = DOC_KINDS.includes(row.kind) && row.groupId ? "doc:" + row.groupId : "one:" + row.id;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const out: Group[] = [];
  for (const [key, list] of groups) {
    const primary = list.find((row) => row.metaJson && DOC_KINDS.includes(row.kind)) ?? list[0]!;
    const createdAt = list.reduce((min, row) => (row.createdAt < min ? row.createdAt : min), list[0]!.createdAt);
    out.push({ key, rows: list, primary, createdAt });
  }
  return out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.primary.id < b.primary.id ? 1 : -1));
}

function docFormats(group: Group): string[] {
  const order = ["pptx", "docx", "pdf"];
  return order.filter((fmt) => group.rows.some((row) => row.slot === fmt));
}

function typeOf(group: Group): LibraryItem["type"] {
  const kind = group.primary.kind;
  if (kind === "presentation") return "decks";
  if (kind === "document") return "docs";
  if (kind === "music") return "music";
  if (kind === "video") return "videos";
  return "images";
}

function titleOf(group: Group): string {
  const row = group.primary;
  if (row.title && row.title.trim()) return row.title.trim();
  return row.filename.replace(/\.[a-z0-9]+$/i, "");
}

function toItem(group: Group, images: Map<string, Set<string>>): LibraryItem {
  const row = group.primary;
  const type = typeOf(group);
  const isDoc = type === "decks" || type === "docs";
  const formats = isDoc ? docFormats(group) : [row.slot ?? ""].filter(Boolean);
  const meta = parseMeta(row.metaJson);
  const docId = isDoc ? row.groupId : null;
  let thumbnailUrl: string | null = null;
  if (isDoc && docId) {
    const slots = images.get(docId);
    if (type === "decks") {
      const slide = slots ? [...slots].filter((s) => s.startsWith("slide-")).sort()[0] : undefined;
      if (slide) thumbnailUrl = `/sophia/docs/${docId}/image/${slide}`;
    } else if (slots?.has("cover")) {
      thumbnailUrl = `/sophia/docs/${docId}/image/cover`;
    }
  } else if (type === "images") {
    thumbnailUrl = `/sophia/library/${row.id}/file`;
  }
  const language = meta && (meta.language === "ar" || meta.language === "en") ? meta.language : null;
  const source = meta && typeof meta.source === "string" ? meta.source : null;
  const fileUrl = isDoc && docId
    ? `/sophia/docs/${docId}/file/${formats[0] ?? "pdf"}`
    : `/sophia/library/${row.id}/file`;
  return {
    id: row.id,
    type,
    kind: row.kind,
    title: titleOf(group),
    bookmarked: group.rows.some((r) => r.bookmarked),
    createdAt: group.createdAt.toISOString(),
    bytes: isDoc ? group.rows.reduce((sum, r) => sum + r.bytes, 0) : row.bytes,
    mimeType: row.mimeType,
    filename: row.filename,
    formats,
    hasPdf: formats.includes("pdf") || row.mimeType === "application/pdf",
    thumbnailUrl,
    fileUrl,
    sourceId: source ? row.groupId : isDoc ? docId : row.kind === "music" ? row.id : null,
    docId,
    language,
  };
}

async function loadGroups(userId: string, db: Db) {
  const rows = (await db.sophiaArtifact.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 5000,
  })) as ArtifactRow[];
  const images = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.kind !== "doc_image" || !row.groupId || !row.slot) continue;
    const set = images.get(row.groupId) ?? new Set<string>();
    set.add(row.slot.replace(/^img:/, ""));
    images.set(row.groupId, set);
  }
  return { groups: groupRows(rows), images };
}

function encodeCursor(group: Group) {
  return Buffer.from(group.createdAt.toISOString() + "|" + group.primary.id, "utf8").toString("base64url");
}

export type ListLibraryQuery = {
  type?: string;
  q?: string;
  cursor?: string;
  limit?: number;
  bookmarked?: boolean;
};

export async function listLibrary(userId: string, query: ListLibraryQuery, deps: LibraryDeps = {}) {
  const db = dbOf(deps);
  await syncLibrarySources(userId, deps);
  const { groups, images } = await loadGroups(userId, db);
  const type = (query.type ?? "all") as LibraryType;
  const q = (query.q ?? "").trim().toLowerCase();
  const limit = Math.max(1, Math.min(100, Math.floor(query.limit ?? 40)));
  let items = groups.map((group) => ({ group, item: toItem(group, images) }));
  if (type === "pdfs") items = items.filter(({ item }) => item.hasPdf);
  else if (type !== "all") items = items.filter(({ item }) => item.type === type);
  if (query.bookmarked) items = items.filter(({ item }) => item.bookmarked);
  if (q) items = items.filter(({ item }) => item.title.toLowerCase().includes(q) || item.filename.toLowerCase().includes(q));

  const counts: Record<LibraryType, number> = { all: 0, decks: 0, docs: 0, pdfs: 0, images: 0, videos: 0, music: 0 };
  for (const group of groups) {
    const item = toItem(group, images);
    counts.all += 1;
    counts[item.type] += 1;
    if (item.hasPdf) counts.pdfs += 1;
  }

  let start = 0;
  if (query.cursor) {
    const decoded = Buffer.from(query.cursor, "base64url").toString("utf8");
    const index = items.findIndex(({ group }) => encodeCursor(group) === query.cursor || group.primary.id === decoded.split("|")[1]);
    start = index >= 0 ? index + 1 : 0;
  }
  const page = items.slice(start, start + limit);
  const nextCursor = start + limit < items.length && page.length ? encodeCursor(page[page.length - 1]!.group) : null;
  return { items: page.map(({ item }) => item), nextCursor, counts };
}

async function findGroup(userId: string, id: string, db: Db) {
  const { groups, images } = await loadGroups(userId, db);
  const group = groups.find((g) => g.rows.some((row) => row.id === id) || g.primary.groupId === id);
  return group ? { group, images } : null;
}

async function signed(vault: MediaVault, key: string | null | undefined) {
  if (!key || vault.backend !== "s3") return null;
  return vault.getStreamUrl(key, { expiresSeconds: SIGNED_SECONDS }).catch(() => null);
}

export async function getLibraryItem(userId: string, id: string, deps: LibraryDeps = {}): Promise<LibraryDetail | null> {
  const db = dbOf(deps);
  const vault = vaultOf(deps);
  const found = await findGroup(userId, id, db);
  if (!found) return null;
  const { group, images } = found;
  const item = toItem(group, images);
  const files: LibraryFile[] = [];
  if (item.docId) {
    for (const fmt of item.formats) {
      const row = group.rows.find((r) => r.slot === fmt)!;
      files.push({
        format: fmt,
        filename: row.filename,
        mimeType: row.mimeType,
        bytes: row.bytes,
        url: `/sophia/docs/${item.docId}/file/${fmt}`,
        signedUrl: await signed(vault, row.objectKey),
      });
    }
  } else {
    const row = group.primary;
    files.push({
      format: row.slot ?? "",
      filename: row.filename,
      mimeType: row.mimeType,
      bytes: row.bytes,
      url: `/sophia/library/${row.id}/file`,
      signedUrl: await signed(vault, row.objectKey),
    });
  }
  const meta = parseMeta(group.primary.metaJson);
  const prompt = meta && typeof meta.prompt === "string" ? meta.prompt : null;
  return { ...item, files, signedUrl: files[0]?.signedUrl ?? null, prompt };
}

export async function setLibraryBookmark(userId: string, id: string, bookmarked: boolean | undefined, deps: LibraryDeps = {}) {
  const db = dbOf(deps);
  const found = await findGroup(userId, id, db);
  if (!found) return null;
  const next = bookmarked ?? !found.group.rows.some((row) => row.bookmarked);
  await db.sophiaArtifact.updateMany({
    where: { id: { in: found.group.rows.map((row) => row.id) }, userId },
    data: { bookmarked: next },
  });
  return { id: found.group.primary.id, bookmarked: next };
}

/** Bytes of a library entry (image, video, music). Docs are served by /sophia/docs. */
export async function readLibraryFile(
  userId: string,
  id: string,
  deps: LibraryDeps = {},
): Promise<{ bytes: Uint8Array; mimeType: string; filename: string } | null> {
  const db = dbOf(deps);
  const vault = vaultOf(deps);
  const row = (await db.sophiaArtifact.findFirst({ where: { id, userId } })) as ArtifactRow | null;
  if (!row) return null;
  if (row.objectKey && row.backend !== "media-store") {
    const bytes = vault.readBuffer ? await vault.readBuffer(row.objectKey).catch(() => null) : null;
    if (bytes) return { bytes, mimeType: row.mimeType, filename: row.filename };
  }
  const meta = parseMeta(row.metaJson);
  if (row.kind === "image" || row.kind === "video") {
    if (meta?.source === "media" && row.groupId) {
      const media = await db.sophiaMedia.findFirst({ where: { id: row.groupId, userId } });
      if (media) {
        if (media.savedObjectKey && vault.readBuffer) {
          const remote = await vault.readBuffer(media.savedObjectKey).catch(() => null);
          if (remote) return { bytes: remote, mimeType: row.mimeType, filename: row.filename };
        }
        if (media.savedData && media.savedData.byteLength > 0) {
          return { bytes: new Uint8Array(media.savedData), mimeType: row.mimeType, filename: row.filename };
        }
        const disk = deps.readMediaStore ? await deps.readMediaStore(media.id).catch(() => null) : null;
        if (disk) return { bytes: disk, mimeType: row.mimeType, filename: row.filename };
      }
    }
    if (meta?.source === "long-video" && row.objectKey && vault.readBuffer) {
      const bytes = await vault.readBuffer(row.objectKey).catch(() => null);
      if (bytes) return { bytes, mimeType: row.mimeType, filename: row.filename };
    }
  }
  if (row.objectKey && vault.readBuffer) {
    const bytes = await vault.readBuffer(row.objectKey).catch(() => null);
    if (bytes) return { bytes, mimeType: row.mimeType, filename: row.filename };
  }
  return null;
}

export async function deleteLibraryItem(
  userId: string,
  id: string,
  deps: LibraryDeps & { removeDoc?: (docId: string, userId: string) => Promise<boolean> } = {},
): Promise<boolean> {
  const db = dbOf(deps);
  const vault = vaultOf(deps);
  const found = await findGroup(userId, id, db);
  if (!found) return false;
  const { group } = found;
  const item = toItem(group, found.images);
  if (item.docId && deps.removeDoc) {
    await deps.removeDoc(item.docId, userId);
  }
  for (const row of group.rows) {
    const meta = parseMeta(row.metaJson);
    if (meta?.source === "media" && row.groupId) {
      // Deleting from My files removes the generated media itself, including its cloud copy.
      const media = await db.sophiaMedia.findFirst({ where: { id: row.groupId, userId } });
      if (media) {
        await db.sophiaMedia.deleteMany({ where: { id: media.id, userId } });
        if (media.savedObjectKey) await vault.deleteObject(media.savedObjectKey).catch(() => undefined);
      }
    } else if (meta?.source === "long-video" && row.groupId) {
      const job = await db.longVideoJob.findFirst({ where: { id: row.groupId, userId } });
      if (job) {
        await db.longVideoJob.deleteMany({ where: { id: job.id, userId } });
        if (job.storageKey) await vault.deleteObject(job.storageKey).catch(() => undefined);
      }
    } else if (row.objectKey && !item.docId) {
      await vault.deleteObject(row.objectKey).catch(() => undefined);
    }
  }
  if (item.docId) {
    const siblings = await db.sophiaArtifact.findMany({ where: { groupId: item.docId, userId } });
    for (const row of siblings) if (row.objectKey) await vault.deleteObject(row.objectKey).catch(() => undefined);
    await db.sophiaArtifact.deleteMany({ where: { groupId: item.docId, userId } });
  } else {
    await db.sophiaArtifact.deleteMany({ where: { id: { in: group.rows.map((row) => row.id) }, userId } });
  }
  return true;
}

/** Store a song made on the phone before music was kept in the cloud. Idempotent per local song id. */
export async function importLocalSong(
  userId: string,
  input: { localId: string; title: string; mimeType: string; bytes: Uint8Array; favorite?: boolean; createdAt?: Date },
  deps: LibraryDeps = {},
) {
  const db = dbOf(deps);
  const vault = vaultOf(deps);
  const groupId = "local_" + input.localId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 56);
  const ext = extForMime(input.mimeType, "mp3");
  const existing = (await db.sophiaArtifact.findFirst({ where: { userId, groupId, kind: "music" } })) as ArtifactRow | null;
  if (existing) return { id: existing.id, created: false };
  const key = `users/${userId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)}/music/${groupId}.${ext}`;
  const uploaded = await vault.uploadBuffer(key, input.bytes, input.mimeType);
  const id = randomUUID();
  await db.sophiaArtifact.create({
    data: {
      id,
      userId,
      kind: "music",
      groupId,
      slot: ext,
      title: input.title.slice(0, 200),
      filename: safeName(input.title, ext),
      mimeType: input.mimeType,
      bytes: input.bytes.byteLength,
      objectKey: uploaded.key,
      backend: uploaded.backend,
      metaJson: JSON.stringify({ source: "device", localId: input.localId }),
      createdAt: input.createdAt ?? new Date(),
      bookmarked: Boolean(input.favorite),
    },
  });
  return { id, created: true };
}
