import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  generateSecret,
  generateURI,
  verify,
} from "otplib";
import { env } from "./env.js";

const totpEncryptionKey = Buffer.from(
  env.TOTP_ENCRYPTION_KEY,
  "hex",
);

export function hashToken(token: string) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

export function createOpaqueToken() {
  return randomBytes(32).toString("base64url");
}

export function createRecoveryCodes() {
  return Array.from(
    { length: 10 },
    () => {
      const raw = randomBytes(10).toString("hex").toUpperCase();
      return [
        raw.slice(0, 4),
        raw.slice(4, 8),
        raw.slice(8, 12),
        raw.slice(12, 16),
        raw.slice(16, 20),
      ].join("-");
    },
  );
}

export function hashRecoveryCode(code: string) {
  return hashToken(
    code.replace(/[-\s]/g, "").toUpperCase(),
  );
}

export async function verifyTotp(
  secret: string,
  token: string,
) {
  if (!/^\d{6}$/.test(token)) {
    return false;
  }

  const result = await verify({
    secret,
    token,
    algorithm: "sha1",
    digits: 6,
    period: 30,
    epochTolerance: 30,
  });

  return result.valid;
}

export function beginTotpSetup(email: string) {
  const secret = generateSecret({ length: 20 });

  return {
    secret,
    otpauthUrl: generateURI({
      issuer: "Sophia",
      label: email,
      secret,
      algorithm: "sha1",
      digits: 6,
      period: 30,
    }),
  };
}

export function encryptTotpSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    totpEncryptionKey,
    iv,
  );

  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);

  return [
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptTotpSecret(encrypted: string) {
  const [ivPart, tagPart, ciphertextPart] =
    encrypted.split(".");

  if (!ivPart || !tagPart || !ciphertextPart) {
    throw new Error("Invalid encrypted TOTP secret");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    totpEncryptionKey,
    Buffer.from(ivPart, "base64url"),
  );

  decipher.setAuthTag(
    Buffer.from(tagPart, "base64url"),
  );

  return Buffer.concat([
    decipher.update(
      Buffer.from(ciphertextPart, "base64url"),
    ),
    decipher.final(),
  ]).toString("utf8");
}
