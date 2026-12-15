import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { b2Configured, env } from "./env.js";

/**
 * Glow media in the same Backblaze B2 (S3 API) bucket as chat media, under glows/.
 * Uploads are multipart so a video goes up in resumable 16 MiB parts straight
 * from the phone to the bucket; the API only hands out short-lived signed part URLs.
 */
export type GlowStorage = {
  configured(): boolean;
  start(objectKey: string, mime: string): Promise<string>;
  partUrls(objectKey: string, uploadId: string, partNumbers: number[]): Promise<{ partNumber: number; url: string }[]>;
  listParts(objectKey: string, uploadId: string): Promise<{ partNumber: number; etag: string; size: number }[]>;
  complete(objectKey: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void>;
  abort(objectKey: string, uploadId: string): Promise<void>;
  size(objectKey: string): Promise<number | null>;
  remove(objectKey: string): Promise<void>;
  downloadUrl(objectKey: string, expiresSeconds: number, mime: string): Promise<string>;
  /** Reads the object (or one inclusive byte range of it) as a stream, for the video route. */
  read(objectKey: string, range?: { start: number; end: number }): Promise<NodeJS.ReadableStream | Uint8Array>;
};

const PART_URL_SECONDS = 30 * 60;
let client: S3Client | undefined;

function bucket() {
  if (!b2Configured || !env.B2_BUCKET) throw new Error("Media storage is not configured on this server.");
  return env.B2_BUCKET;
}

function s3() {
  if (client) return client;
  bucket();
  client = new S3Client({
    endpoint: env.B2_ENDPOINT,
    region: env.B2_REGION,
    credentials: { accessKeyId: env.B2_KEY_ID!, secretAccessKey: env.B2_APPLICATION_KEY! },
    forcePathStyle: true,
    // AWS SDK 3.729+ adds CRC32 checksums by default: presigned part URLs then carry the CRC of an
    // empty body and GETs ask for x-amz-checksum-mode. Backblaze B2 (and other S3-compatible
    // stores) don't implement those, so only send checksums when an operation requires them.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

export const bucketGlowStorage: GlowStorage = {
  configured: () => b2Configured,
  async start(objectKey, mime) {
    const result = await s3().send(new CreateMultipartUploadCommand({ Bucket: bucket(), Key: objectKey, ContentType: mime }));
    if (!result.UploadId) throw new Error("The bucket did not start the upload");
    return result.UploadId;
  },
  async partUrls(objectKey, uploadId, partNumbers) {
    return Promise.all(partNumbers.map(async (partNumber) => ({
      partNumber,
      url: await getSignedUrl(s3(), new UploadPartCommand({ Bucket: bucket(), Key: objectKey, UploadId: uploadId, PartNumber: partNumber }), { expiresIn: PART_URL_SECONDS }),
    })));
  },
  async listParts(objectKey, uploadId) {
    const parts: { partNumber: number; etag: string; size: number }[] = [];
    let marker: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const result = await s3().send(new ListPartsCommand({ Bucket: bucket(), Key: objectKey, UploadId: uploadId, PartNumberMarker: marker }));
      for (const part of result.Parts ?? []) {
        if (part.PartNumber && part.ETag) parts.push({ partNumber: part.PartNumber, etag: part.ETag, size: part.Size ?? 0 });
      }
      if (!result.IsTruncated || !result.NextPartNumberMarker) break;
      marker = result.NextPartNumberMarker;
    }
    return parts;
  },
  async complete(objectKey, uploadId, parts) {
    await s3().send(new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: objectKey,
      UploadId: uploadId,
      MultipartUpload: { Parts: [...parts].sort((a, b) => a.partNumber - b.partNumber).map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
    }));
  },
  async abort(objectKey, uploadId) {
    await s3().send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: objectKey, UploadId: uploadId }));
  },
  async size(objectKey) {
    try {
      const head = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: objectKey }));
      return head.ContentLength ?? null;
    } catch {
      return null;
    }
  },
  async remove(objectKey) {
    await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: objectKey }));
  },
  async downloadUrl(objectKey, expiresSeconds, mime) {
    // Serve with the Glow's real type so players never have to sniff a generic octet-stream.
    const contentType = /^(image|video)\/[a-z0-9.+-]+$/i.test(mime) ? mime : undefined;
    return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: objectKey, ResponseContentType: contentType }), { expiresIn: expiresSeconds });
  },
  async read(objectKey, range) {
    const result = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: objectKey, Range: range ? "bytes=" + range.start + "-" + range.end : undefined }));
    if (!result.Body) throw new Error("The bucket returned no body");
    return result.Body as NodeJS.ReadableStream;
  },
};
