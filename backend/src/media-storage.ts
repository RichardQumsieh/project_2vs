import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { b2Configured, env } from "./env.js";

const uploadUrlExpiresSeconds = 5 * 60;
const downloadUrlExpiresSeconds = 5 * 60;

let client: S3Client | undefined;

function requireB2() {
  if (
    !b2Configured ||
    !env.B2_ENDPOINT ||
    !env.B2_REGION ||
    !env.B2_BUCKET ||
    !env.B2_KEY_ID ||
    !env.B2_APPLICATION_KEY
  ) {
    throw new Error("Media storage is not configured on this server.");
  }

  return {
    endpoint: env.B2_ENDPOINT,
    region: env.B2_REGION,
    bucket: env.B2_BUCKET,
    keyId: env.B2_KEY_ID,
    applicationKey: env.B2_APPLICATION_KEY,
  };
}

function s3() {
  if (client) {
    return client;
  }

  const config = requireB2();
  client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.keyId,
      secretAccessKey: config.applicationKey,
    },
    forcePathStyle: true,
    // See glow-storage.ts: B2 doesn't implement the SDK's default flexible checksums.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

export async function applyBucketCors() {
  const config = requireB2();
  const allowedOrigins = ["*"];
  try {
    const origin = new URL(env.FRONTEND_ORIGIN).origin;
    if (!allowedOrigins.includes(origin)) {
      allowedOrigins.push(origin);
    }
  } catch {
    // ignore invalid frontend origin
  }

  await s3().send(
    new PutBucketCorsCommand({
      Bucket: config.bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: allowedOrigins,
            AllowedMethods: ["GET", "PUT", "HEAD"],
            AllowedHeaders: ["*"],
            ExposeHeaders: ["ETag", "Content-Length"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
}

export async function createMediaUploadUrl(objectKey: string, byteSize: number) {
  const config = requireB2();
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: objectKey,
    ContentType: "application/octet-stream",
    ContentLength: byteSize,
  });
  return getSignedUrl(s3(), command, { expiresIn: uploadUrlExpiresSeconds });
}

export async function createMediaDownloadUrl(objectKey: string) {
  const config = requireB2();
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: objectKey,
  });
  return getSignedUrl(s3(), command, { expiresIn: downloadUrlExpiresSeconds });
}

/** Server-side upload of a small public object (profile and cover photos). */
export async function putMediaObject(objectKey: string, bytes: Uint8Array, contentType: string) {
  const config = requireB2();
  await s3().send(new PutObjectCommand({
    Bucket: config.bucket,
    Key: objectKey,
    Body: bytes,
    ContentType: contentType,
    ContentLength: bytes.byteLength,
  }));
}

export async function deleteMediaObject(objectKey: string) {
  const config = requireB2();
  await s3().send(new DeleteObjectCommand({ Bucket: config.bucket, Key: objectKey }));
}

/** Server-side read of a stored object (used to stream shared music through access-checked routes). */
export async function getMediaObject(objectKey: string): Promise<Uint8Array | null> {
  const config = requireB2();
  try {
    const result = await s3().send(new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }));
    if (!result.Body) return null;
    return await result.Body.transformToByteArray();
  } catch (error) {
    if ((error as { name?: string }).name === "NoSuchKey") return null;
    throw error;
  }
}
