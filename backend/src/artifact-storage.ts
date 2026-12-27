/**
 * Unified durable artifact persistence layer for Sophia.
 *
 * Persists every generated artifact (pptx, docx, pdf, slide/cover images,
 * generated music/audio, images, videos) to Backblaze B2 / S3 via MediaVault
 * (MEDIA_S3_* first, falling back to B2_*, then local disk), and records
 * durable metadata in the SophiaArtifact Prisma table when DB is available.
 */

import { randomUUID } from "node:crypto";
import { createLiveMediaVault, type MediaVault, type VaultBackendKind } from "./media-vault.js";

export type ArtifactKind = "presentation" | "document" | "doc_image" | "music" | "image" | "video" | "figure";

export type PersistArtifactInput = {
  userId: string;
  kind: ArtifactKind;
  groupId?: string | null;
  slot?: string | null;
  title?: string | null;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  objectKey: string;
  metaJson?: string | null;
  expiresAt?: Date | null;
  vault?: MediaVault;
};

export type PersistedArtifact = {
  id: string;
  objectKey: string | null;
  backend: VaultBackendKind;
  bytes: number;
  signedUrl: string | null;
};

type ArtifactDbRow = {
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
};

async function getArtifactDelegate() {
  if (!process.env.DATABASE_URL) return null;
  try {
    const { prisma } = await import("./db.js");
    const delegate = (prisma as unknown as { sophiaArtifact?: Record<string, unknown> }).sophiaArtifact;
    return delegate ? (prisma as unknown as {
      sophiaArtifact: {
        upsert: (args: unknown) => Promise<ArtifactDbRow>;
        create: (args: unknown) => Promise<ArtifactDbRow>;
        findFirst: (args: unknown) => Promise<ArtifactDbRow | null>;
        findMany: (args: unknown) => Promise<ArtifactDbRow[]>;
        deleteMany: (args: unknown) => Promise<{ count: number }>;
      };
    }).sophiaArtifact : null;
  } catch {
    return null;
  }
}

export async function persistArtifact(input: PersistArtifactInput): Promise<PersistedArtifact> {
  const vault = input.vault ?? createLiveMediaVault();
  let storedKey: string | null = null;
  let backend: VaultBackendKind = "disk";
  let signedUrl: string | null = null;

  try {
    const uploaded = await vault.uploadBuffer(input.objectKey, input.bytes, input.mimeType);
    storedKey = uploaded.key;
    backend = uploaded.backend;
    if (backend === "s3") {
      signedUrl = await vault.getStreamUrl(uploaded.key, { expiresSeconds: 60 * 60 }).catch(() => null);
    }
  } catch (err) {
    console.warn("[artifact-storage] Vault upload failed, continuing with local fallback:", err instanceof Error ? err.message : String(err));
  }

  let id: string = randomUUID();
  const db = await getArtifactDelegate();
  if (db) {
    try {
      if (input.groupId && input.slot) {
        const row = await db.upsert({
          where: { groupId_slot: { groupId: input.groupId, slot: input.slot } },
          create: {
            id,
            userId: input.userId,
            kind: input.kind,
            groupId: input.groupId,
            slot: input.slot,
            title: input.title ?? null,
            filename: input.filename,
            mimeType: input.mimeType,
            bytes: input.bytes.byteLength,
            objectKey: storedKey,
            backend,
            metaJson: input.metaJson ?? null,
            expiresAt: input.expiresAt ?? null,
          },
          update: {
            title: input.title ?? null,
            filename: input.filename,
            mimeType: input.mimeType,
            bytes: input.bytes.byteLength,
            objectKey: storedKey,
            backend,
            metaJson: input.metaJson ?? null,
            expiresAt: input.expiresAt ?? null,
          },
        });
        id = row.id;
      } else {
        const row = await db.create({
          data: {
            id,
            userId: input.userId,
            kind: input.kind,
            groupId: input.groupId ?? null,
            slot: input.slot ?? null,
            title: input.title ?? null,
            filename: input.filename,
            mimeType: input.mimeType,
            bytes: input.bytes.byteLength,
            objectKey: storedKey,
            backend,
            metaJson: input.metaJson ?? null,
            expiresAt: input.expiresAt ?? null,
          },
        });
        id = row.id;
      }
    } catch {
      // Graceful fallback when DB is unavailable or migration not yet pushed
    }
  }

  return { id, objectKey: storedKey, backend, bytes: input.bytes.byteLength, signedUrl };
}

export async function resolveArtifactSignedUrl(
  objectKey: string | null | undefined,
  vault?: MediaVault,
  expiresSeconds = 60 * 60,
): Promise<string | null> {
  if (!objectKey) return null;
  const v = vault ?? createLiveMediaVault();
  if (v.backend !== "s3") return null;
  return v.getStreamUrl(objectKey, { expiresSeconds }).catch(() => null);
}

export async function readArtifactBuffer(
  objectKey: string | null | undefined,
  vault?: MediaVault,
): Promise<Uint8Array | null> {
  if (!objectKey) return null;
  const v = vault ?? createLiveMediaVault();
  if (!v.readBuffer) return null;
  return v.readBuffer(objectKey).catch(() => null);
}

export async function findUserArtifactById(id: string, userId: string): Promise<ArtifactDbRow | null> {
  const db = await getArtifactDelegate();
  if (!db) return null;
  try {
    return await db.findFirst({ where: { id, userId } });
  } catch {
    return null;
  }
}

export async function findDocMetaArtifact(docId: string, userId: string): Promise<ArtifactDbRow | null> {
  const db = await getArtifactDelegate();
  if (!db) return null;
  try {
    return await db.findFirst({ where: { groupId: docId, userId, metaJson: { not: null } } });
  } catch {
    return null;
  }
}

export async function listDocMetaArtifacts(userId: string): Promise<ArtifactDbRow[]> {
  const db = await getArtifactDelegate();
  if (!db) return [];
  try {
    return await db.findMany({
      where: { userId, kind: { in: ["presentation", "document"] }, metaJson: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 60,
    });
  } catch {
    return [];
  }
}

export async function deleteGroupArtifacts(groupId: string, userId: string, vault?: MediaVault): Promise<void> {
  const db = await getArtifactDelegate();
  if (!db) return;
  try {
    const rows = await db.findMany({ where: { groupId, userId } });
    const v = vault ?? createLiveMediaVault();
    for (const r of rows) {
      if (r.objectKey) {
        await v.deleteObject(r.objectKey).catch(() => undefined);
      }
    }
    await db.deleteMany({ where: { groupId, userId } });
  } catch {
    // ignore
  }
}
