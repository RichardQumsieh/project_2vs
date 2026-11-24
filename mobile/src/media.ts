// Inline crypto byte helpers (no cross-workspace imports on EAS)
function randomBytes(length: number): Uint8Array {
  const result = new Uint8Array(length);
  crypto.getRandomValues(result);
  return result;
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

function b64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const maxPhotoBytes = 6_000_000;
export const allowedPhotoMimes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export type AllowedPhotoMime = (typeof allowedPhotoMimes)[number];

export type EncryptedPhoto = {
  ciphertext: Uint8Array;
  key: string;
  nonce: string;
  mime: AllowedPhotoMime;
  width?: number;
  height?: number;
};

export function downloadBinary(url: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (xhr.response instanceof ArrayBuffer) {
          resolve(new Uint8Array(xhr.response));
        } else if (ArrayBuffer.isView(xhr.response)) {
          const view = xhr.response as ArrayBufferView;
          resolve(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        } else {
          reject(new Error("The downloaded file had an unexpected format."));
        }
      } else {
        reject(new Error(`Download failed with status ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("The photo could not be downloaded. Check your connection."));
    xhr.ontimeout = () => reject(new Error("The photo download timed out."));
    xhr.send();
  });
}

export function uploadBinary(
  url: string,
  data: Uint8Array,
  headers: Record<string, string>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("The photo could not be uploaded. Check your connection."));
    xhr.ontimeout = () => reject(new Error("The photo upload timed out."));
    xhr.send(data);
  });
}

function sniffPhotoMime(bytes: Uint8Array): AllowedPhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export async function encryptPhotoBytes(
  bytes: Uint8Array,
  mime: AllowedPhotoMime,
): Promise<EncryptedPhoto> {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const nonce = randomBytes(12);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: asBufferSource(nonce) },
      key,
      asBufferSource(bytes),
    ),
  );
  const exported = new Uint8Array(await crypto.subtle.exportKey("raw", key));

  return {
    ciphertext,
    key: bytesToB64(exported),
    nonce: bytesToB64(nonce),
    mime,
  };
}

export type PhotoInput = string | { uri: string; base64?: string | null };

export async function encryptPhotoFile(
  input: PhotoInput,
): Promise<EncryptedPhoto & { fileName: string }> {
  const uri = typeof input === "string" ? input : input.uri;
  const base64Input = typeof input === "object" ? input.base64 : undefined;

  let bytes: Uint8Array;
  if (base64Input) {
    bytes = b64ToBytes(base64Input);
  } else {
    bytes = await downloadBinary(uri);
  }

  if (bytes.length > maxPhotoBytes) {
    throw new Error("Photos must be 6 MB or smaller.");
  }
  const mime = sniffPhotoMime(bytes);
  if (!mime) {
    throw new Error("Use a JPEG, PNG, WebP, or GIF photo.");
  }
  const encrypted = await encryptPhotoBytes(bytes, mime);
  const fileName = uri.split("/").pop() || "photo";
  return { ...encrypted, fileName };
}

export async function decryptPhotoBytes(
  ciphertext: Uint8Array,
  keyB64: string,
  nonceB64: string,
  mime: AllowedPhotoMime,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    asBufferSource(b64ToBytes(keyB64)),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBufferSource(b64ToBytes(nonceB64)) },
      key,
      asBufferSource(ciphertext),
    ),
  );
  return plaintext;
}

export function photoDataUri(bytes: Uint8Array, mime: AllowedPhotoMime): string {
  return `data:${mime};base64,${bytesToB64(bytes)}`;
}

function asBufferSource(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

export const imagePayloadPrefix = "PM1IMG:";
export const albumPayloadPrefix = "PM1ALB:";

export type ImagePayload = {
  id: string;
  k: string;
  n: string;
  mime: AllowedPhotoMime;
  w?: number;
  h?: number;
  bytes: number;
  caption?: string;
};

export type AlbumPayload = {
  items: ImagePayload[];
  caption?: string;
};

export function parseImagePayload(plaintext: string): ImagePayload | null {
  if (!plaintext.startsWith(imagePayloadPrefix)) return null;
  try {
    const json = JSON.parse(plaintext.slice(imagePayloadPrefix.length));
    if (
      typeof json.id !== "string" ||
      typeof json.k !== "string" ||
      typeof json.n !== "string" ||
      typeof json.bytes !== "number"
    ) {
      return null;
    }
    return {
      id: json.id,
      k: json.k,
      n: json.n,
      mime: json.mime as AllowedPhotoMime,
      w: json.w,
      h: json.h,
      bytes: json.bytes,
      caption: json.caption,
    };
  } catch {
    return null;
  }
}

export function encodeImagePayload(
  payload: Omit<ImagePayload, "type"> & { type: "image" },
): string {
  return `${imagePayloadPrefix}${JSON.stringify(payload)}`;
}

export function parseAlbumPayload(plaintext: string): AlbumPayload | null {
  if (!plaintext.startsWith(albumPayloadPrefix)) return null;
  try {
    const json = JSON.parse(plaintext.slice(albumPayloadPrefix.length));
    if (!Array.isArray(json.items) || json.items.length === 0) return null;
    return {
      items: json.items.map((item: Record<string, unknown>) => ({
        id: item.id as string,
        k: item.k as string,
        n: item.n as string,
        mime: item.mime as AllowedPhotoMime,
        w: item.w as number | undefined,
        h: item.h as number | undefined,
        bytes: item.bytes as number,
        caption: item.caption as string | undefined,
      })),
      caption: json.caption as string | undefined,
    };
  } catch {
    return null;
  }
}
