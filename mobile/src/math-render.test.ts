import { describe, expect, it } from "vitest";
import { buildMathHtml, clearMathHtmlCache } from "./math-render";
import { historyToLines } from "./avatar-room-history";

const theme = { ink: "#272433", muted: "#898592", accent: "#6D55A5", errorInk: "#A65058" };

describe("buildMathHtml", () => {
  it("renders inline and display math with KaTeX and bundles fonts", () => {
    const html = buildMathHtml("Energy $E=mc^2$\n$$\\int_0^1 x dx$$", theme);
    expect(html).toContain('class="math-inline"');
    expect(html).toContain('class="math-display"');
    expect(html).toContain("data:font/woff2;base64,");
    expect(html).not.toContain("url(fonts/");
    expect(html).toContain('data-tex="E=mc^2"');
  });

  it("escapes plain text and keeps currency as text", () => {
    const html = buildMathHtml("<b>$5</b> and $10", theme);
    expect(html).toContain("&lt;b&gt;$5&lt;/b&gt; and $10");
    expect(html).not.toContain('class="math-inline"');
  });

  it("sets rtl for Arabic messages and keeps math ltr", () => {
    const html = buildMathHtml("المعادلة $x^2$ هنا", theme);
    expect(html).toContain('<html dir="rtl">');
    expect(html).toContain('class="math-inline" dir="ltr"');
  });

  it("supports chemistry through mhchem", () => {
    const html = buildMathHtml("$\\ce{2H2 + O2 -> 2H2O}$", theme);
    expect(html).toContain('class="katex"');
    // mhchem renders \ce{...} as upright roman letters; KaTeX marks bad input with class "katex-error".
    expect(html).toContain("mord mathrm");
    expect(html).toContain("x-arrow");
    expect(html).not.toContain("katex-error");
    expect(html).not.toContain('class="tex-error"');
  });

  it("marks invalid LaTeX with katex-error instead of throwing", () => {
    const html = buildMathHtml("$\\frac{1}{$", theme);
    expect(html).toContain("katex-error");
  });

  it("caches identical renders", () => {
    clearMathHtmlCache();
    const a = buildMathHtml("$a$", theme);
    const b = buildMathHtml("$a$", theme);
    expect(a).toBe(b);
  });
});

describe("historyToLines figures", () => {
  it("carries figures from reopened chats, even on a figure-only reply", () => {
    const lines = historyToLines([
      { seq: 1, role: "user", text: "plot x^2" },
      { seq: 2, role: "sophia", text: "Here it is: $y = x^2$", figures: [{ id: "p1", url: "/sophia/figures/p1", alt: "Parabola", width: 1200, height: 800 }] },
      { seq: 3, role: "sophia", text: "", figures: [{ id: "p2" }] },
      { seq: 4, role: "sophia", text: "" },
    ]);
    expect(lines.map((l) => l.id)).toEqual(["h-1", "h-2", "h-3"]);
    expect(lines[1]?.figures?.[0]).toMatchObject({ id: "p1", alt: "Parabola" });
    expect(lines[2]?.figures?.[0]).toMatchObject({ id: "p2", url: "/sophia/figures/p2" });
    expect(lines[0]?.figures).toBeUndefined();
  });
});
