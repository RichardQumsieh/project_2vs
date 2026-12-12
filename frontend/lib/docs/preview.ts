import { parseCsv } from "./csv";
import { detectDocKind, typeLabel } from "./detect";
import { extractDocx } from "./docx";
import { DOC_LIMITS, DocError } from "./limits";
import { extractOdp, extractOds, extractOdt } from "./odf";
import { extractPptxFromZip } from "./pptx";
import type { DocPreview } from "./types";
import { decodeText, rtfToText } from "./text-decode";
import { extractXlsxFromZip } from "./xlsx";
import { openZipSafe } from "./zip-safe";

export { DOC_LIMITS, DocError } from "./limits";
export type { DocErrorCode } from "./limits";
export type { DocPreview, DocKind, Slide, SheetData } from "./types";
export { detectDocKind, extensionOf } from "./detect";
export { previewPlainText } from "./plain-text";

/**
 * Turns decrypted file bytes into something safe to render. Pure computation: no network, no
 * file system, no eval. PDFs are returned as raw bytes for the sandboxed pdf.js page.
 */
export async function buildDocPreview(bytes: Uint8Array, input: { name: string; mime?: string }): Promise<DocPreview> {
  if (bytes.length === 0) throw new DocError("empty");
  if (bytes.length > DOC_LIMITS.maxFileBytes) throw new DocError("too_large");
  const kind = detectDocKind(bytes, input.name, input.mime);
  switch (kind) {
    case "pdf":
      return { kind: "pdf", bytes };
    case "docx": {
      const r = await extractDocx(bytes);
      return { kind: "html", format: "docx", html: r.html, text: r.text, truncated: r.truncated };
    }
    case "pptx": {
      const r = await extractPptxFromZip(await openZipSafe(bytes));
      return { kind: "slides", format: "pptx", slides: r.slides, truncated: r.truncated, totalSlides: r.totalSlides };
    }
    case "xlsx": {
      const r = await extractXlsxFromZip(await openZipSafe(bytes));
      return { kind: "sheets", format: "xlsx", sheets: r.sheets, truncated: r.truncated };
    }
    case "odt": {
      const zip = await openZipSafe(bytes);
      const r = await extractOdt(zip);
      return { kind: "html", format: "odt", html: r.html, text: r.text, truncated: r.truncated };
    }
    case "odp": {
      const r = await extractOdp(await openZipSafe(bytes));
      return { kind: "slides", format: "odp", slides: r.slides, truncated: r.truncated, totalSlides: r.totalSlides };
    }
    case "ods": {
      const r = await extractOds(await openZipSafe(bytes));
      return { kind: "sheets", format: "ods", sheets: r.sheets, truncated: r.truncated };
    }
    case "csv": {
      const decoded = decodeText(bytes, DOC_LIMITS.maxTextChars);
      if (!decoded) return { kind: "unsupported", reason: "binary", typeLabel: typeLabel(input.name, input.mime) };
      const sheet = parseCsv(decoded.text, "CSV");
      return { kind: "sheets", format: "csv", sheets: [sheet], truncated: sheet.truncated || decoded.truncated };
    }
    case "rtf": {
      const decoded = decodeText(bytes, DOC_LIMITS.maxTextChars);
      if (!decoded) return { kind: "unsupported", reason: "binary", typeLabel: typeLabel(input.name, input.mime) };
      return { kind: "text", text: rtfToText(decoded.text), encoding: decoded.encoding, truncated: decoded.truncated, format: "rtf" };
    }
    case "text": {
      const decoded = decodeText(bytes, DOC_LIMITS.maxTextChars);
      if (!decoded) return { kind: "unsupported", reason: "binary", typeLabel: typeLabel(input.name, input.mime) };
      return { kind: "text", text: decoded.text, encoding: decoded.encoding, truncated: decoded.truncated, format: "text" };
    }
    case "legacy_office":
      return { kind: "unsupported", reason: "legacy_office", typeLabel: typeLabel(input.name, input.mime) };
    default:
      return { kind: "unsupported", reason: "unknown", typeLabel: typeLabel(input.name, input.mime) };
  }
}
