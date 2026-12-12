import { describe, expect, it } from "vitest";
import { safeLinkUrl, sanitizeHtml } from "./sanitize-html";

const clean = (html: string) => sanitizeHtml(html).html;

describe("sanitizeHtml", () => {
  it("keeps the formatting a document needs", () => {
    const r = sanitizeHtml("<h1>T</h1><p>a <strong>b</strong> <em>c</em></p><ul><li>x</li></ul><table><tr><td colspan=\"2\">q</td></tr></table>");
    expect(r.html).toBe("<h1>T</h1><p>a <strong>b</strong> <em>c</em></p><ul><li>x</li></ul><table><tr><td colspan=\"2\">q</td></tr></table>");
    expect(r.text).toContain("• x");
  });

  it("drops scripts, styles, iframes and their contents", () => {
    const html = clean('<p>a</p><script>alert(1)<\/script><style>p{x:y}</style><iframe src="https://evil"></iframe><object data="x"></object><svg onload="x()"><circle/></svg><p>b</p>');
    expect(html).toBe("<p>a</p><p>b</p>");
  });

  it("removes every event handler, style, class and id attribute", () => {
    const html = clean('<p onclick="x()" style="background:url(http://e)" class="c" id="i" data-x="1">hi</p><img src="x" onerror="y()">');
    expect(html).toBe("<p>hi</p>");
  });

  it("only allows safe link schemes and strips obfuscated javascript: URLs", () => {
    expect(clean('<a href="https://example.com/a?b=1&c=2">x</a>')).toBe('<a href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer nofollow">x</a>');
    for (const bad of ["javascript:alert(1)", " JaVa\tScRiPt:alert(1)", "java&#x73;cript:alert(1)", "data:text/html;base64,AAAA", "vbscript:x", "file:///etc/passwd", "//evil.com", "/relative", "#frag"]) {
      expect(clean('<a href="' + bad + '">x</a>'), bad).toBe("<a>x</a>");
    }
    expect(safeLinkUrl("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeLinkUrl("ftp://x")).toBeNull();
  });

  it("allows only inline raster data URIs for images", () => {
    expect(clean('<img src="data:image/png;base64,iVBORw0KGgo=" alt="a">')).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(clean('<img src="https://tracker.example/p.gif">')).toBe("");
    expect(clean('<img src="data:image/svg+xml;base64,PHN2Zz4=">')).toBe("");
    expect(clean('<img src="data:text/html;base64,AAAA">')).toBe("");
  });

  it("escapes text and stray angle brackets", () => {
    const r = sanitizeHtml('1 < 2 & "q" <b>x</b> <3 <p>a&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(r.html).not.toMatch(/<script/i);
    expect(r.html).toContain("1 &lt; 2 &amp; &quot;q&quot;");
    expect(r.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("never lets a quoted > or mixed-case tag smuggle markup", () => {
    expect(clean('<a href="https://ok.example" title="x>y<script>alert(1)<\/script>">t</a>')).not.toMatch(/<script/i);
    expect(clean("<SCRIPT>alert(1)<\/SCRIPT>ok")).toBe("ok");
    expect(clean("<scr<script>ipt>alert(1)</scr<\/script>ipt>")).not.toMatch(/<script/i);
  });

  it("closes unbalanced tags and ignores stray closers", () => {
    expect(clean("</div><p>a<b>b")).toBe("<p>a<b>b</b></p>");
  });

  it("limits nesting depth and output size", () => {
    const deep = "<div>".repeat(500) + "x";
    expect((sanitizeHtml(deep).html.match(/<div>/g) ?? []).length).toBeLessThanOrEqual(120);
    const big = sanitizeHtml("<p>" + "a".repeat(5000) + "</p>".repeat(1) + "<p>b</p>".repeat(2000), 3000);
    expect(big.truncated).toBe(true);
  });

  it("drops comments and conditional markup", () => {
    expect(clean("a<!-- <script>x<\/script> -->b<![CDATA[<script>]]>c")).not.toMatch(/script/i);
  });
});
