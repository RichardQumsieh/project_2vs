import { DOC_LIMITS, DocError } from "./limits";
import { escapeHtml, sanitizeHtml } from "./sanitize-html";
import type { SheetData, Slide, SlideBlock } from "./types";
import { type XNode, childrenNamed, findAll, firstChild, parseXml } from "./xml-lite";
import { type SafeZip } from "./zip-safe";

function inline(node: XNode): string {
  let s = "";
  for (const c of node.children) {
    if (c.name === "#text") s += c.text ?? "";
    else if (c.name === "s") s += " ".repeat(Math.min(50, Number(c.attrs["text:c"] ?? 1) || 1));
    else if (c.name === "tab") s += "\t";
    else if (c.name === "line-break") s += "\n";
    else if (c.name === "note" || c.name === "annotation") continue;
    else s += inline(c);
  }
  return s;
}

function blocksHtml(node: XNode, out: string[], text: string[]) {
  for (const c of node.children) {
    if (c.name === "h") {
      const level = Math.min(6, Math.max(1, Number(c.attrs["text:outline-level"] ?? 1) || 1));
      const t = inline(c);
      out.push("<h" + level + ">" + escapeHtml(t) + "</h" + level + ">");
      text.push(t);
    } else if (c.name === "p") {
      const t = inline(c);
      out.push(t.trim() ? "<p>" + escapeHtml(t).replace(/\n/g, "<br>") + "</p>" : "");
      text.push(t);
    } else if (c.name === "list") {
      out.push("<ul>");
      for (const item of childrenNamed(c, "list-item")) {
        out.push("<li>");
        blocksHtml(item, out, text);
        out.push("</li>");
      }
      out.push("</ul>");
    } else if (c.name === "table") {
      out.push("<table>");
      for (const row of findAll(c, "table-row")) {
        out.push("<tr>");
        for (const cell of childrenNamed(row, "table-cell")) {
          out.push("<td>");
          blocksHtml(cell, out, text);
          out.push("</td>");
        }
        out.push("</tr>");
      }
      out.push("</table>");
    } else if (c.name === "section" || c.name === "text" || c.name === "body") blocksHtml(c, out, text);
  }
}

export async function extractOdt(zip: SafeZip): Promise<{ html: string; text: string; truncated: boolean }> {
  if (!zip.has("content.xml")) throw new DocError("corrupt");
  const root = parseXml(await zip.readText("content.xml"));
  const body = findAll(root, "text")[0];
  if (!body) throw new DocError("corrupt");
  const out: string[] = [];
  const text: string[] = [];
  blocksHtml(body, out, text);
  const clean = sanitizeHtml(out.join(""));
  return { html: clean.html, text: clean.text, truncated: clean.truncated };
}

export async function extractOdp(zip: SafeZip): Promise<{ slides: Slide[]; totalSlides: number; truncated: boolean }> {
  if (!zip.has("content.xml")) throw new DocError("corrupt");
  const root = parseXml(await zip.readText("content.xml"));
  const pages = findAll(root, "page").filter((n) => n.attrs["draw:name"] !== undefined || n.attrs["draw:master-page-name"] !== undefined);
  const wanted = pages.slice(0, DOC_LIMITS.maxSlides);
  const slides: Slide[] = wanted.map((page, i) => {
    let title = "";
    const blocks: SlideBlock[] = [];
    for (const frame of findAll(page, "frame")) {
      const cls = frame.attrs["presentation:class"] ?? "";
      if (cls === "page-number" || cls === "footer" || cls === "date-time") continue;
      const paras = findAll(frame, "p").concat(findAll(frame, "h"));
      const lines = paras.map((p) => inline(p).trim()).filter(Boolean);
      if (cls === "title") { title = lines.join(" "); continue; }
      for (const line of lines) blocks.push({ text: line, level: 0, bullet: cls === "outline" });
    }
    const notesNode = firstChild(page, "notes");
    const notes = notesNode ? findAll(notesNode, "p").map((p) => inline(p).trim()).filter(Boolean).join("\n") : "";
    return { index: i + 1, title, blocks, tables: [], images: [], notes };
  });
  return { slides, totalSlides: pages.length, truncated: pages.length > wanted.length };
}

export async function extractOds(zip: SafeZip): Promise<{ sheets: SheetData[]; truncated: boolean }> {
  if (!zip.has("content.xml")) throw new DocError("corrupt");
  const root = parseXml(await zip.readText("content.xml"));
  const sheets: SheetData[] = [];
  let truncated = false;
  let cells = 0;
  for (const table of findAll(root, "table")) {
    if (sheets.length >= DOC_LIMITS.maxSheets) { truncated = true; break; }
    const rows: string[][] = [];
    let totalRows = 0;
    let totalCols = 0;
    let sheetTruncated = false;
    for (const row of findAll(table, "table-row")) {
      const repeat = Math.min(1000, Number(row.attrs["table:number-rows-repeated"] ?? 1) || 1);
      const values: string[] = [];
      for (const cell of childrenNamed(row, "table-cell").concat(childrenNamed(row, "covered-table-cell"))) {
        const times = Math.min(100, Number(cell.attrs["table:number-columns-repeated"] ?? 1) || 1);
        let v = cell.attrs["office:string-value"] ?? cell.attrs["office:value"] ?? cell.attrs["office:date-value"] ?? "";
        if (!v) v = findAll(cell, "p").map((p) => inline(p)).join("\n");
        if (v.length > DOC_LIMITS.maxCellChars) v = v.slice(0, DOC_LIMITS.maxCellChars) + "…";
        for (let k = 0; k < times && values.length < DOC_LIMITS.maxSheetCols; k++) values.push(v);
      }
      while (values.length && values[values.length - 1] === "") values.pop();
      for (let k = 0; k < repeat; k++) {
        totalRows += 1;
        totalCols = Math.max(totalCols, values.length);
        if (values.length === 0 && repeat > 1) continue;
        if (rows.length < DOC_LIMITS.maxSheetRows && cells < DOC_LIMITS.maxSheetCells) { rows.push(values); cells += values.length; }
        else sheetTruncated = true;
      }
    }
    while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
    if (sheetTruncated) truncated = true;
    sheets.push({ name: table.attrs["table:name"] ?? "Sheet" + (sheets.length + 1), rows, totalRows, totalCols, truncated: sheetTruncated });
  }
  if (sheets.length === 0) throw new DocError("corrupt");
  return { sheets, truncated };
}
