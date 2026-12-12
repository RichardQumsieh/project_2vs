import JSZip from "jszip";
import { DOC_LIMITS, DocError } from "./limits";

type Limits = { maxZipEntries: number; maxZipEntryBytes: number; maxZipTotalBytes: number; maxZipRatio: number };

export type ZipEntryInfo = { name: string; compressed: number; uncompressed: number; encrypted: boolean };

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 22 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
}

/**
 * Reads the zip central directory WITHOUT inflating anything and enforces the guards on what the
 * archive declares: entry count, per-entry and total uncompressed size, and compression ratio.
 */
export function inspectZip(bytes: Uint8Array, limits: Limits = DOC_LIMITS): ZipEntryInfo[] {
  if (!looksLikeZip(bytes)) throw new DocError("corrupt");
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= floor; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) { eocd = i; break; }
  }
  if (eocd === -1) throw new DocError("corrupt");
  const count = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  const cdOffset = u32(bytes, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new DocError("zip_bomb", "zip64 is not supported");
  if (count > limits.maxZipEntries) throw new DocError("zip_bomb", "too many entries");
  if (cdOffset + cdSize > bytes.length) throw new DocError("corrupt");
  const entries: ZipEntryInfo[] = [];
  let total = 0;
  let o = cdOffset;
  for (let k = 0; k < count; k++) {
    if (o + 46 > bytes.length || u32(bytes, o) !== 0x02014b50) throw new DocError("corrupt");
    const flags = u16(bytes, o + 8);
    const compressed = u32(bytes, o + 20);
    const uncompressed = u32(bytes, o + 24);
    const nameLen = u16(bytes, o + 28);
    const extraLen = u16(bytes, o + 30);
    const commentLen = u16(bytes, o + 32);
    if (compressed === 0xffffffff || uncompressed === 0xffffffff) throw new DocError("zip_bomb", "zip64 entry");
    const name = utf8(bytes.subarray(o + 46, o + 46 + nameLen));
    if (uncompressed > limits.maxZipEntryBytes) throw new DocError("zip_bomb", "entry too large");
    if (uncompressed > 1_000_000 && uncompressed / Math.max(1, compressed) > limits.maxZipRatio) throw new DocError("zip_bomb", "ratio");
    total += uncompressed;
    if (total > limits.maxZipTotalBytes) throw new DocError("zip_bomb", "archive too large when unpacked");
    entries.push({ name, compressed, uncompressed, encrypted: (flags & 1) === 1 });
    o += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

type InternalStream = {
  on(event: "data", cb: (chunk: Uint8Array) => void): InternalStream;
  on(event: "end", cb: () => void): InternalStream;
  on(event: "error", cb: (error: Error) => void): InternalStream;
  resume(): InternalStream;
  pause(): InternalStream;
};

export type SafeZip = {
  entries: ZipEntryInfo[];
  names: string[];
  has(name: string): boolean;
  /** Inflates one entry, aborting as soon as it exceeds maxBytes (guards against lying headers). */
  readBytes(name: string, maxBytes?: number): Promise<Uint8Array>;
  readText(name: string, maxBytes?: number): Promise<string>;
  /** Inflates every entry once with the counters on; call before handing the bytes to another unzipper. */
  verifyAll(): Promise<void>;
};

export async function openZipSafe(bytes: Uint8Array, limits: Limits = DOC_LIMITS): Promise<SafeZip> {
  const entries = inspectZip(bytes, limits);
  if (entries.some((e) => e.encrypted)) throw new DocError("encrypted");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new DocError("corrupt");
  }
  const byName = new Map(entries.map((e) => [e.name, e]));
  let inflated = 0;

  function readBytes(name: string, maxBytes = limits.maxZipEntryBytes): Promise<Uint8Array> {
    const file = zip.file(name);
    const info = byName.get(name);
    if (!file || !info) return Promise.reject(new DocError("corrupt", "missing part " + name));
    return new Promise<Uint8Array>((resolve, reject) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      let done = false;
      const fail = (error: Error) => { if (!done) { done = true; reject(error); } };
      const stream = (file as unknown as { internalStream(type: "uint8array"): InternalStream }).internalStream("uint8array");
      stream
        .on("data", (chunk) => {
          if (done) return;
          size += chunk.length;
          inflated += chunk.length;
          if (size > maxBytes || size > limits.maxZipEntryBytes || inflated > limits.maxZipTotalBytes) {
            stream.pause();
            fail(new DocError("zip_bomb", "inflated past the limit"));
            return;
          }
          chunks.push(chunk);
        })
        .on("error", () => fail(new DocError("corrupt")))
        .on("end", () => {
          if (done) return;
          done = true;
          const out = new Uint8Array(size);
          let at = 0;
          for (const c of chunks) { out.set(c, at); at += c.length; }
          resolve(out);
        })
        .resume();
    });
  }

  return {
    entries,
    names: entries.map((e) => e.name),
    has: (name) => byName.has(name),
    readBytes,
    async readText(name, maxBytes = DOC_LIMITS.maxXmlBytes) {
      const data = await readBytes(name, maxBytes);
      return utf8(data);
    },
    async verifyAll() {
      inflated = 0;
      for (const e of entries) {
        if (e.name.endsWith("/")) continue;
        await readBytes(e.name);
      }
      inflated = 0;
    },
  };
}

/** UTF-8 (with optional BOM) to string without relying on TextDecoder, which Hermes may lack. */
export function utf8(data: Uint8Array): string {
  let s = "";
  let i = data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? 3 : 0;
  const parts: string[] = [];
  const units: number[] = [];
  while (i < data.length) {
    const b = data[i]!;
    let cp = b;
    let need = 0;
    if (b >= 0xc2 && b <= 0xdf) { need = 1; cp = b & 0x1f; }
    else if (b >= 0xe0 && b <= 0xef) { need = 2; cp = b & 0x0f; }
    else if (b >= 0xf0 && b <= 0xf4) { need = 3; cp = b & 0x07; }
    else if (b >= 0x80) { cp = 0xfffd; }
    let ok = true;
    for (let k = 1; k <= need; k++) {
      const c = data[i + k];
      if (c === undefined || (c & 0xc0) !== 0x80) { ok = false; break; }
      cp = (cp << 6) | (c & 0x3f);
    }
    if (!ok || cp > 0x10ffff) { cp = 0xfffd; need = 0; }
    i += need + 1;
    if (cp > 0xffff) { const v = cp - 0x10000; units.push(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)); }
    else units.push(cp);
    if (units.length >= 8192) { parts.push(String.fromCharCode.apply(null, units as unknown as number[])); units.length = 0; }
  }
  if (units.length) parts.push(String.fromCharCode.apply(null, units as unknown as number[]));
  s = parts.join("");
  return s;
}
