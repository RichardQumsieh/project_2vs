/**
 * Lossless metadata stripper for uploaded images (JPEG, PNG, WebP).
 *
 * Removes EXIF (GPS coordinates, camera serials, timestamps), XMP, IPTC, and
 * text comments without re-encoding image pixels or requiring native binaries.
 * Unrecognized or malformed buffers are returned unchanged so uploads never break.
 */

const JPEG_SOI_0 = 0xff;
const JPEG_SOI_1 = 0xd8;
const JPEG_SOS = 0xda;
const JPEG_EOI = 0xd9;
// APP1 (EXIF/XMP), APP2 (ICC/FlashPix — keep ICC if needed? Keep APP2 for color profiles, strip APP1 & APP13 IPTC & COM)
const JPEG_APP1 = 0xe1;
const JPEG_APP13 = 0xed;
const JPEG_COM = 0xfe;

export function stripJpegMetadata(input: Uint8Array): Uint8Array {
  if (input.byteLength < 4 || input[0] !== JPEG_SOI_0 || input[1] !== JPEG_SOI_1) {
    return input;
  }
  const chunks: Uint8Array[] = [input.subarray(0, 2)];
  let offset = 2;

  while (offset + 1 < input.byteLength) {
    if (input[offset] !== 0xff) return input; // malformed
    while (offset < input.byteLength && input[offset] === 0xff) offset++;
    if (offset >= input.byteLength) break;
    const marker = input[offset];
    offset++;

    if (marker === JPEG_EOI) {
      chunks.push(new Uint8Array([0xff, JPEG_EOI]));
      break;
    }
    if (marker === JPEG_SOS) {
      // Start of Scan: copy the rest of the entropy-coded image stream verbatim.
      chunks.push(input.subarray(offset - 2));
      break;
    }
    // Standalone markers without length (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      chunks.push(new Uint8Array([0xff, marker]));
      continue;
    }
    if (offset + 2 > input.byteLength) return input;
    const segLen = (input[offset] << 8) | input[offset + 1];
    if (segLen < 2 || offset + segLen > input.byteLength) return input;

    const shouldStrip = marker === JPEG_APP1 || marker === JPEG_APP13 || marker === JPEG_COM;
    if (!shouldStrip) {
      chunks.push(input.subarray(offset - 2, offset + segLen));
    }
    offset += segLen;
  }

  return concatBytes(chunks);
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_STRIP_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);

export function stripPngMetadata(input: Uint8Array): Uint8Array {
  if (input.byteLength < 12) return input;
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (input[i] !== PNG_SIG[i]) return input;
  }
  const chunks: Uint8Array[] = [input.subarray(0, 8)];
  let offset = 8;

  while (offset + 12 <= input.byteLength) {
    const dataLen =
      ((input[offset] << 24) >>> 0) +
      (input[offset + 1] << 16) +
      (input[offset + 2] << 8) +
      input[offset + 3];
    const totalLen = 12 + dataLen;
    if (offset + totalLen > input.byteLength) return input;
    const type = String.fromCharCode(
      input[offset + 4],
      input[offset + 5],
      input[offset + 6],
      input[offset + 7],
    );
    if (!PNG_STRIP_CHUNKS.has(type)) {
      chunks.push(input.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
    if (type === "IEND") break;
  }

  return concatBytes(chunks);
}

const WEBP_STRIP_CHUNKS = new Set(["EXIF", "XMP "]);

export function stripWebpMetadata(input: Uint8Array): Uint8Array {
  if (input.byteLength < 16) return input;
  const riff = String.fromCharCode(input[0], input[1], input[2], input[3]);
  const webp = String.fromCharCode(input[8], input[9], input[10], input[11]);
  if (riff !== "RIFF" || webp !== "WEBP") return input;

  const chunks: Uint8Array[] = [];
  let offset = 12;
  let stripped = false;

  while (offset + 8 <= input.byteLength) {
    const fourcc = String.fromCharCode(
      input[offset],
      input[offset + 1],
      input[offset + 2],
      input[offset + 3],
    );
    const size =
      input[offset + 4] |
      (input[offset + 5] << 8) |
      (input[offset + 6] << 16) |
      ((input[offset + 7] << 24) >>> 0);
    const paddedSize = size + (size % 2);
    const totalLen = 8 + paddedSize;
    if (offset + totalLen > input.byteLength) return input;

    if (WEBP_STRIP_CHUNKS.has(fourcc)) {
      stripped = true;
    } else {
      chunks.push(input.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
  }

  if (!stripped) return input;

  const payload = concatBytes(chunks);
  const riffSize = 4 + payload.byteLength;
  const out = new Uint8Array(12 + payload.byteLength);
  out.set(input.subarray(0, 12), 0);
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  out.set(payload, 12);
  return out;
}

export function stripImageMetadata(input: Uint8Array, mime?: string | null): Uint8Array {
  if (!input.byteLength) return input;
  if (mime === "image/jpeg" || mime === "image/jpg" || (input[0] === 0xff && input[1] === 0xd8)) {
    return stripJpegMetadata(input);
  }
  if (mime === "image/png" || (input[0] === 0x89 && input[1] === 0x50)) {
    return stripPngMetadata(input);
  }
  if (mime === "image/webp" || (input[0] === 0x52 && input[1] === 0x49)) {
    return stripWebpMetadata(input);
  }
  return input;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}
