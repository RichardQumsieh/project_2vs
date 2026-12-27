/**
 * Image and video generation for Sophia behind a provider interface.
 * xAI (grok-imagine) is the default provider; another provider can implement
 * MediaProvider and be passed to the routes instead.
 *
 * Generated files are kept in temporary server storage (MediaStore) and served
 * to the signed-in owner only, for a limited time.
 */

import { mkdir, readFile, rm, writeFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { meterUsage } from "./usage-meter.js";
import { redact } from "./sophia-errors.js";

export type MediaKind = "image" | "video";
export type AspectRatio = "1:1" | "16:9" | "9:16" | "4:3" | "3:4";

export const MEDIA_LIMITS = {
  /** Chat photo attachments are capped at 6 MB (frontend/lib/crypto/media.ts). */
  maxImageBytes: 6_000_000,
  /** Encrypted chat videos are capped at 6.5 MB (frontend/lib/crypto/video.ts). */
  maxVideoBytes: 6_400_000,
  /** Download cap from the provider, so a runaway file cannot fill the disk. */
  maxDownloadBytes: 40_000_000,
  minVideoSeconds: 2,
  maxVideoSeconds: 10,
  defaultVideoSeconds: 6,
  /** Hours a generated file stays downloadable (saved items stay 30 days). */
  ttlHours: 24,
  savedTtlHours: 24 * 30,
  imagesPerHour: 20,
  videosPerHour: 6,
} as const;

export type MediaErrorCode =
  | "media_unconfigured"
  | "media_unsupported"
  | "media_refused"
  | "media_auth"
  | "media_credits"
  | "media_rate_limited"
  | "media_not_found"
  | "media_failed"
  | "media_too_large";

export class MediaError extends Error {
  constructor(public code: MediaErrorCode, message: string) {
    super(message);
    this.name = "MediaError";
  }
}

export const MEDIA_ERROR_COPY: Record<MediaErrorCode, string> = {
  media_unconfigured: "Image and video generation isn't set up on the server (no media API key).",
  media_unsupported: "This media provider can't make that kind of file.",
  media_refused: "The image provider refused that request under its content policy.",
  media_auth: "The media API key was rejected by the provider.",
  media_credits: "The media provider says the account is out of credits or over its spending limit.",
  media_rate_limited: "Too many media requests right now. Try again in a little while.",
  media_not_found: "The media model id isn't available on this account.",
  media_failed: "The provider couldn't finish that file.",
  media_too_large: "The generated file is too large to handle.",
};

export type ImageResult = { bytes: Uint8Array; mime: string; model: string };
export type VideoStart = { requestId: string; model: string };
export type VideoPoll =
  | { status: "pending"; progress: number }
  | { status: "done"; url: string; durationSeconds: number | null; model: string }
  | { status: "failed"; code: MediaErrorCode; message: string };

export interface MediaProvider {
  readonly id: string;
  readonly imageModel: string;
  readonly videoModel: string;
  supports(kind: MediaKind): boolean;
  generateImage(input: { prompt: string; aspectRatio?: AspectRatio; user?: string }): Promise<ImageResult>;
  startVideo(input: { prompt: string; durationSeconds: number; aspectRatio?: AspectRatio; image?: { bytes: Uint8Array; mime: string }; user?: string }): Promise<VideoStart>;
  pollVideo(requestId: string): Promise<VideoPoll>;
  download(url: string): Promise<{ bytes: Uint8Array; mime: string }>;
}

export function classifyMediaFailure(status: number, body: string): MediaErrorCode {
  if (/moderat|content polic|safety|violat|not allowed|prohibited|refus|inappropriate/i.test(body)) return "media_refused";
  if (status === 401 || status === 403 && /key|auth|unauthori/i.test(body)) return "media_auth";
  if (status === 402 || /credit|billing|spending limit|insufficient|quota/i.test(body)) return "media_credits";
  if (status === 429) return "media_rate_limited";
  if (status === 404 || /model[^.]*(not found|does not exist)/i.test(body)) return "media_not_found";
  if (status === 403) return "media_auth";
  return "media_failed";
}

export type XaiMediaConfig = {
  apiKey?: string;
  baseUrl?: string;
  imageModel?: string;
  videoModel?: string;
  videoResolution?: "480p" | "720p" | "1080p";
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/** xAI image and video generation (https://docs.x.ai, /v1/images/generations and /v1/videos). */
export class XaiMediaProvider implements MediaProvider {
  readonly id = "xai";
  readonly imageModel: string;
  readonly videoModel: string;
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: XaiMediaConfig) {
    this.imageModel = config.imageModel || "grok-imagine-image-2.0";
    this.videoModel = config.videoModel || "grok-imagine-video-1.5";
    this.base = (config.baseUrl || "https://api.x.ai/v1").replace(/\/+$/, "");
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  supports(kind: MediaKind) {
    return Boolean(this.config.apiKey) && (kind === "image" || kind === "video");
  }

  private async call(pathname: string, init: { method: "GET" | "POST"; body?: unknown; timeoutMs?: number }) {
    if (!this.config.apiKey) throw new MediaError("media_unconfigured", MEDIA_ERROR_COPY.media_unconfigured);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}${pathname}`, {
        method: init.method,
        redirect: "error",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.config.apiKey}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(init.timeoutMs ?? this.config.timeoutMs ?? 90_000),
      });
    } catch (error) {
      throw new MediaError("media_failed", `The media provider could not be reached (${error instanceof Error ? error.name : "network"}).`);
    }
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      const code = classifyMediaFailure(response.status, text);
      const detail = redact(text, 240);
      throw new MediaError(code, code === "media_refused" ? `${MEDIA_ERROR_COPY.media_refused}${detail ? ` (${detail})` : ""}` : MEDIA_ERROR_COPY[code]);
    }
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new MediaError("media_failed", "The media provider sent an unreadable response.");
    }
  }

  async generateImage(input: { prompt: string; aspectRatio?: AspectRatio; user?: string }): Promise<ImageResult> {
    meterUsage({ feature: "ai:image", kind: "media" });
    const payload = await this.call("/images/generations", {
      method: "POST",
      body: {
        model: this.imageModel,
        prompt: input.prompt,
        n: 1,
        response_format: "b64_json",
        resolution: "1k",
        ...(input.aspectRatio ? { aspect_ratio: input.aspectRatio } : {}),
        ...(input.user ? { user: input.user } : {}),
      },
    });
    const first = Array.isArray(payload.data) ? payload.data[0] as Record<string, unknown> | undefined : undefined;
    if (!first) throw new MediaError("media_refused", MEDIA_ERROR_COPY.media_refused);
    if (typeof first.b64_json === "string" && first.b64_json) {
      const bytes = new Uint8Array(Buffer.from(first.b64_json, "base64"));
      return { bytes, mime: typeof first.mime_type === "string" ? first.mime_type : sniffMime(bytes), model: this.imageModel };
    }
    if (typeof first.url === "string" && first.url) {
      const downloaded = await this.download(first.url);
      return { ...downloaded, model: this.imageModel };
    }
    throw new MediaError("media_refused", MEDIA_ERROR_COPY.media_refused);
  }

  async startVideo(input: { prompt: string; durationSeconds: number; aspectRatio?: AspectRatio; image?: { bytes: Uint8Array; mime: string }; user?: string }): Promise<VideoStart> {
    const payload = await this.call("/videos/generations", {
      method: "POST",
      timeoutMs: 30_000,
      body: {
        model: this.videoModel,
        prompt: input.prompt,
        duration: input.durationSeconds,
        resolution: this.config.videoResolution ?? "480p",
        ...(input.aspectRatio ? { aspect_ratio: input.aspectRatio } : {}),
        ...(input.image ? { image: { url: `data:${input.image.mime};base64,${Buffer.from(input.image.bytes).toString("base64")}` } } : {}),
        ...(input.user ? { user: input.user } : {}),
      },
    });
    const requestId = typeof payload.request_id === "string" ? payload.request_id : "";
    if (!requestId) throw new MediaError("media_failed", "The video provider didn't return a request id.");
    return { requestId, model: this.videoModel };
  }

  async pollVideo(requestId: string): Promise<VideoPoll> {
    const payload = await this.call(`/videos/${encodeURIComponent(requestId)}`, { method: "GET", timeoutMs: 20_000 });
    const status = String(payload.status ?? "pending");
    if (status === "done") {
      const video = payload.video && typeof payload.video === "object" ? payload.video as Record<string, unknown> : {};
      if (video.respect_moderation === false || typeof video.url !== "string" || !video.url) {
        return { status: "failed", code: "media_refused", message: MEDIA_ERROR_COPY.media_refused };
      }
      return { status: "done", url: video.url, durationSeconds: typeof video.duration === "number" ? video.duration : null, model: String(payload.model ?? this.videoModel) };
    }
    if (status === "failed" || status === "expired") {
      const error = payload.error && typeof payload.error === "object" ? payload.error as Record<string, unknown> : {};
      const message = typeof error.message === "string" ? error.message : `The video ${status}.`;
      const code = classifyMediaFailure(error.code === "permission_denied" ? 403 : 500, message);
      return { status: "failed", code: code === "media_auth" ? "media_refused" : code, message: redact(message, 240) };
    }
    const progress = typeof payload.progress === "number" ? Math.max(0, Math.min(99, Math.round(payload.progress))) : 0;
    return { status: "pending", progress };
  }

  async download(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new MediaError("media_failed", "The provider returned an invalid file link.");
    }
    if (parsed.protocol !== "https:") throw new MediaError("media_failed", "The provider returned an insecure file link.");
    let response: Response;
    try {
      response = await this.fetchImpl(parsed.toString(), { signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new MediaError("media_failed", "The generated file could not be downloaded.");
    }
    if (!response.ok) throw new MediaError("media_failed", "The generated file could not be downloaded.");
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MEDIA_LIMITS.maxDownloadBytes) throw new MediaError("media_too_large", MEDIA_ERROR_COPY.media_too_large);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MEDIA_LIMITS.maxDownloadBytes) throw new MediaError("media_too_large", MEDIA_ERROR_COPY.media_too_large);
    return { bytes, mime: response.headers.get("content-type")?.split(";")[0]?.trim() || sniffMime(bytes) };
  }
}

export function sniffMime(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return "video/mp4";
  return "application/octet-stream";
}

/** Temporary storage for generated files. */
export interface MediaStore {
  put(id: string, bytes: Uint8Array): Promise<void>;
  get(id: string): Promise<Uint8Array | null>;
  delete(id: string): Promise<void>;
  sweep(olderThanMs: number, keepIds?: ReadonlySet<string>): Promise<number>;
}

const SAFE_ID = /^[0-9a-f-]{36}$/i;

export class DiskMediaStore implements MediaStore {
  constructor(private readonly dir: string = path.join(tmpdir(), "sophia-media")) {}
  private file(id: string) {
    if (!SAFE_ID.test(id)) throw new Error("Invalid media id.");
    return path.join(this.dir, `${id}.bin`);
  }
  async put(id: string, bytes: Uint8Array) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(this.file(id), bytes, { mode: 0o600 });
  }
  async get(id: string) {
    try {
      return new Uint8Array(await readFile(this.file(id)));
    } catch {
      return null;
    }
  }
  async delete(id: string) {
    await rm(this.file(id), { force: true });
  }
  async sweep(olderThanMs: number, keepIds?: ReadonlySet<string>) {
    let removed = 0;
    let names: string[] = [];
    try {
      names = await readdir(this.dir);
    } catch {
      return 0;
    }
    const cutoff = Date.now() - olderThanMs;
    for (const name of names) {
      const full = path.join(this.dir, name);
      const info = await stat(full).catch(() => null);
      if (keepIds?.has(name.replace(/\.bin$/, ""))) continue;
      if (info && info.mtimeMs < cutoff) {
        await rm(full, { force: true });
        removed += 1;
      }
    }
    return removed;
  }
}

/** In-memory store for tests. */
export class MemoryMediaStore implements MediaStore {
  readonly files = new Map<string, Uint8Array>();
  async put(id: string, bytes: Uint8Array) { this.files.set(id, bytes); }
  async get(id: string) { return this.files.get(id) ?? null; }
  async delete(id: string) { this.files.delete(id); }
  async sweep() { return 0; }
}
