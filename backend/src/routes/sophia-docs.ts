/**
 * Authenticated routes for Sophia's Presentations & Documents Studio:
 *   GET    /sophia/docs                  list user's generated decks & documents
 *   GET    /sophia/docs/:id              get metadata + full structured spec (with slide/cover image URLs)
 *   GET    /sophia/docs/:id/image/:slot  stream or redirect to signed URL for a slide/cover image
 *   GET    /sophia/docs/:id/file/:format download .pptx, .docx, or .pdf (or ?signed=1 redirect)
 *   DELETE /sophia/docs/:id              delete an artifact
 */

import type { FastifyInstance } from "fastify";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { requireUser as RequireUserFn } from "../auth.js";
import type { MediaVault } from "../media-vault.js";
import { SophiaDocsStore } from "../sophia-docs-service.js";
import type { DocFileFormat } from "../sophia-docs-spec.js";

const MIME: Record<DocFileFormat, string> = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

export type SophiaDocsRouteOptions = {
  requireUser?: typeof RequireUserFn;
  docsDir?: string;
  vault?: MediaVault;
};

export async function sophiaDocsRoutes(app: FastifyInstance, options: SophiaDocsRouteOptions = {}) {
  const auth = options.requireUser ?? (async (req: FastifyRequest, rep: FastifyReply) => (await import("../auth.js")).requireUser(req, rep));
  const store = new SophiaDocsStore(options.docsDir, options.vault);

  app.get("/sophia/docs", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const docs = await store.listForUser(session.sub);
    return { docs };
  });

  app.get<{ Params: { id: string } }>("/sophia/docs/:id", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    reply.header("Cache-Control", "no-store");
    const meta = await store.getMeta(request.params.id, session.sub);
    if (!meta) return reply.code(404).send({ error: "Document not found." });
    const formats = (["pptx", "docx", "pdf"] as const).filter((f) => Boolean(meta.files[f]));
    const files: Record<string, { url: string; signedUrl?: string; bytes: number; filename: string }> = {};
    for (const fmt of formats) {
      const entry = meta.files[fmt]!;
      const signedUrl = await store.resolveSignedFileUrl(meta, fmt);
      files[fmt] = {
        url: `/sophia/docs/${meta.id}/file/${fmt}`,
        ...(signedUrl ? { signedUrl } : {}),
        bytes: entry.bytes,
        filename: entry.filename,
      };
    }
    const spec = await store.resolveSpecWithImageUrls(meta);
    return {
      doc: {
        id: meta.id,
        kind: meta.kind,
        title: meta.title,
        subtitle: meta.subtitle,
        language: meta.language,
        theme: meta.theme,
        itemCount: meta.itemCount,
        formats,
        files,
        createdAt: meta.createdAt,
        expiresAt: meta.expiresAt,
        spec,
      },
    };
  });

  app.get<{ Params: { id: string; slot: string }; Querystring: { redirect?: string } }>(
    "/sophia/docs/:id/image/:slot",
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const found = await store.readImageBytes(request.params.id, session.sub, request.params.slot);
      if (!found) return reply.code(404).send({ error: "Image not found." });
      reply.header("Cache-Control", "private, max-age=3600");
      reply.header("Content-Type", found.mime || "image/png");
      return reply.send(Buffer.from(found.bytes));
    },
  );

  app.get<{ Params: { id: string; format: string }; Querystring: { signed?: string } }>(
    "/sophia/docs/:id/file/:format",
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const fmt = request.params.format as DocFileFormat;
      if (fmt !== "pptx" && fmt !== "docx" && fmt !== "pdf") {
        return reply.code(400).send({ error: "Unsupported format." });
      }
      if (request.query?.signed === "1") {
        const meta = await store.getMeta(request.params.id, session.sub);
        if (!meta || !meta.files[fmt]) return reply.code(404).send({ error: "File not found." });
        const signed = await store.resolveSignedFileUrl(meta, fmt);
        if (signed) return reply.redirect(signed);
      }
      const found = await store.readFileBytes(request.params.id, session.sub, fmt);
      if (!found) return reply.code(404).send({ error: "File not found." });
      const asciiFallback = found.filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "");
      const encoded = encodeURIComponent(found.filename);
      reply.header("Cache-Control", "private, max-age=3600");
      reply.header("Content-Type", MIME[fmt]);
      reply.header(
        "Content-Disposition",
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
      );
      return reply.send(Buffer.from(found.bytes));
    },
  );

  app.delete<{ Params: { id: string } }>("/sophia/docs/:id", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const removed = await store.remove(request.params.id, session.sub);
    if (!removed) return reply.code(404).send({ error: "Document not found." });
    return { ok: true };
  });
}
