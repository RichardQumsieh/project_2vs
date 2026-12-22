/** Parse a single audio file out of a multipart/form-data body. */

export const STUDIO_AUDIO_MAX_BYTES = 25 * 1024 * 1024;

export type MultipartAudio = {
  field: string;
  filename: string;
  mimeType: string;
  bytes: Buffer;
};

function boundaryOf(contentType: string): string | null {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const value = (match?.[1] ?? match?.[2] ?? "").trim();
  return value || null;
}

function headerValue(headers: string, name: string): string {
  const match = new RegExp(`(?:^|\\r\\n)${name}:\\s*([^\\r\\n]+)`, "i").exec(headers);
  return match?.[1]?.trim() ?? "";
}

function dispositionParam(disposition: string, key: string): string {
  const quoted = new RegExp(`${key}="([^"]*)"`, "i").exec(disposition);
  if (quoted?.[1] != null) return quoted[1];
  const bare = new RegExp(`${key}=([^;\\s]+)`, "i").exec(disposition);
  return bare?.[1] ?? "";
}

export function parseMultipartAudio(body: Buffer, contentType: string, fieldNames = ["audio", "file"]): MultipartAudio | null {
  const boundary = boundaryOf(contentType);
  if (!boundary || body.length < 8) return null;
  const marker = Buffer.from(`--${boundary}`);
  let offset = body.indexOf(marker);
  if (offset < 0) return null;
  while (offset >= 0 && offset < body.length) {
    const start = offset + marker.length;
    if (body[start] === 0x2d && body[start + 1] === 0x2d) break;
    const headerStart = body[start] === 0x0d && body[start + 1] === 0x0a ? start + 2 : start;
    const headerEnd = body.indexOf("\r\n\r\n", headerStart);
    if (headerEnd < 0) break;
    const headers = body.subarray(headerStart, headerEnd).toString("utf8");
    const dataStart = headerEnd + 4;
    const next = body.indexOf(marker, dataStart);
    if (next < 0) break;
    let dataEnd = next;
    if (body[dataEnd - 2] === 0x0d && body[dataEnd - 1] === 0x0a) dataEnd -= 2;
    const disposition = headerValue(headers, "Content-Disposition");
    const name = dispositionParam(disposition, "name");
    if (fieldNames.includes(name)) {
      const filename = dispositionParam(disposition, "filename") || "take.wav";
      const mimeType = headerValue(headers, "Content-Type") || "application/octet-stream";
      return { field: name, filename, mimeType, bytes: Buffer.from(body.subarray(dataStart, dataEnd)) };
    }
    offset = next;
  }
  return null;
}

export function multipartField(body: Buffer, contentType: string, field: string): string | null {
  const boundary = boundaryOf(contentType);
  if (!boundary || body.length < 8) return null;
  const marker = Buffer.from(`--${boundary}`);
  let offset = body.indexOf(marker);
  if (offset < 0) return null;
  while (offset >= 0 && offset < body.length) {
    const start = offset + marker.length;
    if (body[start] === 0x2d && body[start + 1] === 0x2d) break;
    const headerStart = body[start] === 0x0d && body[start + 1] === 0x0a ? start + 2 : start;
    const headerEnd = body.indexOf("\r\n\r\n", headerStart);
    if (headerEnd < 0) break;
    const headers = body.subarray(headerStart, headerEnd).toString("utf8");
    const dataStart = headerEnd + 4;
    const next = body.indexOf(marker, dataStart);
    if (next < 0) break;
    let dataEnd = next;
    if (body[dataEnd - 2] === 0x0d && body[dataEnd - 1] === 0x0a) dataEnd -= 2;
    const disposition = headerValue(headers, "Content-Disposition");
    const name = dispositionParam(disposition, "name");
    if (name === field) return body.subarray(dataStart, dataEnd).toString("utf8");
    offset = next;
  }
  return null;
}
