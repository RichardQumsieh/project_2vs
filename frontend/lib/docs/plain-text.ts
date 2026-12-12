import { DOC_LIMITS } from "./limits";
import type { DocPreview } from "./types";

/** Copyable plain text for a preview: text as is, slides as an outline, sheets as tab-separated rows. */
export function previewPlainText(preview: DocPreview, maxChars: number = DOC_LIMITS.maxTextChars): string {
  let out = "";
  switch (preview.kind) {
    case "text":
      out = preview.text;
      break;
    case "html":
      out = preview.text;
      break;
    case "slides":
      out = preview.slides
        .map((s) => {
          const lines = ["Slide " + s.index + (s.title ? ": " + s.title : "")];
          for (const b of s.blocks) lines.push("  ".repeat(b.level) + (b.bullet ? "- " : "") + b.text);
          for (const t of s.tables) for (const row of t) lines.push(row.join("\t"));
          if (s.notes) lines.push("Notes: " + s.notes);
          return lines.join("\n");
        })
        .join("\n\n");
      break;
    case "sheets":
      out = preview.sheets
        .map((sheet) => (preview.sheets.length > 1 ? sheet.name + "\n" : "") + sheet.rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n"))
        .join("\n\n");
      break;
    default:
      out = "";
  }
  return out.length > maxChars ? out.slice(0, maxChars) : out;
}
