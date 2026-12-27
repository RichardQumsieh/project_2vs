/**
 * Sophia Presentations & Documents Studio service:
 *  - Orchestrates LLM planning -> modest image generation -> .pptx / .docx / .pdf rendering
 *  - Persists every generated artifact (.pptx, .docx, .pdf, and slide/cover images)
 *    to Backblaze B2 / S3 via MediaVault (MEDIA_S3_* -> B2_* -> local disk fallback)
 *    and records durable metadata in SophiaArtifact DB when configured
 *  - Strictly owner-scoped metadata, images, and file downloads
 *  - Meters all generation via usage-meter (only after generation succeeds)
 */

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelClientConfig } from "./model-provider.js";
import type { MediaProvider } from "./sophia-media.js";
import {
  createLiveMediaVault,
  userDocArtifactKey,
  userDocImageKey,
  type MediaVault,
} from "./media-vault.js";
import {
  deleteGroupArtifacts,
  findDocMetaArtifact,
  listDocMetaArtifacts,
  persistArtifact,
  readArtifactBuffer,
  resolveArtifactSignedUrl,
} from "./artifact-storage.js";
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
const SAFE_SLOT = /^[a-zA-Z0-9_-]{1,40}$/;

export type StoredImageMeta = {
  mime: string;
  bytes: number;
  objectKey?: string;
  backend?: string;
};

export type StoredDocMeta = {
  id: string;
  userId: string;
  kind: "presentation" | "document";
  title: string;
  subtitle: string;
  language: "en" | "ar";
  theme: PresentationSpec["theme"];
  itemCount: number;
  files: Partial<Record<DocFileFormat, { bytes: number; filename: string; b2Key?: string; backend?: string }>>;
  images?: Record<string, StoredImageMeta>;
  createdAt: string;
  expiresAt: string;
  spec: PresentationSpec | DocumentSpec;
};

export type DocsServiceDeps = {
  dir?: string;
  vault?: MediaVault;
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

function mimeForFormat(fmt: DocFileFormat): string {
  return fmt === "pptx"
    ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    : fmt === "docx"
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : "application/pdf";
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
  readonly vault: MediaVault;

  constructor(dir?: string, vault?: MediaVault) {
    this.dir = dir ?? defaultDocsDir();
    this.vault = vault ?? createLiveMediaVault();
  }

  private itemDir(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error("Invalid document id");
    return path.join(this.dir, id);
  }

  async save(
    meta: StoredDocMeta,
    artifacts: Partial<Record<DocFileFormat, Uint8Array>>,
    images?: Record<string, { bytes: Uint8Array; mime: string }>,
  ): Promise<void> {
    const folder = this.itemDir(meta.id);
    await mkdir(folder, { recursive: true });

    // Persist slide / cover images first so meta.images is populated before metaJson is saved
    if (images && Object.keys(images).length > 0) {
      const imgDir = path.join(folder, "images");
      await mkdir(imgDir, { recursive: true });
      meta.images = meta.images ?? {};
      for (const [slot, img] of Object.entries(images)) {
        if (!SAFE_SLOT.test(slot) || !img.bytes || img.bytes.byteLength === 0) continue;
        await writeFile(path.join(imgDir, `${slot}.bin`), img.bytes);
        const key = userDocImageKey(meta.userId, meta.id, slot);
        const persisted = await persistArtifact({
          userId: meta.userId,
          kind: "doc_image",
          groupId: meta.id,
          slot: `img:${slot}`,
          title: meta.title,
          filename: `${slot}.png`,
          mimeType: img.mime || "image/png",
          bytes: img.bytes,
          objectKey: key,
          expiresAt: new Date(meta.expiresAt),
          vault: this.vault,
        });
        meta.images[slot] = {
          mime: img.mime || "image/png",
          bytes: img.bytes.byteLength,
          objectKey: persisted.objectKey ?? undefined,
          backend: persisted.backend,
        };
      }
    }

    const entries = Object.entries(artifacts) as Array<[DocFileFormat, Uint8Array | undefined]>;
    for (let i = 0; i < entries.length; i++) {
      const [fmt, bytes] = entries[i]!;
      if (!bytes) continue;
      await writeFile(path.join(folder, `artifact.${fmt}`), bytes);
      const key = userDocArtifactKey(meta.userId, meta.id, fmt);
      const persisted = await persistArtifact({
        userId: meta.userId,
        kind: meta.kind,
        groupId: meta.id,
        slot: fmt,
        title: meta.title,
        filename: meta.files[fmt]?.filename ?? `artifact.${fmt}`,
        mimeType: mimeForFormat(fmt),
        bytes,
        objectKey: key,
        metaJson: i === 0 ? JSON.stringify(meta) : null,
        expiresAt: new Date(meta.expiresAt),
        vault: this.vault,
      });
      if (meta.files[fmt]) {
        meta.files[fmt]!.b2Key = persisted.objectKey ?? undefined;
        meta.files[fmt]!.backend = persisted.backend;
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
      // Fallback to durable DB metadata if local disk was wiped on redeploy
      const row = await findDocMetaArtifact(id, userId);
      if (!row?.metaJson) return null;
      try {
        const meta = JSON.parse(row.metaJson) as StoredDocMeta;
        return meta.userId === userId ? meta : null;
      } catch {
        return null;
      }
    }
  }

  async readFileBytes(
    id: string,
    userId: string,
    format: DocFileFormat,
  ): Promise<{ bytes: Uint8Array; filename: string } | null> {
    const meta = await this.getMeta(id, userId);
    if (!meta || !meta.files[format]) return null;
    const filename = meta.files[format]!.filename;
    try {
      const buf = await readFile(path.join(this.itemDir(id), `artifact.${format}`));
      return { bytes: new Uint8Array(buf), filename };
    } catch {
      // Fallback to Backblaze / S3 vault
      const remoteKey = meta.files[format]!.b2Key;
      const remoteBytes = await readArtifactBuffer(remoteKey, this.vault);
      if (remoteBytes) return { bytes: remoteBytes, filename };
      return null;
    }
  }

  async readImageBytes(
    id: string,
    userId: string,
    slot: string,
  ): Promise<{ bytes: Uint8Array; mime: string } | null> {
    if (!SAFE_SLOT.test(slot)) return null;
    const meta = await this.getMeta(id, userId);
    const imgMeta = meta?.images?.[slot];
    if (!meta || !imgMeta) return null;
    try {
      const buf = await readFile(path.join(this.itemDir(id), "images", `${slot}.bin`));
      return { bytes: new Uint8Array(buf), mime: imgMeta.mime };
    } catch {
      const remoteBytes = await readArtifactBuffer(imgMeta.objectKey, this.vault);
      if (remoteBytes) return { bytes: remoteBytes, mime: imgMeta.mime };
      return null;
    }
  }

  async resolveSignedFileUrl(meta: StoredDocMeta, format: DocFileFormat): Promise<string | null> {
    const key = meta.files[format]?.b2Key;
    return resolveArtifactSignedUrl(key, this.vault, 60 * 60);
  }

  async resolveSpecWithImageUrls(meta: StoredDocMeta): Promise<PresentationSpec | DocumentSpec> {
    const images = meta.images;
    if (!images || Object.keys(images).length === 0) return meta.spec;

    const resolveSlotUrl = async (slot: string): Promise<string | undefined> => {
      const entry = images[slot];
      if (!entry) return undefined;
      const signed = await resolveArtifactSignedUrl(entry.objectKey, this.vault, 60 * 60);
      return signed ?? `/sophia/docs/${meta.id}/image/${slot}`;
    };

    if (meta.kind === "presentation") {
      const p = meta.spec as PresentationSpec;
      const slides = await Promise.all(
        p.slides.map(async (s, idx) => {
          const url = await resolveSlotUrl(`slide-${idx}`);
          return url ? { ...s, imageUrl: url } : s;
        }),
      );
      return { ...p, slides };
    } else {
      const d = meta.spec as DocumentSpec;
      const coverUrl = await resolveSlotUrl("cover");
      return coverUrl ? { ...d, coverImageUrl: coverUrl } : d;
    }
  }

  async listForUser(userId: string): Promise<SophiaDocSummary[]> {
    const byId = new Map<string, SophiaDocSummary>();
    try {
      const entries = await readdir(this.dir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isDirectory() || !SAFE_ID.test(e.name)) continue;
        const meta = await this.getMeta(e.name, userId);
        if (meta) byId.set(meta.id, toSummary(meta));
      }
    } catch {
      // Directory may not exist yet
    }

    // Merge durable DB records so history survives server redeploys
    const dbRows = await listDocMetaArtifacts(userId);
    for (const row of dbRows) {
      if (!row.groupId || byId.has(row.groupId) || !row.metaJson) continue;
      try {
        const meta = JSON.parse(row.metaJson) as StoredDocMeta;
        if (meta.userId === userId) byId.set(meta.id, toSummary(meta));
      } catch {
        // ignore malformed json
      }
    }

    return [...byId.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async remove(id: string, userId: string): Promise<boolean> {
    const meta = await this.getMeta(id, userId);
    if (!meta) return false;
    await rm(this.itemDir(id), { recursive: true, force: true }).catch(() => undefined);
    await deleteGroupArtifacts(id, userId, this.vault);
    return true;
  }
}

async function generateModestSlideImages(
  spec: PresentationSpec,
  provider: MediaProvider | null,
  userId: string,
  includeImages: boolean,
): Promise<{ map: SlideImageMap; raw: Record<string, { bytes: Uint8Array; mime: string }> }> {
  const map: SlideImageMap = new Map();
  const raw: Record<string, { bytes: Uint8Array; mime: string }> = {};
  if (!includeImages || !provider || !provider.supports("image")) return { map, raw };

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
      raw[`slide-${idx}`] = { bytes: img.bytes, mime: img.mime };
    } catch {
      // Never fail a presentation because an optional image failed
    }
  }
  return { map, raw };
}

export async function createPresentationArtifact(
  deps: DocsServiceDeps,
  userId: string,
  input: PlanPresentationInput & { includeImages?: boolean },
): Promise<SophiaDocDetail> {
  const spec = await planPresentationSpec(input, deps.modelConfig, userId);
  const { map: images, raw: rawImages } = await generateModestSlideImages(
    spec,
    deps.mediaProvider,
    userId,
    input.includeImages !== false,
  );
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

  const store = new SophiaDocsStore(deps.dir, deps.vault);
  await store.save(meta, { pptx: pptxBytes, ...(pdfBytes ? { pdf: pdfBytes } : {}) }, rawImages);

  meterUsage({
    feature: "sophia:docs:pptx",
    kind: "media",
    userId,
    bytes: pptxBytes.byteLength + (pdfBytes?.byteLength ?? 0),
  });

  const resolvedSpec = await store.resolveSpecWithImageUrls(meta);
  return { ...toSummary(meta), spec: resolvedSpec };
}

export async function createDocumentArtifact(
  deps: DocsServiceDeps,
  userId: string,
  input: PlanDocumentInput & { includeImages?: boolean },
): Promise<SophiaDocDetail> {
  const spec = await planDocumentSpec(input, deps.modelConfig, userId);
  const imageBundle: DocImageBundle = {};
  const rawImages: Record<string, { bytes: Uint8Array; mime: string }> = {};

  if (input.includeImages !== false && deps.mediaProvider?.supports("image") && spec.coverImagePrompt) {
    try {
      const img = await deps.mediaProvider.generateImage({
        prompt: spec.coverImagePrompt,
        aspectRatio: "16:9",
        user: userId,
      });
      imageBundle.cover = img.bytes;
      rawImages.cover = { bytes: img.bytes, mime: img.mime };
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

  const store = new SophiaDocsStore(deps.dir, deps.vault);
  await store.save(meta, { docx: docxBytes, ...(pdfBytes ? { pdf: pdfBytes } : {}) }, rawImages);

  meterUsage({
    feature: "sophia:docs:docx",
    kind: "media",
    userId,
    bytes: docxBytes.byteLength + (pdfBytes?.byteLength ?? 0),
  });

  const resolvedSpec = await store.resolveSpecWithImageUrls(meta);
  return { ...toSummary(meta), spec: resolvedSpec };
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
