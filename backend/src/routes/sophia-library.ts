/**
 * Authenticated "My files" library routes:
 *   GET    /sophia/library                 list (type, q, cursor, limit, bookmarked)
 *   GET    /sophia/library/:id             detail with fresh signed URLs
 *   GET    /sophia/library/:id/file        stream image / video / music bytes
 *   POST   /sophia/library/:id/bookmark    { bookmarked?: boolean } (toggles when omitted)
 *   DELETE /sophia/library/:id             delete the file from the cloud
 *   POST   /sophia/library/import-music    one-time upload of a song kept only on the phone
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { requireUser as RequireUserFn } from "../auth.js";
import { DiskMediaStore } from "../sophia-media.js";
import { env } from "../env.js";
import type { MediaVault } from "../media-vault.js";
import { SophiaDocsStore } from "../sophia-docs-service.js";
import {
  deleteLibraryItem,
  getLibraryItem,
  importLocalSong,
  listLibrary,
  readLibraryFile,
  setLibraryBookmark,
  type LibraryDeps,
} from "../sophia-library.js";

const TYPES = new Set(["all", "decks", "docs", "pdfs", "images", "videos", "music"]);
const MAX_IMPORT_BYTES = 30 * 1024 * 1024;

export type SophiaLibraryRouteOptions = {
  requireUser?: typeof RequireUserFn;
  deps?: LibraryDeps;
  vault?: MediaVault;
  docsDir?: string;
};

export async function sophiaLibraryRoutes(app: FastifyInstance, options: SophiaLibraryRouteOptions = {}) {
  const auth = options.requireUser ?? (async (req: FastifyRequest, rep: FastifyReply) => (await import("../auth.js")).requireUser(req, rep));
  const mediaStore = new DiskMediaStore(env.SOPHIA_MEDIA_DIR || undefined);
  const deps: LibraryDeps = {
    ...(options.deps ?? {}),
    ...(options.vault ? { vault: options.vault } : {}),
    readMediaStore: options.deps?.readMediaStore ?? ((id) => mediaStore.get(id)),
    memoryKey: options.deps?.memoryKey ?? env.TOTP_ENCRYPTION_KEY,
  };
  const docs = new SophiaDocsStore(options.docsDir, options.vault);

  app.get<{ Querystring: { type?: string; q?: string; cursor?: string; limit?: string; bookmarked?: string } }>(
    "/sophia/library",
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const query = request.query ?? {};
      const type = query.type && TYPES.has(query.type) ? query.type : "all";
      const limit = query.limit ? Number(query.limit) : undefined;
      return listLibrary(session.sub, {
        type,
        q: typeof query.q === "string" ? query.q.slice(0, 120) : "",
        cursor: typeof query.cursor === "string" ? query.cursor : undefined,
        limit: Number.isFinite(limit) ? limit : undefined,
        bookmarked: query.bookmarked === "1" || query.bookmarked === "true",
      }, deps);
    },
  );

  app.post<{ Body: { localId?: string; title?: string; mimeType?: string; audioBase64?: string; favorite?: boolean; createdAt?: string } }>(
    "/sophia/library/import-music",
    { bodyLimit: Math.ceil(MAX_IMPORT_BYTES * 1.4) },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const body = request.body ?? {};
      const localId = typeof body.localId === "string" ? body.localId.trim() : "";
      const audio = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      if (!localId || !/^[a-zA-Z0-9_-]{1,64}$/.test(localId) || !audio) {
        return reply.code(400).send({ error: "A song id and its audio are required." });
      }
      const bytes = new Uint8Array(Buffer.from(audio, "base64"));
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMPORT_BYTES) {
        return reply.code(400).send({ error: "That song file can't be uploaded." });
      }
      const mimeType = typeof body.mimeType === "string" && body.mimeType.startsWith("audio/") ? body.mimeType : "audio/mpeg";
      const created = body.createdAt && !Number.isNaN(Date.parse(body.createdAt)) ? new Date(body.createdAt) : undefined;
      try {
        const result = await importLocalSong(session.sub, {
          localId,
          title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : "Song",
          mimeType,
          bytes,
          favorite: Boolean(body.favorite),
          createdAt: created,
        }, deps);
        return { ok: true, ...result };
      } catch {
        return reply.code(503).send({ error: "The song couldn't be saved to the cloud. Try again later." });
      }
    },
  );

  app.get<{ Params: { id: string } }>("/sophia/library/:id", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const item = await getLibraryItem(session.sub, request.params.id, deps);
    if (!item) return reply.code(404).send({ error: "File not found." });
    return { item };
  });

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/sophia/library/:id/file", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const found = await readLibraryFile(session.sub, request.params.id, deps);
    if (!found) return reply.code(404).send({ error: "File not found." });
    const ascii = found.filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "");
    reply.header("Cache-Control", "private, max-age=3600");
    reply.header("Content-Type", found.mimeType || "application/octet-stream");
    reply.header(
      "Content-Disposition",
      `${request.query?.download === "1" ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(found.filename)}`,
    );
    return reply.send(Buffer.from(found.bytes));
  });

  app.post<{ Params: { id: string }; Body: { bookmarked?: boolean } | null }>("/sophia/library/:id/bookmark", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const wanted = request.body && typeof request.body.bookmarked === "boolean" ? request.body.bookmarked : undefined;
    const result = await setLibraryBookmark(session.sub, request.params.id, wanted, deps);
    if (!result) return reply.code(404).send({ error: "File not found." });
    return result;
  });

  app.delete<{ Params: { id: string } }>("/sophia/library/:id", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const removed = await deleteLibraryItem(session.sub, request.params.id, { ...deps, removeDoc: (docId, userId) => docs.remove(docId, userId) });
    if (!removed) return reply.code(404).send({ error: "File not found." });
    return { ok: true };
  });
}
