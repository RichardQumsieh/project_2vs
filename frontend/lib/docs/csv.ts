import { DOC_LIMITS } from "./limits";
import type { SheetData } from "./types";

function sniffDelimiter(text: string): string {
  const sample = text.slice(0, 8000).split("\n").slice(0, 6);
  let best = ",";
  let bestScore = 0;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = sample.map((line) => line.split(d).length - 1).filter((c) => c > 0);
    if (counts.length === 0) continue;
    const consistent = counts.every((c) => c === counts[0]);
    const score = counts.length * 10 + (consistent ? 25 : 0) + Math.min(counts[0]!, 8);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/** RFC 4180-style CSV/TSV parser with quoted fields, doubled quotes and embedded newlines. */
export function parseCsv(text: string, name = "CSV"): SheetData {
  const delimiter = sniffDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let totalRows = 0;
  let totalCols = 0;
  let truncated = false;
  let cells = 0;
  const push = () => {
    totalRows += 1;
    totalCols = Math.max(totalCols, row.length);
    if (rows.length < DOC_LIMITS.maxSheetRows && cells < DOC_LIMITS.maxSheetCells) {
      const clipped = row.slice(0, DOC_LIMITS.maxSheetCols);
      cells += clipped.length;
      rows.push(clipped);
    } else truncated = true;
    row = [];
  };
  const endField = () => {
    row.push(field.length > DOC_LIMITS.maxCellChars ? field.slice(0, DOC_LIMITS.maxCellChars) + "…" : field);
    field = "";
  };
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += c;
    } else if (c === '"' && field === "") inQuotes = true;
    else if (c === delimiter) endField();
    else if (c === "\n") { endField(); push(); }
    else field += c;
  }
  if (field !== "" || row.length > 0) { endField(); push(); }
  if (rows.length && totalCols > DOC_LIMITS.maxSheetCols) truncated = true;
  return { name, rows, totalRows, totalCols, truncated };
}
