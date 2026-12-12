import { DOC_LIMITS, DocError } from "./limits";
import { parseRels, relIdOf, resolvePartPath } from "./ooxml";
import type { SheetData } from "./types";
import { decodeXmlEntities, findAll, parseXml } from "./xml-lite";
import { type SafeZip, openZipSafe } from "./zip-safe";

const BUILTIN_DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_FORMATS: Record<number, string> = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%" };

type Style = { kind: "general" | "date" | "number" | "percent"; decimals: number; thousands: boolean };
const GENERAL: Style = { kind: "general", decimals: -1, thousands: false };

export function columnIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) { if (c >= 97 && c <= 122) { n = n * 26 + (c - 96); continue; } break; }
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

function isDateFormat(code: string): boolean {
  const stripped = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "").replace(/_./g, "").replace(/\*./g, "");
  return /[dmyhs]/i.test(stripped) && !/^general$/i.test(stripped.trim());
}

function styleFromCode(id: number, code: string | undefined): Style {
  if (BUILTIN_DATE_IDS.has(id) || (code && isDateFormat(code))) return { kind: "date", decimals: 0, thousands: false };
  const format = (code ?? BUILTIN_FORMATS[id] ?? "").split(";")[0]!;
  if (!format || /^general$/i.test(format)) return GENERAL;
  const decimals = /\.(0+)/.exec(format)?.[1]?.length ?? 0;
  if (format.includes("%")) return { kind: "percent", decimals, thousands: false };
  if (/[0#?]/.test(format)) return { kind: "number", decimals, thousands: format.includes(",") };
  return GENERAL;
}

function pad(n: number, w = 2) { return String(n).padStart(w, "0"); }

export function excelSerialToString(serial: number, date1904: boolean): string {
  if (!Number.isFinite(serial)) return String(serial);
  const epoch = Date.UTC(1899, 11, 30) + (date1904 ? 1462 * 86400000 : 0);
  const ms = Math.round(serial * 86400000);
  const d = new Date(epoch + ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const hasTime = Math.abs(serial - Math.floor(serial)) > 1e-9;
  const day = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  const time = pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  if (serial >= 0 && serial < 1) return time;
  return hasTime ? day + " " + time : day;
}

function groupDigits(s: string): string {
  const [int, frac] = s.split(".");
  return int!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}

function formatNumber(raw: string, style: Style, date1904: boolean): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  if (style.kind === "date") return excelSerialToString(value, date1904);
  if (style.kind === "percent") return (value * 100).toFixed(style.decimals) + "%";
  if (style.kind === "number") {
    const fixed = value.toFixed(style.decimals);
    return style.thousands ? groupDigits(fixed) : fixed;
  }
  return String(parseFloat(value.toPrecision(15)));
}

function stripTags(xml: string): string {
  return decodeXmlEntities(xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").replace(/<[^>]+>/g, ""));
}

function readSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    out.push((m[1] ? stripTags(m[1]) : "").slice(0, DOC_LIMITS.maxCellChars));
    if (out.length > 1_000_000) throw new DocError("too_complex");
  }
  return out;
}

function readStyles(xml: string): Style[] {
  const custom = new Map<number, string>();
  const fmtRe = /<numFmt\b([^>]*?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = fmtRe.exec(xml))) {
    const id = /numFmtId="(\d+)"/.exec(m[1]!)?.[1];
    const code = /formatCode="([^"]*)"/.exec(m[1]!)?.[1];
    if (id && code !== undefined) custom.set(Number(id), decodeXmlEntities(code));
  }
  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  const styles: Style[] = [];
  const xfRe = /<xf\b([^>]*?)\/?>/g;
  while ((m = xfRe.exec(block))) {
    const id = Number(/numFmtId="(\d+)"/.exec(m[1]!)?.[1] ?? 0);
    styles.push(styleFromCode(id, custom.get(id)));
  }
  return styles;
}

function attrOf(source: string, name: string): string | undefined {
  const m = new RegExp("(?:^|\\s)" + name + '="([^"]*)"').exec(source);
  return m ? decodeXmlEntities(m[1]!) : undefined;
}

type SheetParse = { rows: string[][]; totalRows: number; totalCols: number; truncated: boolean };

export function parseWorksheet(xml: string, shared: string[], styles: Style[], date1904: boolean, budget: { cells: number }): SheetParse {
  const rows: string[][] = [];
  let totalRows = 0;
  let totalCols = 0;
  let truncated = false;
  const dimension = /<dimension\b[^>]*ref="([^"]+)"/.exec(xml)?.[1];
  let dimRows = 0;
  if (dimension) {
    const parts = dimension.split(":");
    const last = parts[parts.length - 1]!;
    dimRows = Number(/\d+/.exec(last)?.[0] ?? 0);
    totalCols = columnIndex(/[A-Za-z]+/.exec(last)?.[0] ?? "A") + 1;
  }
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  let nextRow = 0;
  while ((rm = rowRe.exec(xml))) {
    const rowNumber = Number(attrOf(rm[1]!, "r") ?? nextRow + 1);
    nextRow = rowNumber;
    totalRows = Math.max(totalRows, rowNumber);
    if (rows.length >= DOC_LIMITS.maxSheetRows || rowNumber > DOC_LIMITS.maxSheetRows || budget.cells <= 0) { truncated = true; continue; }
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let col = 0;
    const body = rm[2] ?? "";
    while ((cm = cellRe.exec(body))) {
      const attrs = cm[1]!;
      const ref = attrOf(attrs, "r");
      if (ref) col = columnIndex(ref);
      const inner = cm[2] ?? "";
      if (col >= DOC_LIMITS.maxSheetCols) { totalCols = Math.max(totalCols, col + 1); col += 1; truncated = true; continue; }
      const type = attrOf(attrs, "t") ?? "n";
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = stripTags(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? "");
      else if (type === "str" || type === "e") value = v === undefined ? "" : decodeXmlEntities(v);
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else if (type === "d") value = v === undefined ? "" : decodeXmlEntities(v);
      else if (v !== undefined) {
        const style = styles[Number(attrOf(attrs, "s") ?? 0)] ?? GENERAL;
        value = formatNumber(decodeXmlEntities(v), style, date1904);
      }
      if (value.length > DOC_LIMITS.maxCellChars) value = value.slice(0, DOC_LIMITS.maxCellChars) + "…";
      if (value !== "") {
        while (cells.length < col) cells.push("");
        cells[col] = value;
        budget.cells -= 1;
        if (budget.cells <= 0) { truncated = true; break; }
      }
      totalCols = Math.max(totalCols, col + 1);
      col += 1;
    }
    while (rows.length < rowNumber - 1 && rows.length < DOC_LIMITS.maxSheetRows) rows.push([]);
    rows.push(cells);
  }
  totalRows = Math.max(totalRows, dimRows);
  if (totalRows > rows.length) truncated = true;
  // Trim trailing empty rows that were only padding.
  while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
  return { rows, totalRows, totalCols, truncated };
}

export type XlsxResult = { sheets: SheetData[]; truncated: boolean };

export async function extractXlsx(bytes: Uint8Array): Promise<XlsxResult> {
  const zip = await openZipSafe(bytes);
  return extractXlsxFromZip(zip);
}

export async function extractXlsxFromZip(zip: SafeZip): Promise<XlsxResult> {
  if (!zip.has("xl/workbook.xml")) throw new DocError("corrupt");
  const workbookXml = await zip.readText("xl/workbook.xml");
  const workbook = parseXml(workbookXml);
  const date1904 = findAll(workbook, "workbookPr").some((n) => n.attrs.date1904 === "1" || n.attrs.date1904 === "true");
  const relsPart = zip.has("xl/_rels/workbook.xml.rels") ? parseRels(parseXml(await zip.readText("xl/_rels/workbook.xml.rels"))) : new Map();
  const shared = zip.has("xl/sharedStrings.xml") ? readSharedStrings(await zip.readText("xl/sharedStrings.xml")) : [];
  const styles = zip.has("xl/styles.xml") ? readStyles(await zip.readText("xl/styles.xml")) : [];
  const sheets: SheetData[] = [];
  const budget = { cells: DOC_LIMITS.maxSheetCells };
  let truncated = false;
  const nodes = findAll(workbook, "sheet");
  for (const node of nodes) {
    if (node.attrs.state === "hidden" || node.attrs.state === "veryHidden") continue;
    if (sheets.length >= DOC_LIMITS.maxSheets) { truncated = true; break; }
    const rel = relsPart.get(relIdOf(node) ?? "");
    if (!rel || !rel.type.endsWith("/worksheet")) continue;
    const part = resolvePartPath("xl/workbook.xml", rel.target);
    if (!zip.has(part)) continue;
    const parsed = parseWorksheet(await zip.readText(part), shared, styles, date1904, budget);
    if (parsed.truncated) truncated = true;
    sheets.push({ name: node.attrs.name ?? "Sheet" + (sheets.length + 1), rows: parsed.rows, totalRows: parsed.totalRows, totalCols: parsed.totalCols, truncated: parsed.truncated });
  }
  if (sheets.length === 0) throw new DocError("corrupt");
  return { sheets, truncated };
}
