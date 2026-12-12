import PptxGenJS from "pptxgenjs";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { detectDocKind } from "./detect";
import { DocError } from "./limits";
import { buildDocPreview, previewPlainText } from "./preview";
import { excelSerialToString } from "./xlsx";
import { makeDocx, makeOdt, makePptx, makeXlsx, zipOf } from "./test-fixtures";

const enc = (s: string) => Uint8Array.from(Buffer.from(s, "utf8"));

describe("detectDocKind", () => {
  it("trusts bytes over the extension", async () => {
    expect(detectDocKind(enc("%PDF-1.7\n..."), "notes.txt")).toBe("pdf");
    expect(detectDocKind(await makeDocx(), "x.bin")).toBe("docx");
    expect(detectDocKind(await makePptx(), "x.zip")).toBe("pptx");
    expect(detectDocKind(await makeXlsx(), "report.pdf")).toBe("xlsx");
    expect(detectDocKind(await makeOdt(), "a.odt")).toBe("odt");
    expect(detectDocKind(enc("a,b\n1,2"), "data.csv")).toBe("csv");
    expect(detectDocKind(enc("just text"), "readme.md")).toBe("text");
    expect(detectDocKind(enc("{\\rtf1 hi}"), "a.rtf")).toBe("rtf");
    expect(detectDocKind(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "old.doc")).toBe("legacy_office");
    expect(detectDocKind(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 1, 2]), "x.dat")).toBe("unknown");
    expect(detectDocKind(await zipOf({ "a.txt": "x" }), "a.zip")).toBe("unknown");
  });
});

describe("buildDocPreview", () => {
  it("shows a .txt file as text", async () => {
    const p = await buildDocPreview(enc("line one\nline two"), { name: "a.txt", mime: "text/plain" });
    expect(p).toMatchObject({ kind: "text", text: "line one\nline two", truncated: false });
  });

  it("returns PDFs as raw bytes for the sandboxed viewer", async () => {
    const bytes = enc("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
    const p = await buildDocPreview(bytes, { name: "a.pdf" });
    expect(p.kind).toBe("pdf");
  });

  it("rejects oversized and empty files", async () => {
    await expect(buildDocPreview(new Uint8Array(0), { name: "a.txt" })).rejects.toMatchObject({ code: "empty" });
    const huge = new Uint8Array(50 * 1024 * 1024 + 1);
    await expect(buildDocPreview(huge, { name: "a.txt" })).rejects.toMatchObject({ code: "too_large" });
  });

  it("explains legacy Office and unknown binary files instead of guessing", async () => {
    const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(await buildDocPreview(ole, { name: "old.xls" })).toMatchObject({ kind: "unsupported", reason: "legacy_office", typeLabel: "XLS" });
    expect(await buildDocPreview(Uint8Array.from([1, 2, 3, 0, 0, 5, 6, 7, 0]), { name: "blob.bin" })).toMatchObject({ kind: "unsupported", reason: "unknown" });
  });

  it("DOCX: converts to HTML with headings, bold and tables", async () => {
    const p = await buildDocPreview(await makeDocx(), { name: "plan.docx" });
    if (p.kind !== "html") throw new Error("expected html");
    expect(p.html).toContain("<h1>Quarterly Plan</h1>");
    expect(p.html).toContain("<strong>bold</strong>");
    expect(p.html).toContain("<table>");
    expect(p.html).toContain("Cell B");
    expect(p.html).toContain('href="https://example.com/page"');
    expect(p.text).toContain("Quarterly Plan");
  });

  it("DOCX: hostile content is neutralized (escaped script text, javascript: link dropped)", async () => {
    const p = await buildDocPreview(await makeDocx({ hostile: true }), { name: "evil.docx" });
    if (p.kind !== "html") throw new Error("expected html");
    expect(p.html).not.toMatch(/<script/i);
    expect(p.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(p.html).not.toMatch(/javascript:/i);
    expect(p.html).toContain("a link");
  });

  it("DOCX: a zip without a document part is not treated as a docx", async () => {
    const bytes = await zipOf({ "word/other.xml": "<x/>", "[Content_Types].xml": "<Types/>" });
    expect(await buildDocPreview(bytes, { name: "bad.docx" })).toMatchObject({ kind: "unsupported", reason: "unknown" });
  });

  it("DOCX/PPTX/XLSX: a zip bomb inside an Office file is refused before anything is inflated", async () => {
    const bomb = new Uint8Array(30 * 1024 * 1024);
    for (const [files, name] of [
      [{ "word/document.xml": "<w:document/>", "word/media/bomb.bin": bomb }, "bomb.docx"],
      [{ "ppt/presentation.xml": "<p:presentation/>", "ppt/media/bomb.bin": bomb }, "bomb.pptx"],
      [{ "xl/workbook.xml": "<workbook/>", "xl/bomb.bin": bomb }, "bomb.xlsx"],
    ] as const) {
      await expect(buildDocPreview(await zipOf(files), { name })).rejects.toMatchObject({ code: "zip_bomb" });
    }
  });

  it("PPTX: follows presentation order and extracts titles, bullets, tables, images and notes", async () => {
    const p = await buildDocPreview(await makePptx(), { name: "deck.pptx" });
    if (p.kind !== "slides") throw new Error("expected slides");
    expect(p.slides.map((s) => s.title)).toEqual(["First in order", "Second in order"]);
    const second = p.slides[1]!;
    expect(second.blocks.map((b) => b.text)).toEqual(["Point & one", "Point two"]);
    expect(second.blocks[1]).toMatchObject({ level: 1, bullet: true });
    expect(second.tables).toEqual([[["H1", "H2"]]]);
    expect(second.images).toHaveLength(1);
    expect(second.images[0]).toMatch(/^data:image\/png;base64,/);
    expect(second.notes).toBe("Remember to mention the budget");
  });

  it("PPTX: reads a deck written by a real generator (pptxgenjs)", async () => {
    const pptx = new PptxGenJS();
    const s1 = pptx.addSlide();
    s1.addText("Deal terms", { x: 1, y: 0.5, w: 8, h: 1, fontSize: 32 });
    s1.addText([{ text: "Price: 400", options: { bullet: true } }, { text: "Delivery: Monday", options: { bullet: true } }], { x: 1, y: 2, w: 8, h: 2 });
    s1.addNotes("speaker note here");
    pptx.addSlide().addText("Second slide", { x: 1, y: 1, w: 5, h: 1 });
    const out = (await pptx.write({ outputType: "uint8array" })) as Uint8Array;
    const p = await buildDocPreview(out, { name: "deal.pptx" });
    if (p.kind !== "slides") throw new Error("expected slides");
    expect(p.slides).toHaveLength(2);
    const text = p.slides.flatMap((s) => [s.title, ...s.blocks.map((b) => b.text)]).join("|");
    expect(text).toContain("Deal terms");
    expect(text).toContain("Price: 400");
    expect(text).toContain("Second slide");
    expect(p.slides[0]!.notes).toContain("speaker note here");
  });

  it("XLSX: reads sheets, shared/inline strings, dates, number formats and skips hidden sheets", async () => {
    const p = await buildDocPreview(await makeXlsx(), { name: "budget.xlsx" });
    if (p.kind !== "sheets") throw new Error("expected sheets");
    expect(p.sheets.map((s) => s.name)).toEqual(["Budget", "Notes"]);
    const rows = p.sheets[0]!.rows;
    expect(rows[0]).toEqual(["Item", "Amount", "", "Due"]);
    expect(rows[1]).toEqual(["Coffee & tea", "1,234.50", "25%", "2023-03-15"]);
    expect(rows[2]).toEqual(["inline", "TRUE"]);
  });

  it("XLSX: converts Excel serial dates", () => {
    expect(excelSerialToString(45000, false)).toBe("2023-03-15");
    expect(excelSerialToString(45000.5, false)).toBe("2023-03-15 12:00");
    expect(excelSerialToString(0.75, false)).toBe("18:00");
  });

  it("XLSX: caps rows and flags truncation", async () => {
    let rowsXml = "";
    for (let r = 1; r <= 6000; r++) rowsXml += '<row r="' + r + '"><c r="A' + r + '" t="inlineStr"><is><t>r' + r + "</t></is></c></row>";
    const bytes = await zipOf({
      "xl/workbook.xml": '<workbook xmlns:r="x"><sheets><sheet name="Big" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="http://x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": '<worksheet><sheetData>' + rowsXml + "</sheetData></worksheet>",
    });
    const p = await buildDocPreview(bytes, { name: "big.xlsx" });
    if (p.kind !== "sheets") throw new Error("expected sheets");
    expect(p.sheets[0]!.rows).toHaveLength(5000);
    expect(p.sheets[0]!.totalRows).toBe(6000);
    expect(p.truncated).toBe(true);
  });

  it("CSV: quotes, delimiters and embedded newlines", async () => {
    const sheet = parseCsv('name;note\n"Ann ""A""";"multi\nline"\nBob;plain\n');
    expect(sheet.rows).toEqual([["name", "note"], ['Ann "A"', "multi\nline"], ["Bob", "plain"]]);
    const p = await buildDocPreview(enc("a,b,c\n1,2,3"), { name: "d.csv", mime: "text/csv" });
    expect(p).toMatchObject({ kind: "sheets", format: "csv" });
  });

  it("RTF: shows plain text", async () => {
    const p = await buildDocPreview(enc("{\\rtf1\\ansi Hello\\par World}"), { name: "a.rtf" });
    expect(p).toMatchObject({ kind: "text", text: "Hello\nWorld", format: "rtf" });
  });

  it("ODT: extracts headings and paragraphs as safe HTML", async () => {
    const p = await buildDocPreview(await makeOdt(), { name: "a.odt" });
    if (p.kind !== "html") throw new Error("expected html");
    expect(p.html).toContain("<h1>Title &lt;b&gt;</h1>");
    expect(p.html).toContain("<p>Para one  end</p>");
  });

  it("builds copyable text for every kind of preview", async () => {
    const slides = await buildDocPreview(await makePptx(), { name: "deck.pptx" });
    expect(previewPlainText(slides)).toContain("Slide 2: Second in order");
    const sheets = await buildDocPreview(await makeXlsx(), { name: "b.xlsx" });
    expect(previewPlainText(sheets)).toContain("Coffee & tea\t1,234.50\t25%\t2023-03-15");
    const docx = await buildDocPreview(await makeDocx(), { name: "p.docx" });
    expect(previewPlainText(docx)).toContain("Quarterly Plan");
    expect(previewPlainText(await buildDocPreview(enc("abcdef"), { name: "a.txt" }), 3)).toBe("abc");
  });
});
