import { DocError } from "./limits";
import { decodeText } from "./text-decode";
import { inspectZip, looksLikeZip } from "./zip-safe";
import type { DocKind } from "./types";

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name.trim());
  return m ? m[1]!.toLowerCase() : "";
}

function startsWith(bytes: Uint8Array, ascii: string, offset = 0): boolean {
  if (bytes.length < offset + ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  return true;
}

function hasAscii(bytes: Uint8Array, ascii: string, limit: number): boolean {
  const end = Math.min(bytes.length, limit) - ascii.length;
  for (let i = 0; i <= end; i++) {
    let ok = true;
    for (let k = 0; k < ascii.length; k++) if (bytes[i + k] !== ascii.charCodeAt(k)) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

/** Extensions we treat as text when the bytes decode as text. Anything else that decodes is still shown as text. */
export const TEXT_EXTENSIONS = new Set(["txt", "md", "markdown", "json", "log", "xml", "html", "htm", "css", "js", "ts", "tsx", "jsx", "py", "rb", "go", "rs", "java", "kt", "c", "h", "cpp", "cs", "sh", "yml", "yaml", "toml", "ini", "cfg", "conf", "sql", "tex", "srt", "vtt", "env"]);

/**
 * Decides what a file really is from its bytes (extension and MIME type are only hints and can
 * lie): magic numbers first, then the zip central directory, then a text check.
 */
export function detectDocKind(bytes: Uint8Array, name: string, mime?: string): DocKind {
  const ext = extensionOf(name);
  if (hasAscii(bytes, "%PDF-", 1024) ) return "pdf";
  if (looksLikeZip(bytes)) {
    try {
      const names = new Set(inspectZip(bytes).map((e) => e.name));
      if (names.has("word/document.xml")) return "docx";
      if (names.has("ppt/presentation.xml")) return "pptx";
      if (names.has("xl/workbook.xml")) return "xlsx";
      if (names.has("content.xml") && names.has("mimetype")) {
        if (ext === "odp") return "odp";
        if (ext === "ods") return "ods";
        if (ext === "odt") return "odt";
        // Fall back to the first bytes of the stored "mimetype" entry, which sits near the start.
        if (hasAscii(bytes, "opendocument.presentation", 200)) return "odp";
        if (hasAscii(bytes, "opendocument.spreadsheet", 200)) return "ods";
        if (hasAscii(bytes, "opendocument.text", 200)) return "odt";
      }
    } catch (error) {
      if (error instanceof DocError && error.code === "zip_bomb") throw error;
      return "unknown";
    }
    return "unknown";
  }
  if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "legacy_office";
  if (startsWith(bytes, "{\\rtf")) return "rtf";
  const decoded = bytes.length ? decodeText(bytes.subarray(0, Math.min(bytes.length, 65536)), 70000) : null;
  if (!decoded) return "unknown";
  if (ext === "csv" || ext === "tsv" || mime === "text/csv" || mime === "text/tab-separated-values") return "csv";
  return "text";
}

export function typeLabel(name: string, mime?: string): string {
  const ext = extensionOf(name);
  return ext ? ext.toUpperCase() : mime || "unknown";
}
