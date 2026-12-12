import { describe, expect, it } from "vitest";
import {
  decryptFileAttachment,
  inspectAndEncryptFileAttachment,
  sanitizeAttachmentName,
} from "./file-attachment";
import { asBufferSource } from "./bytes";
import JSZip from "jszip";

const textEncoder = new TextEncoder();

function createStoredZip(entries: Array<{ name: string; contents: string }>) {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = textEncoder.encode(entry.name);
    const contents = textEncoder.encode(entry.contents);
    const local = new Uint8Array(30 + name.length + contents.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(26, name.length, true);
    localView.setUint32(18, contents.length, true);
    localView.setUint32(22, contents.length, true);
    local.set(name, 30);
    local.set(contents, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(20, contents.length, true);
    centralView.setUint32(24, contents.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, 46);
    centrals.push(central);
    localOffset += local.length;
  }
  const centralSize = centrals.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, localOffset, true);
  const parts = [...locals, ...centrals, end];
  const zip = new Uint8Array(
    parts.reduce((size, part) => size + part.byteLength, 0),
  );
  let offset = 0;
  for (const part of parts) {
    zip.set(part, offset);
    offset += part.byteLength;
  }
  return new Blob([asBufferSource(zip)], { type: "application/zip" });
}

describe("file attachment safety and encryption", () => {
  it("normalizes names and blocks unsupported or path-like filenames", () => {
    expect(sanitizeAttachmentName("C:\\fakepath\\lecture notes.pdf")).toBe("lecture notes.pdf");
    expect(() => sanitizeAttachmentName(".hidden.pdf")).toThrow("safe name");
    expect(() => sanitizeAttachmentName("report.pdf.exe")).toThrow("Allowed files");
    expect(() => sanitizeAttachmentName("index.html")).toThrow("Allowed files");
  });

  it("accepts markdown, JSON, log and code files as UTF-8 text and rejects binary content", async () => {
    for (const name of ["notes.md", "data.json", "server.log", "main.py", "style.css", "table.tsv"]) {
      const prepared = await inspectAndEncryptFileAttachment(new File(["hello wörld\n"], name));
      expect(prepared.name).toBe(name);
      expect(prepared.containsExternalLinks).toBe(false);
    }
    await expect(inspectAndEncryptFileAttachment(new File([new Uint8Array([104, 0, 105])], "x.log"))).rejects.toThrow("not safe plain text");
    for (const name of ["setup.exe", "app.apk", "run.sh", "run.bat", "x.ps1", "page.html", "x.jar"]) {
      expect(() => sanitizeAttachmentName(name)).toThrow("Allowed files");
    }
  });

  it("checks RTF signatures", async () => {
    const prepared = await inspectAndEncryptFileAttachment(new File(["{\\rtf1\\ansi hi}"], "letter.rtf"));
    expect(prepared.mime).toBe("application/rtf");
    await expect(inspectAndEncryptFileAttachment(new File(["MZ not rtf"], "letter.rtf"))).rejects.toThrow("valid RTF");
  });

  it("checks OpenDocument files: mimetype, macros and external links", async () => {
    const odt = createStoredZip([
      { name: "mimetype", contents: "application/vnd.oasis.opendocument.text" },
      { name: "content.xml", contents: '<office:text><text:a xlink:href="https://example.invalid/x">x</text:a></office:text>' },
    ]);
    const prepared = await inspectAndEncryptFileAttachment(new File([new Uint8Array(await odt.arrayBuffer())], "report.odt"));
    expect(prepared.mime).toBe("application/vnd.oasis.opendocument.text");
    expect(prepared.containsExternalLinks).toBe(true);
    const clean = createStoredZip([
      { name: "mimetype", contents: "application/vnd.oasis.opendocument.spreadsheet" },
      { name: "content.xml", contents: "<office:spreadsheet/>" },
    ]);
    const ods = await inspectAndEncryptFileAttachment(new File([new Uint8Array(await clean.arrayBuffer())], "sheet.ods"));
    expect(ods.containsExternalLinks).toBe(false);
    await expect(inspectAndEncryptFileAttachment(new File([new Uint8Array(await clean.arrayBuffer())], "sheet.odt"))).rejects.toThrow("valid .ODT");
    const macro = createStoredZip([
      { name: "mimetype", contents: "application/vnd.oasis.opendocument.text" },
      { name: "content.xml", contents: "<x/>" },
      { name: "Scripts/evil.py", contents: "print(1)" },
    ]);
    await expect(inspectAndEncryptFileAttachment(new File([new Uint8Array(await macro.arrayBuffer())], "m.odt"))).rejects.toThrow("Macro-enabled");
  });

  it("verifies compressed Office parts without DecompressionStream (phones)", async () => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file("word/document.xml", "<document/>".repeat(50));
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const original = (globalThis as { DecompressionStream?: unknown }).DecompressionStream;
    (globalThis as { DecompressionStream?: unknown }).DecompressionStream = undefined;
    try {
      const prepared = await inspectAndEncryptFileAttachment(new File([new Uint8Array(bytes)], "phone.docx"));
      expect(prepared.name).toBe("phone.docx");
    } finally {
      (globalThis as { DecompressionStream?: unknown }).DecompressionStream = original;
    }
  });

  it("validates PDF signatures instead of trusting the extension", async () => {
    await expect(
      inspectAndEncryptFileAttachment(new File(["MZ fake executable"], "report.pdf")),
    ).rejects.toThrow("do not match a valid PDF");
  });

  it("checks Office ZIP structure, detects external links, and encrypts bytes", async () => {
    const archive = createStoredZip([
      {
        name: "[Content_Types].xml",
        contents: '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      },
      { name: "word/document.xml", contents: "<document/>" },
      {
        name: "word/_rels/document.xml.rels",
        contents: '<Relationships><Relationship TargetMode="External" Target="https://example.invalid"/></Relationships>',
      },
    ]);
    const original = new Uint8Array(await archive.arrayBuffer());
    const prepared = await inspectAndEncryptFileAttachment(
      new File([original], "report.docx"),
    );
    expect(prepared.containsExternalLinks).toBe(true);
    expect(prepared.mime).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(prepared.ciphertext).not.toEqual(original);
    if (!(prepared.ciphertext.buffer instanceof ArrayBuffer)) {
      throw new Error("Expected an ArrayBuffer-backed encrypted payload.");
    }
    const decrypted = await decryptFileAttachment(
      prepared.ciphertext.buffer,
      prepared.key,
      prepared.nonce,
    );
    expect(new Uint8Array(await decrypted.arrayBuffer())).toEqual(original);
  });

  it("rejects macro-enabled and malformed Office containers", async () => {
    const activeArchive = createStoredZip([
      { name: "[Content_Types].xml", contents: "<Types/>" },
      { name: "word/document.xml", contents: "<document/>" },
      { name: "word/vbaProject.bin", contents: "macro" },
    ]);
    await expect(
      inspectAndEncryptFileAttachment(
        new File([await activeArchive.arrayBuffer()], "report.docx"),
      ),
    ).rejects.toThrow("Macro-enabled");
    await expect(
      inspectAndEncryptFileAttachment(new File(["not a zip"], "report.docx")),
    ).rejects.toThrow("invalid or unsupported ZIP");
  });
});
