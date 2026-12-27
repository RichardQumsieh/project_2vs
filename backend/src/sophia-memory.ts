import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const MEMORY_KINDS = ["fact", "preference", "tone", "interest"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export type MemoryNote = {
  kind: MemoryKind;
  text: string;
};

const SECRET = /password|passcode|seed phrase|private key|secret key|social security|credit card|\b\d{13,19}\b/i;

export function encryptMemoryText(text: string, keyHex: string) {
  const key = keyBuffer(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptMemoryText(payload: string, keyHex: string) {
  const key = keyBuffer(keyHex);
  const [ivPart, tagPart, ciphertextPart] = payload.split(".");
  if (!ivPart || !tagPart || !ciphertextPart) throw new Error("Memory ciphertext is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/** Notes Sophia may keep from a message the user typed to her. Secrets are dropped. */
export function extractMemory(text: string): MemoryNote[] {
  if (SECRET.test(text)) return [];
  const patterns: Array<{ kind: MemoryKind; expression: RegExp }> = [
    { kind: "tone", expression: /\bcall me\s+([^.!\n]{2,40})/i },
    { kind: "preference", expression: /\bi (?:like|love|prefer|enjoy|hate|don't like)\s+([^.!\n]{2,80})/i },
    { kind: "interest", expression: /\bi(?:'m| am) interested in\s+([^.!\n]{2,80})/i },
    { kind: "fact", expression: /\bi(?:'m| am)\s+([^.!\n]{2,80})/i },
  ];
  const notes: MemoryNote[] = [];
  for (const pattern of patterns) {
    const match = text.match(pattern.expression);
    const note = cleanNote(match?.[1] ?? "");
    if (!note || SECRET.test(note)) continue;
    if (pattern.kind === "fact" && /^interested\b/i.test(note)) continue;
    notes.push({ kind: pattern.kind, text: note });
    if (notes.length >= 3) break;
  }
  return notes;
}

export function acceptMemoryNote(value: unknown): MemoryNote | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  const text = cleanNote(typeof (value as { text?: unknown }).text === "string" ? (value as { text: string }).text : "");
  if (!isKind(kind) || !text || SECRET.test(text)) return null;
  return { kind, text };
}

export function mergeMemory(existing: MemoryNote[], additions: MemoryNote[]) {
  const seen = new Set(existing.map((note) => `${note.kind}:${note.text.toLowerCase()}`));
  const learned: MemoryNote[] = [];
  for (const note of additions) {
    const key = `${note.kind}:${note.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    learned.push(note);
    if (learned.length >= 4) break;
  }
  return learned;
}

function cleanNote(value: string) {
  const text = value.replace(/\s+/g, " ").replace(/[^\p{L}\p{N}\s'.-]/gu, "").trim();
  if (text.length < 2 || text.length > 200) return "";
  return text;
}

function isKind(value: unknown): value is MemoryKind {
  return typeof value === "string" && (MEMORY_KINDS as readonly string[]).includes(value);
}

function keyBuffer(keyHex: string) {
  if (!/^[\da-fA-F]{64}$/.test(keyHex)) throw new Error("Memory encryption key must be 32 bytes of hex.");
  return Buffer.from(keyHex, "hex");
}
