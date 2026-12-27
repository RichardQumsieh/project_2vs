import { describe, expect, it } from "vitest";
import { hasMath, parseMathText } from "./math-text";

const kinds = (s: string) => parseMathText(s).map((x) => (x.type === "text" ? "t:" + x.text : x.type[0] + ":" + x.tex));

describe("parseMathText", () => {
  it("parses inline and display math", () => {
    expect(kinds("The area is $A = \\pi r^2$ exactly.")).toEqual(["t:The area is ", "i:A = \\pi r^2", "t: exactly."]);
    expect(kinds("Before\n$$\\int_0^1 x\\,dx = \\tfrac12$$\nAfter")).toEqual(["t:Before\n", "d:\\int_0^1 x\\,dx = \\tfrac12", "t:\nAfter"]);
  });

  it("supports \\( \\) and \\[ \\]", () => {
    expect(kinds("So \\(E=mc^2\\) holds")).toEqual(["t:So ", "i:E=mc^2", "t: holds"]);
    expect(kinds("\\[x = 1\\]")).toEqual(["d:x = 1"]);
  });

  it("keeps escaped dollars literal", () => {
    expect(kinds("It costs \\$5 and \\$x\\$")).toEqual(["t:It costs $5 and $x$"]);
    expect(hasMath("\\$x\\$")).toBe(false);
  });

  it.each([
    "It costs $5.",
    "Prices range from $5 to $10.",
    "Between $5 and $10 per ticket",
    "Pay $20/$30 depending on the plan",
    "About $5-$10 each",
    "$5, $10, and $15 are the options",
    "Either $5 or $10",
    "US$5 and US$9",
    "Costs $5 dollars, maybe $6 dollars",
    "Budget: $1,200 and $2,400",
    "a $ sign alone",
    "$ x $",
    "$$ $$",
    "unclosed $x + 1",
  ])("does not treat currency or stray dollars as math: %s", (s) => {
    expect(hasMath(s)).toBe(false);
    expect(parseMathText(s).map((x) => (x.type === "text" ? x.text : "")).join("")).toBe(s);
  });

  it.each([
    ["$2x + 1 = 5$", "2x + 1 = 5"],
    ["$5$", "5"],
    ["$x$", "x"],
    ["$\\$5$", "\\$5"],
    ["Let $n = 5$ and $m = 10$.", "n = 5"],
  ])("still parses real inline math: %s", (s, tex) => {
    const math = parseMathText(s).filter((x) => x.type === "inline");
    expect(math[0]).toMatchObject({ tex });
  });

  it("handles currency next to math", () => {
    expect(kinds("A $5 coffee, and $E = mc^2$ is energy")).toEqual(["t:A $5 coffee, and ", "i:E = mc^2", "t: is energy"]);
  });

  it("does not parse math inside code", () => {
    expect(hasMath("Use ~$x$~ in code".replace(/~/g, "\u0060"))).toBe(false);
    expect(hasMath("~~~\n$x$\n~~~".replace(/~/g, "\u0060"))).toBe(false);
  });

  it("does not let inline math cross a blank line", () => {
    expect(hasMath("$a\n\nb$")).toBe(false);
  });

  it("keeps Arabic text around math", () => {
    expect(kinds("المساحة هي $A = \\pi r^2$ تقريباً")).toEqual(["t:المساحة هي ", "i:A = \\pi r^2", "t: تقريباً"]);
  });

  it("keeps the raw source for copying", () => {
    const seg = parseMathText("$$x$$")[0];
    expect(seg).toEqual({ type: "display", tex: "x", raw: "$$x$$" });
  });
});
