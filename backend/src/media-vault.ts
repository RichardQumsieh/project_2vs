/**
 * S3-compatible media vault for long videos (Backblaze B2, Cloudflare R2, AWS S3),
 * with automatic fallback to local disk when MEDIA_S3_* env vars are unset.
 *
 * Uses per-user object prefixes, multipart upload for large files, and short-lived
 * signed URLs for streaming playback.
 */

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, type ReadStream } from "node:fs";
import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { b2Configured, env, mediaS3Configured } from "./env.js";

const MULTIPART_PART_BYTES = 8 * 1024 * 1024; // 8 MiB (above S3/B2/R2 5 MiB minimum)
const DEFAULT_SIGNED_URL_SECONDS = 15 * 60; // 15 minutes

export type VaultBackendKind = "s3" | "disk" | "memory";

export type VaultS3Config = {
  endpoint: string;
  region: string;
  bucket: string;
  keyId: string;
  secret: string;
  publicBase?: string;
};

export type VaultUploadResult = {
  key: string;
  backend: VaultBackendKind;
  bytes: number;
};

export interface MediaVault {
  readonly backend: VaultBackendKind;
  uploadFile(key: string, filePath: string, contentType: string): Promise<VaultUploadResult>;
  uploadBuffer(key: string, bytes: Uint8Array, contentType: string): Promise<VaultUploadResult>;
  getStreamUrl(key: string, opts?: { expiresSeconds?: number; fallbackPath?: string }): Promise<string | null>;
  deleteObject(key: string): Promise<void>;
  /** Local disk / memory streaming helper for Range-capable fallback routes. */
  statLocal?(key: string): Promise<{ size: number } | null>;
  openLocalStream?(key: string, range?: { start: number; end: number }): ReadStream | null;
  readBuffer?(key: string): Promise<Uint8Array | null>;
}

const SAFE_SEGMENT = /[^A-Za-z0-9_-]/g;

export function safeVaultSegment(raw: string): string {
  const cleaned = raw.replace(SAFE_SEGMENT, "").slice(0, 64);
  if (!cleaned) throw new Error("Invalid vault key segment.");
  return cleaned;
}

/** Per-user object prefix so objects are isolated by owner. */
export function userVideoObjectKey(userId: string, jobId: string): string {
  return `users/${safeVaultSegment(userId)}/videos/${safeVaultSegment(jobId)}.mp4`;
}

export function userDocArtifactKey(userId: string, docId: string, format: string): string {
  return `users/${safeVaultSegment(userId)}/docs/${safeVaultSegment(docId)}/artifact.${safeVaultSegment(format)}`;
}

export function userDocImageKey(userId: string, docId: string, slot: string): string {
  return `users/${safeVaultSegment(userId)}/docs/${safeVaultSegment(docId)}/images/${safeVaultSegment(slot)}.png`;
}

export function userMusicAudioKey(userId: string, artifactId: string, ext = "mp3"): string {
  return `users/${safeVaultSegment(userId)}/music/${safeVaultSegment(artifactId)}.${safeVaultSegment(ext)}`;
}

export class S3MediaVault implements MediaVault {
  readonly backend: VaultBackendKind = "s3";
  private readonly client: S3Client;

  constructor(private readonly config: VaultS3Config, client?: S3Client) {
    this.client =
      client ??
      new S3Client({
        endpoint: config.endpoint,
        region: config.region,
        credentials: {
          accessKeyId: config.keyId,
          secretAccessKey: config.secret,
        },
        forcePathStyle: true,
        // Backblaze B2 & some S3-compatible providers reject default flexible checksum headers.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
  }

  async uploadBuffer(key: string, bytes: Uint8Array, contentType: string): Promise<VaultUploadResult> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
        ContentLength: bytes.byteLength,
      }),
    );
    return { key, backend: "s3", bytes: bytes.byteLength };
  }

  async uploadFile(key: string, filePath: string, contentType: string): Promise<VaultUploadResult> {
    const info = await stat(filePath);
    if (info.size <= MULTIPART_PART_BYTES) {
      const bytes = new Uint8Array(await readFile(filePath));
      return this.uploadBuffer(key, bytes, contentType);
    }

    const created = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    const uploadId = created.UploadId;
    if (!uploadId) throw new Error("S3 multipart upload did not return an UploadId.");

    const handle = await open(filePath, "r");
    const parts: { ETag: string; PartNumber: number }[] = [];
    try {
      let offset = 0;
      let partNumber = 1;
      while (offset < info.size) {
        const len = Math.min(MULTIPART_PART_BYTES, info.size - offset);
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await handle.read(buf, 0, len, offset);
        if (bytesRead <= 0) break;
        const body = bytesRead === len ? buf : buf.subarray(0, bytesRead);
        const uploaded = await this.client.send(
          new UploadPartCommand({
            Bucket: this.config.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumber: partNumber,
            Body: body,
            ContentLength: body.byteLength,
          }),
        );
        if (!uploaded.ETag) throw new Error(`Missing ETag for multipart part ${partNumber}.`);
        parts.push({ ETag: uploaded.ETag, PartNumber: partNumber });
        offset += bytesRead;
        partNumber += 1;
      }

      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts },
        }),
      );
      return { key, backend: "s3", bytes: info.size };
    } catch (error) {
      await this.client
        .send(
          new AbortMultipartUploadCommand({
            Bucket: this.config.bucket,
            Key: key,
            UploadId: uploadId,
          }),
        )
        .catch(() => undefined);
      throw error;
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  async getStreamUrl(key: string, opts?: { expiresSeconds?: number; fallbackPath?: string }): Promise<string | null> {
    if (this.config.publicBase) {
      const base = this.config.publicBase.replace(/\/+$/, "");
      return `${base}/${key.replace(/^\/+/, "")}`;
    }
    const expiresIn = Math.max(60, Math.min(3600, opts?.expiresSeconds ?? DEFAULT_SIGNED_URL_SECONDS));
    const command = new GetObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn });
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      }),
    );
  }

  async readBuffer(key: string): Promise<Uint8Array | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
        }),
      );
      if (!result.Body) return null;
      return new Uint8Array(await result.Body.transformToByteArray());
    } catch {
      return null;
    }
  }
}

export class DiskMediaVault implements MediaVault {
  readonly backend: VaultBackendKind = "disk";

  constructor(private readonly rootDir: string = path.join(env.SOPHIA_MEDIA_DIR || path.join(tmpdir(), "sophia-media"), "vault")) {}

  private resolveKey(key: string): string {
    const normalized = path.posix.normalize(key).replace(/^\/+/, "");
    if (!normalized || normalized.startsWith("..") || normalized.includes("../")) {
      throw new Error("Invalid vault object key.");
    }
    const full = path.resolve(this.rootDir, normalized);
    const rootResolved = path.resolve(this.rootDir);
    if (!full.startsWith(rootResolved + path.sep)) {
      throw new Error("Vault path escapes root directory.");
    }
    return full;
  }

  async uploadBuffer(key: string, bytes: Uint8Array): Promise<VaultUploadResult> {
    const target = this.resolveKey(key);
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, bytes, { mode: 0o600 });
    return { key, backend: "disk", bytes: bytes.byteLength };
  }

  async uploadFile(key: string, filePath: string): Promise<VaultUploadResult> {
    const target = this.resolveKey(key);
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const bytes = new Uint8Array(await readFile(filePath));
    await writeFile(target, bytes, { mode: 0o600 });
    return { key, backend: "disk", bytes: bytes.byteLength };
  }

  async getStreamUrl(_key: string, opts?: { expiresSeconds?: number; fallbackPath?: string }): Promise<string | null> {
    return opts?.fallbackPath ?? null;
  }

  async deleteObject(key: string): Promise<void> {
    const target = this.resolveKey(key);
    await rm(target, { force: true });
  }

  async statLocal(key: string): Promise<{ size: number } | null> {
    try {
      const info = await stat(this.resolveKey(key));
      return { size: info.size };
    } catch {
      return null;
    }
  }

  openLocalStream(key: string, range?: { start: number; end: number }): ReadStream | null {
    try {
      const target = this.resolveKey(key);
      return range ? createReadStream(target, { start: range.start, end: range.end }) : createReadStream(target);
    } catch {
      return null;
    }
  }

  async readBuffer(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.resolveKey(key)));
    } catch {
      return null;
    }
  }
}

export class MemoryMediaVault implements MediaVault {
  readonly backend: VaultBackendKind = "memory";
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async uploadBuffer(key: string, bytes: Uint8Array, contentType: string): Promise<VaultUploadResult> {
    this.objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    return { key, backend: "memory", bytes: bytes.byteLength };
  }

  async uploadFile(key: string, filePath: string, contentType: string): Promise<VaultUploadResult> {
    const bytes = new Uint8Array(await readFile(filePath));
    return this.uploadBuffer(key, bytes, contentType);
  }

  async getStreamUrl(key: string, opts?: { expiresSeconds?: number; fallbackPath?: string }): Promise<string | null> {
    if (!this.objects.has(key)) return null;
    return opts?.fallbackPath ?? `memory://${key}`;
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async statLocal(key: string): Promise<{ size: number } | null> {
    const item = this.objects.get(key);
    return item ? { size: item.bytes.byteLength } : null;
  }

  async readBuffer(key: string): Promise<Uint8Array | null> {
    return this.objects.get(key)?.bytes ?? null;
  }
}

let cachedVault: MediaVault | undefined;

export function createLiveMediaVault(): MediaVault {
  if (cachedVault) return cachedVault;
  if (
    mediaS3Configured &&
    env.MEDIA_S3_ENDPOINT &&
    env.MEDIA_S3_REGION &&
    env.MEDIA_S3_BUCKET &&
    env.MEDIA_S3_KEY_ID &&
    env.MEDIA_S3_SECRET
  ) {
    cachedVault = new S3MediaVault({
      endpoint: env.MEDIA_S3_ENDPOINT,
      region: env.MEDIA_S3_REGION,
      bucket: env.MEDIA_S3_BUCKET,
      keyId: env.MEDIA_S3_KEY_ID,
      secret: env.MEDIA_S3_SECRET,
      publicBase: env.MEDIA_PUBLIC_BASE,
    });
    return cachedVault;
  }
  if (
    b2Configured &&
    env.B2_ENDPOINT &&
    env.B2_REGION &&
    env.B2_BUCKET &&
    env.B2_KEY_ID &&
    env.B2_APPLICATION_KEY
  ) {
    cachedVault = new S3MediaVault({
      endpoint: env.B2_ENDPOINT,
      region: env.B2_REGION,
      bucket: env.B2_BUCKET,
      keyId: env.B2_KEY_ID,
      secret: env.B2_APPLICATION_KEY,
      publicBase: env.MEDIA_PUBLIC_BASE,
    });
    return cachedVault;
  }
  cachedVault = new DiskMediaVault();
  return cachedVault;
}
