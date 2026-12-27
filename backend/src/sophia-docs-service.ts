/**
 * Sophia Presentations & Documents Studio service:
 *  - Orchestrates LLM planning -> modest image generation -> .pptx / .docx / .pdf rendering
 *  - Stores generated files on disk (under SOPHIA_MEDIA_DIR/docs) with optional B2 mirror
 *  - Strictly owner-scoped metadata and file downloads
 *  - Meters all generation via usage-meter
 */

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelClientConfig } from "./model-provider.js";
import type { MediaProvider } from "./sophia-media.js";
import { meterUsage } from "./usage-meter.js";
import {
  planDocumentSpec,
  planPresentationSpec,
  type PlanDocumentInput,
  type PlanPresentationInput,
} from "./sophia-docs-planner.js";
import { renderPresentationPptx, type SlideImageMap } from "./sophia-docs-pptx.js";
import { renderDocumentDocx, type DocImageBundle } from "./sophia-docs-docx.js";
import { convertToPdfWithLibreOffice } from "./sophia-docs-pdf.js";
import type {
  DocFileFormat,
  DocumentSpec,
  PresentationSpec,
  SophiaDocDetail,
  SophiaDocSummary,
} from "./sophia-docs-spec.js";

const DOC_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const SAFE_ID = /^doc_[a-f0-9-]{8,64}$/;

type StoredDocMeta = {
  id: string;
  userId: string;
  kind: "presentation" | "document";
  title: string;
  subtitle: string;
  language: "en" | "ar";
  theme: PresentationSpec["theme"];
  itemCount: number;
  files: Partial<Record<DocFileFormat, { bytes: number; filename: string; b2Key?: string }>>;
  createdAt: string;
  expiresAt: string;
  spec: PresentationSpec | DocumentSpec;
};

export type DocsServiceDeps = {
  dir?: string;
  modelConfig: ModelClientConfig | null;
  mediaProvider: MediaProvider | null;
  enablePdf?: boolean;
};

function defaultDocsDir(): string {
  const base = process.env.SOPHIA_MEDIA_DIR || path.join(tmpdir(), "sophia-media");
  return path.join(base, "docs");
}

function slugFilename(title: string, ext: DocFileFormat): string {
  const cleaned = title
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9\u0600-\u06FF\s_-]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 56);
  const base = cleaned || "sophia-studio";
  return `${base}.${ext}`;
}

function toSummary(meta: StoredDocMeta): SophiaDocSummary {
  const formats = (["pptx", "docx", "pdf"] as const).filter((f) => Boolean(meta.files[f]));
  const files: SophiaDocSummary["files"] = {};
  for (const fmt of formats) {
    const entry = meta.files[fmt]!;
    files[fmt] = {
      url: `/sophia/docs/${meta.id}/file/${fmt}`,
      bytes: entry.bytes,
      filename: entry.filename,
    };
  }
  const summary: SophiaDocSummary = {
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
  };
  if (meta.kind === "presentation") {
    const p = meta.spec as PresentationSpec;
    summary.previewSlides = p.slides.slice(0, 4).map((s) => ({
      layout: s.layout,
      title: s.title,
      subtitle: s.subtitle,
      kicker: s.kicker,
    }));
  } else {
    const d = meta.spec as DocumentSpec;
    summary.previewSections = d.sections.slice(0, 5).map((s) => s.heading);
  }
  return summary;
}

export class SophiaDocsStore {
  readonly dir: string;
  constructor(dir?: string) {
    this.dir = dir ?? defaultDocsDir();
  }

  private itemDir(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error("Invalid document id");
    return path.join(this.dir, id);
  }

  async save(meta: StoredDocMeta, artifacts: Partial<Record<DocFileFormat, Uint8Array>>): Promise<void> {
    const folder = this.itemDir(meta.id);
    await mkdir(folder, { recursive: true });
    for (const [fmt, bytes] of Object.entries(artifacts) as Array<[DocFileFormat, Uint8Array | undefined]>) {
      if (!bytes) continue;
      await writeFile(path.join(folder, `artifact.${fmt}`), bytes);
      if (process.env.B2_BUCKET && process.env.B2_ENDPOINT) {
        const { putMediaObject } = await import("./media-storage.js");
        const key = `sophia-docs/${meta.userId}/${meta.id}/artifact.${fmt}`;
        const mime =
          fmt === "pptx"
            ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            : fmt === "docx"
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : "application/pdf";
        try {
          await putMediaObject(key, bytes, mime);
          if (meta.files[fmt]) meta.files[fmt]!.b2Key = key;
        } catch {
          // Local disk copy remains authoritative
        }
      }
    }
    await writeFile(path.join(folder, "meta.json"), JSON.stringify(meta), "utf8");
  }

  async getMeta(id: string, userId: string): Promise<StoredDocMeta | null> {
    if (!SAFE_ID.test(id)) return null;
    try {
      const raw = await readFile(path.join(this.itemDir(id), "meta.json"), "utf8");
      const meta = JSON.parse(raw) as StoredDocMeta;
      if (meta.userId !== userId) return null;
      return meta;
    } catch {
      return null;
    }
  }

  async readFileBytes(id: string, userId: string, format: DocFileFormat): Promise<{ bytes: Uint8Array; filename: string } | null> {
    const meta = await this.getMeta(id, userId);
    if (!meta || !meta.files[format]) return null;
    try {
      const bytes = await readFile(path.join(this.itemDir(id), `artifact.${format}`));
      return { bytes: new Uint8Array(bytes), filename: meta.files[format]!.filename };
    } catch {
      return null;
    }
  }

  async listForUser(userId: string, limit = 30): Promise<SophiaDocSummary[]> {
    try {
      const entries = await readdir(this.dir);
      const items: StoredDocMeta[] = [];
      for (const name of entries) {
        if (!SAFE_ID.test(name)) continue;
        const meta = await this.getMeta(name, userId);
        if (meta) items.push(meta);
      }
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return items.slice(0, limit).map(toSummary);
    } catch {
      return [];
    }
  }

  async remove(id: string, userId: string): Promise<boolean> {
    const meta = await this.getMeta(id, userId);
    if (!meta) return false;
    await rm(this.itemDir(id), { recursive: true, force: true });
    return true;
  }
}

async function generateModestSlideImages(
  spec: PresentationSpec,
  provider: MediaProvider | null,
  userId: string,
  includeImages: boolean,
): Promise<SlideImageMap> {
  const map: SlideImageMap = new Map();
  if (!includeImages || !provider || !provider.supports("image")) return map;

  // Keep credit use modest: at most 2 images (title cover + first image slide)
  const candidates: number[] = [];
  spec.slides.forEach((s, idx) => {
    if ((s.layout === "title" || s.layout === "image") && s.imagePrompt && candidates.length < 2) {
      candidates.push(idx);
    }
  });

  for (const idx of candidates) {
    const prompt = spec.slides[idx]?.imagePrompt;
    if (!prompt) continue;
    try {
      const img = await provider.generateImage({ prompt, aspectRatio: "16:9", user: userId });
      const dataUri = `data:${img.mime};base64,${Buffer.from(img.bytes).toString("base64")}`;
      map.set(idx, { dataUri, mime: img.mime });
    } catch {
      // Never fail a presentation because an optional image failed
    }
  }
  return map;
}

export async function createPresentationArtifact(
  deps: DocsServiceDeps,
  userId: string,
  input: PlanPresentationInput & { includeImages?: boolean },
): Promise<SophiaDocDetail> {
  const spec = await planPresentationSpec(input, deps.modelConfig, userId);
  const images = await generateModestSlideImages(spec, deps.mediaProvider, userId, input.includeImages !== false);
  const pptxBytes = await renderPresentationPptx(spec, images);

  let pdfBytes: Uint8Array | null = null;
  if (deps.enablePdf !== false) {
    pdfBytes = await convertToPdfWithLibreOffice(pptxBytes, "pptx");
  }

  const now = Date.now();
  const id = `doc_${randomUUID()}`;
  const files: StoredDocMeta["files"] = {
    pptx: { bytes: pptxBytes.byteLength, filename: slugFilename(spec.title, "pptx") },
    ...(pdfBytes ? { pdf: { bytes: pdfBytes.byteLength, filename: slugFilename(spec.title, "pdf") } } : {}),
  };

  const meta: StoredDocMeta = {
    id,
    userId,
    kind: "presentation",
    title: spec.title,
    subtitle: spec.subtitle,
    language: spec.language,
    theme: spec.theme,
    itemCount: spec.slides.length,
    files,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + DOC_TTL_MS).toISOString(),
    spec,
  };

  const store = new SophiaDocsStore(deps.dir);
  await store.save(meta, { pptx: pptxBytes, ...(pdfBytes ? { pdf: pdfBytes } : {}) });

  meterUsage({
    feature: "sophia:docs:pptx",
    kind: "media",
    userId,
    bytes: pptxBytes.byteLength + (pdfBytes?.byteLength ?? 0),
  });

  return { ...toSummary(meta), spec };
}

export async function createDocumentArtifact(
  deps: DocsServiceDeps,
  userId: string,
  input: PlanDocumentInput & { includeImages?: boolean },
): Promise<SophiaDocDetail> {
  const spec = await planDocumentSpec(input, deps.modelConfig, userId);
  const imageBundle: DocImageBundle = {};

  // Modest credit use: at most 1 cover image if provider is configured
  if (input.includeImages !== false && deps.mediaProvider?.supports("image") && spec.coverImagePrompt) {
    try {
      const img = await deps.mediaProvider.generateImage({ prompt: spec.coverImagePrompt, aspectRatio: "16:9", user: userId });
      imageBundle.cover = img.bytes;
    } catch {
      // Optional cover image
    }
  }

  const docxBytes = await renderDocumentDocx(spec, imageBundle);

  let pdfBytes: Uint8Array | null = null;
  if (deps.enablePdf !== false) {
    pdfBytes = await convertToPdfWithLibreOffice(docxBytes, "docx");
  }

  const now = Date.now();
  const id = `doc_${randomUUID()}`;
  const files: StoredDocMeta["files"] = {
    docx: { bytes: docxBytes.byteLength, filename: slugFilename(spec.title, "docx") },
    ...(pdfBytes ? { pdf: { bytes: pdfBytes.byteLength, filename: slugFilename(spec.title, "pdf") } } : {}),
  };

  const meta: StoredDocMeta = {
    id,
    userId,
    kind: "document",
    title: spec.title,
    subtitle: spec.subtitle,
    language: spec.language,
    theme: spec.theme,
    itemCount: spec.sections.length,
    files,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + DOC_TTL_MS).toISOString(),
    spec,
  };

  const store = new SophiaDocsStore(deps.dir);
  await store.save(meta, { docx: docxBytes, ...(pdfBytes ? { pdf: pdfBytes } : {}) });

  meterUsage({
    feature: "sophia:docs:docx",
    kind: "media",
    userId,
    bytes: docxBytes.byteLength + (pdfBytes?.byteLength ?? 0),
  });

  return { ...toSummary(meta), spec };
}

export function docToolData(detail: SophiaDocDetail) {
  return {
    doc_id: detail.id,
    kind: detail.kind,
    title: detail.title,
    language: detail.language,
    theme: detail.theme,
    item_count: detail.itemCount,
    formats: detail.formats,
    files: detail.files,
  };
}
