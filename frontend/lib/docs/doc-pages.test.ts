import { describe, expect, it } from "vitest";
import { buildHtmlDocPage, buildPdfPage, HTML_PAGE_CSP, PDF_PAGE_CSP } from "./doc-pages";
import { docErrorKey, docText } from "./strings";

const strings = { page: "Page", of: "of", prev: "p", next: "n", zoomIn: "+", zoomOut: "-", loading: "l", tooManyPages: "t" };

describe("viewer pages", () => {
  it("the DOCX/ODT page has no script at all and a CSP that forbids network and script", () => {
    const html = buildHtmlDocPage("<p>hi</p>", { dark: false });
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(HTML_PAGE_CSP);
    expect(HTML_PAGE_CSP).toContain("default-src 'none'");
    expect(HTML_PAGE_CSP).not.toContain("script-src");
    expect(HTML_PAGE_CSP).not.toMatch(/https?:/);
    expect(html).toContain("<main><p>hi</p></main>");
  });

  it("the pdf.js page allows inline script only, no network, no workers, no eval", () => {
    expect(PDF_PAGE_CSP).toContain("default-src 'none'");
    expect(PDF_PAGE_CSP).toContain("connect-src 'none'");
    expect(PDF_PAGE_CSP).toContain("worker-src 'none'");
    expect(PDF_PAGE_CSP).not.toContain("unsafe-eval");
    expect(PDF_PAGE_CSP).not.toMatch(/https?:/);
    const html = buildPdfPage({ dark: true, rtl: true }, strings);
    expect(html).toContain(PDF_PAGE_CSP);
    expect(html).toContain('dir="rtl"');
    // Inlined libraries must not contain a literal script terminator that would end the block early.
    const blocks = html.split("<script>").slice(1);
    expect(blocks.length).toBe(4);
    for (const block of blocks) expect(block.indexOf("<\/script>")).toBe(block.length - "<\/script>".length - (block.endsWith("</body></html>") ? "</body></html>".length : 0));
  });

  it("localizes copy and maps errors", () => {
    expect(docText("ar", "close")).not.toBe(docText("en", "close"));
    expect(docText("en", "shareBody", { name: "a.pdf" })).toContain("“a.pdf”");
    expect(docErrorKey("zip_bomb")).toBe("zipBomb");
    expect(docErrorKey("whatever")).toBe("failed");
  });
});
