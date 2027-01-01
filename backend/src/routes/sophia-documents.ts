/**
 * Document reading, Q&A, and PDF form-filling routes for 3D character chats.
 *
 *   POST   /sophia/documents/upload      extract text (PDF or vision OCR), analyze, inspect AcroForm
 *   GET    /sophia/documents             list active/saved documents
 *   GET    /sophia/documents/:id         get document analysis
 *   POST   /sophia/documents/:id/ask     ask a question about the document
 *   POST   /sophia/documents/:id/fill    fill AcroForm fields with pdf-lib and return review
 *   GET    /sophia/documents/:id/filled  download the filled PDF
 *   POST   /sophia/documents/:id/save    keep document beyond ephemeral TTL
 *   DELETE /sophia/documents/:id         delete document and ephemeral files immediately
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { isSophiaModelConfigured, type ModelClientConfig } from "../model-provider.js";
import { decryptMemoryText, encryptMemoryText } from "../sophia-memory.js";
import { liveModelConfig } from "./sophia-avatar.js";
import {
  DOCUMENT_LIMITS,
  DiskDocumentStore,
  DocumentError,
  analyzeDocumentContent,
  answerDocumentQuestion,
  extractImageTextWithVision,
  extractPdfText,
  fillPdfForm,
  inspectPdfFormFields,
  isAllowedDocumentMime,
  type DocumentAnalysis,
  type DocumentFileStore,
} from "../sophia-documents.js";

export type SophiaDocumentRouteOptions = {
  requireUser?: typeof requireUser;
  db?: typeof prisma;
  store?: DocumentFileStore;
  encryptionKey?: string;
  modelConfig?: () => (ModelClientConfig & { reasoningEffort?: string }) | null;
};

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  mime: z.string().trim().min(3).max(80),
  /** Base64-encoded file bytes (no data: prefix required, stripped if present). */
  dataBase64: z.string().min(4),
  conversationId: z.string().uuid().optional(),
  language: z.enum(["en", "ar"]).optional(),
  save: z.boolean().optional(),
});

const askSchema = z.object({
  question: z.string().trim().min(1).max(1500),
  language: z.enum(["en", "ar"]).optional(),
});

const fillSchema = z.object({
  fields: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])),
  flatten: z.boolean().optional(),
});

export function sophiaDocumentRoutes(options: SophiaDocumentRouteOptions = {}) {
  const authenticate = options.requireUser ?? requireUser;
  const db = options.db ?? prisma;
  const store = options.store ?? new DiskDocumentStore();
  const key = options.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;
  const getModelConfig = options.modelConfig ?? (() => {
    const cfg = liveModelConfig();
    return isSophiaModelConfigured(cfg) ? cfg : null;
  });

  function enc(text: string): string { return encryptMemoryText(text, key); }
  function dec(cipher: string): string { return decryptMemoryText(cipher, key); }

  function parseAnalysis(cipher: string): DocumentAnalysis | null {
    try { return JSON.parse(dec(cipher)) as DocumentAnalysis; } catch { return null; }
  }

  return async function register(app: FastifyInstance) {
    app.post(
      "/sophia/documents/upload",
      { bodyLimit: 16 * 1024 * 1024, config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
      async (request, reply) => {
        const session = await authenticate(request, reply);
        if (!session) return;
        reply.header("Cache-Control", "no-store");

        const parsed = uploadSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: "Attach a PDF or document photo (JPG, PNG, or WebP)." });
        }

        const mime = parsed.data.mime.toLowerCase();
        if (!isAllowedDocumentMime(mime)) {
          return reply.code(400).send({ error: "Unsupported file type. Upload a PDF, JPEG, PNG, or WebP image." });
        }

        const rawBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/i, "");
        const buffer = Buffer.from(rawBase64, "base64");
        if (buffer.byteLength === 0 || buffer.byteLength > DOCUMENT_LIMITS.maxBytes) {
          return reply.code(413).send({ error: "File is empty or exceeds the 10 MB limit." });
        }

        let text = "";
        let pageCount: number | null = null;
        let ocrUsed = false;
        let formFields: Awaited<ReturnType<typeof inspectPdfFormFields>> = [];
        const modelCfg = getModelConfig();

        try {
          if (mime === "application/pdf") {
            // Each parser works on its own copy of the bytes (see copyPdfBytes), so running
            // them together can never corrupt the upload or hide the form fields.
            const [extracted, fields] = await Promise.all([
              extractPdfText(buffer),
              inspectPdfFormFields(buffer),
            ]);
            text = extracted.text;
            pageCount = extracted.pageCount;
            formFields = fields;
          } else {
            ocrUsed = true;
            if (modelCfg) {
              text = await extractImageTextWithVision(buffer, mime, modelCfg);
            } else {
              text = "";
            }
          }
        } catch (error) {
          const msg = error instanceof DocumentError ? error.message : "Could not read that document.";
          return reply.code(422).send({ error: msg });
        }

        const analysis = await analyzeDocumentContent({
          fileName: parsed.data.fileName,
          text,
          formFields,
          ocrUsed,
          pageCount,
          preferredLanguage: parsed.data.language ?? null,
          config: modelCfg,
        });

        // Only keep raw file bytes on disk if the PDF has fillable form fields or the user asked to save it.
        let storageKey: string | null = null;
        if (mime === "application/pdf" && (formFields.length > 0 || parsed.data.save)) {
          // Store a clean copy of the upload so the saved original is exactly what was sent.
          storageKey = await store.write(Buffer.from(buffer), "pdf");
        }

        const saved = parsed.data.save === true;
        const expiresAt = new Date(Date.now() + (saved ? 365 * 24 * 60 * 60 * 1000 : DOCUMENT_LIMITS.ephemeralTtlMs));

        // Keep active document count bounded per user
        const existingCount = await db.sophiaDocument.count({ where: { userId: session.sub } });
        if (existingCount >= DOCUMENT_LIMITS.maxActiveDocsPerUser) {
          const oldest = await db.sophiaDocument.findFirst({
            where: { userId: session.sub, saved: false },
            orderBy: { createdAt: "asc" },
          });
          if (oldest) {
            if (oldest.storageKey) await store.remove(oldest.storageKey);
            if (oldest.filledStorageKey) await store.remove(oldest.filledStorageKey);
            await db.sophiaDocument.delete({ where: { id: oldest.id } });
          }
        }

        const row = await db.sophiaDocument.create({
          data: {
            userId: session.sub,
            conversationId: parsed.data.conversationId ?? null,
            fileName: parsed.data.fileName,
            mime,
            byteSize: buffer.byteLength,
            pageCount,
            docType: analysis.docType,
            language: analysis.language,
            hasFormFields: formFields.length > 0,
            textCiphertext: enc(text),
            analysisCiphertext: enc(JSON.stringify(analysis)),
            storageKey,
            saved,
            expiresAt,
          },
        });

        return {
          document: {
            id: row.id,
            fileName: row.fileName,
            mime: row.mime,
            byteSize: row.byteSize,
            pageCount: row.pageCount,
            docType: row.docType,
            language: row.language,
            hasFormFields: row.hasFormFields,
            saved: row.saved,
            expiresAt: row.expiresAt.toISOString(),
            createdAt: row.createdAt.toISOString(),
            analysis,
            filledUrl: null,
          },
        };
      },
    );

    app.get("/sophia/documents", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const now = new Date();
      const rows = await db.sophiaDocument.findMany({
        where: { userId: session.sub, OR: [{ saved: true }, { expiresAt: { gt: now } }] },
        orderBy: { createdAt: "desc" },
        take: 30,
      });
      return {
        documents: rows.map((row) => ({
          id: row.id,
          fileName: row.fileName,
          mime: row.mime,
          byteSize: row.byteSize,
          pageCount: row.pageCount,
          docType: row.docType,
          language: row.language,
          hasFormFields: row.hasFormFields,
          saved: row.saved,
          expiresAt: row.expiresAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          analysis: parseAnalysis(row.analysisCiphertext),
          filledUrl: row.filledStorageKey ? `/sophia/documents/${row.id}/filled` : null,
        })),
      };
    });

    app.get("/sophia/documents/:id", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const id = (request.params as { id: string }).id;
      const row = await db.sophiaDocument.findFirst({ where: { id, userId: session.sub } });
      if (!row) return reply.code(404).send({ error: "Document not found." });
      return {
        document: {
          id: row.id,
          fileName: row.fileName,
          mime: row.mime,
          byteSize: row.byteSize,
          pageCount: row.pageCount,
          docType: row.docType,
          language: row.language,
          hasFormFields: row.hasFormFields,
          saved: row.saved,
          expiresAt: row.expiresAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          analysis: parseAnalysis(row.analysisCiphertext),
          filledUrl: row.filledStorageKey ? `/sophia/documents/${row.id}/filled` : null,
        },
      };
    });

    app.post("/sophia/documents/:id/ask", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const id = (request.params as { id: string }).id;
      const parsed = askSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Ask a question about this document." });
      const row = await db.sophiaDocument.findFirst({ where: { id, userId: session.sub } });
      if (!row) return reply.code(404).send({ error: "Document not found." });
      const text = dec(row.textCiphertext);
      const answer = await answerDocumentQuestion({
        fileName: row.fileName,
        text,
        question: parsed.data.question,
        language: parsed.data.language ?? null,
        config: getModelConfig(),
      });
      return { answer, documentId: row.id };
    });

    app.post("/sophia/documents/:id/fill", { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const id = (request.params as { id: string }).id;
      const parsed = fillSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Provide form field values to fill." });
      const row = await db.sophiaDocument.findFirst({ where: { id, userId: session.sub } });
      if (!row) return reply.code(404).send({ error: "Document not found." });
      if (!row.storageKey || row.mime !== "application/pdf") {
        return reply.code(400).send({ error: "This document does not have fillable PDF form bytes available." });
      }
      const originalBytes = await store.read(row.storageKey);
      if (!originalBytes) {
        return reply.code(410).send({ error: "The temporary PDF expired. Re-upload it to fill the form." });
      }

      try {
        const result = await fillPdfForm(originalBytes, parsed.data.fields, { flatten: parsed.data.flatten });
        if (row.filledStorageKey) await store.remove(row.filledStorageKey);
        const filledKey = await store.write(result.pdfBytes, "pdf");

        const existingAnalysis = parseAnalysis(row.analysisCiphertext);
        const updatedAnalysis = existingAnalysis ? { ...existingAnalysis, formFields: result.allFields } : null;

        await db.sophiaDocument.update({
          where: { id: row.id },
          data: {
            filledStorageKey: filledKey,
            ...(updatedAnalysis ? { analysisCiphertext: enc(JSON.stringify(updatedAnalysis)) } : {}),
          },
        });

        return {
          documentId: row.id,
          filledFields: result.filledFields,
          skippedFields: result.skippedFields,
          allFields: result.allFields,
          filledUrl: `/sophia/documents/${row.id}/filled`,
          byteSize: result.pdfBytes.byteLength,
        };
      } catch (error) {
        const msg = error instanceof DocumentError ? error.message : "Could not fill the PDF form.";
        return reply.code(422).send({ error: msg });
      }
    });

    app.get("/sophia/documents/:id/filled", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      reply.header("Cache-Control", "no-store");
      const id = (request.params as { id: string }).id;
      const row = await db.sophiaDocument.findFirst({ where: { id, userId: session.sub } });
      if (!row || !row.filledStorageKey) return reply.code(404).send({ error: "Filled PDF not found." });
      const bytes = await store.read(row.filledStorageKey);
      if (!bytes) return reply.code(410).send({ error: "Filled PDF expired." });
      const safeName = row.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.pdf$/i, "") + "-filled.pdf";
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Disposition", `attachment; filename="${safeName}"`);
      return reply.send(bytes);
    });

    app.post("/sophia/documents/:id/save", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const id = (request.params as { id: string }).id;
      const updated = await db.sophiaDocument.updateMany({
        where: { id, userId: session.sub },
        data: { saved: true, expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) },
      });
      if (updated.count === 0) return reply.code(404).send({ error: "Document not found." });
      return { ok: true, saved: true };
    });

    app.delete("/sophia/documents/:id", async (request, reply) => {
      const session = await authenticate(request, reply);
      if (!session) return;
      const id = (request.params as { id: string }).id;
      const row = await db.sophiaDocument.findFirst({ where: { id, userId: session.sub } });
      if (!row) return reply.code(404).send({ error: "Document not found." });
      if (row.storageKey) await store.remove(row.storageKey);
      if (row.filledStorageKey) await store.remove(row.filledStorageKey);
      await db.sophiaDocument.delete({ where: { id: row.id } });
      return { deleted: 1 };
    });
  };
}

/** Periodically remove expired unsaved documents from disk and Prisma. */
export function startDocumentCleanupScheduler(
  options: { db?: typeof prisma; store?: DocumentFileStore } = {},
  intervalMs = 15 * 60_000,
): () => void {
  const db = options.db ?? prisma;
  const store = options.store ?? new DiskDocumentStore();
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const expired = await db.sophiaDocument.findMany({
        where: { saved: false, expiresAt: { lte: new Date() } },
        take: 50,
      });
      for (const row of expired) {
        if (row.storageKey) await store.remove(row.storageKey);
        if (row.filledStorageKey) await store.remove(row.filledStorageKey);
        await db.sophiaDocument.delete({ where: { id: row.id } }).catch(() => undefined);
      }
    } catch {
      // Schema not pushed yet; ignore.
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
