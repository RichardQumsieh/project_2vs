import { describe, expect, it } from "vitest";
import { LRI, LRM, PDI, RLI, RLM, bidiText, contentDirection, directionStyle, firstStrongDirection, hasRtl, stripBidiMarks } from "./bidi";
import { contrastRatio, inkOn } from "./screen-colors-tokens";
const lightPalette = { bg: "#F7F6F2", paper: "#FFFFFF", ink: "#272433", purple: "#6D55A5", lilac: "#F0ECF7" };
const darkPalette = { bg: "#141218", paper: "#1E1B24", ink: "#F4F1EA", purple: "#C4B0F0", lilac: "#2A2438" };
const floatingPalette = { bg: "#070914", paper: "rgba(16, 22, 42, 0.78)", ink: "#F4F7FF", purple: "#67E8F9", lilac: "rgba(30, 24, 58, 0.88)" };

describe("first strong direction", () => {
  it("uses the first strong character, skipping digits and punctuation", () => {
    expect(firstStrongDirection("مرحبا")).toBe("rtl");
    expect(firstStrongDirection("Hello")).toBe("ltr");
    expect(firstStrongDirection("123 - مرحبا Hello")).toBe("rtl");
    expect(firstStrongDirection("(2026) Hello مرحبا")).toBe("ltr");
    expect(firstStrongDirection("🙂 42")).toBeNull();
    expect(firstStrongDirection("")).toBeNull();
  });

  it("falls back to the layout direction for neutral text", () => {
    expect(contentDirection("123", true)).toBe("rtl");
    expect(contentDirection("123", false)).toBe("ltr");
    expect(contentDirection("Hello", true)).toBe("ltr");
  });

  it("detects Arabic letters", () => {
    expect(hasRtl("hello")).toBe(false);
    expect(hasRtl("hello عالم")).toBe(true);
  });
});

describe("bidi display text", () => {
  it("leaves pure English unchanged", () => {
    expect(bidiText("See you at 5, ok?")).toBe("See you at 5, ok?");
  });

  it("starts Arabic paragraphs with a right-to-left mark", () => {
    expect(bidiText("مرحبا بك").startsWith(RLM)).toBe(true);
  });

  it("isolates emails, links and Latin words inside Arabic", () => {
    const out = bidiText("راسلني على name@example.com من فضلك");
    expect(out).toContain(LRI + "name@example.com" + PDI);
    const link = bidiText("افتح https://sophia.app/x ثم أخبرني.");
    expect(link).toContain(LRI + "https://sophia.app/x" + PDI);
    const mixed = bidiText("هل جربت Sophia اليوم؟");
    expect(mixed).toContain(LRI + "Sophia" + PDI);
    // The Latin word inside the email is not isolated twice.
    expect(out.split(LRI).length - 1).toBe(1);
  });

  it("keeps sentence punctuation outside the isolate", () => {
    const out = bidiText("راسلني على name@example.com.");
    expect(out).toContain(LRI + "name@example.com" + PDI + ".");
  });

  it("isolates Arabic phrases inside an English sentence", () => {
    const out = bidiText("She said مرحبا يا صديقي and left");
    expect(out.startsWith(LRM)).toBe(true);
    expect(out).toContain(RLI + "مرحبا يا صديقي" + PDI);
  });

  it("does not change the visible characters", () => {
    const text = "راسلني على name@example.com من فضلك";
    expect(stripBidiMarks(bidiText(text))).toBe(text);
    expect(bidiText(bidiText(text))).toBe(bidiText(text));
  });
});

describe("alignment by content", () => {
  it("puts Arabic on the right and English on the left in both layouts", () => {
    expect(directionStyle("مرحبا", false)).toEqual({ writingDirection: "rtl", textAlign: "right" });
    expect(directionStyle("Hello", false)).toEqual({ writingDirection: "ltr", textAlign: "left" });
    // In an RTL layout React Native swaps left and right.
    expect(directionStyle("مرحبا", true)).toEqual({ writingDirection: "rtl", textAlign: "left" });
    expect(directionStyle("Hello", true)).toEqual({ writingDirection: "ltr", textAlign: "right" });
  });
});

describe("theme contrast on email, recovery and notifications", () => {
  const palettes = { light: lightPalette, dark: darkPalette, floating: floatingPalette };
  it("primary button labels reach 4.5:1 on every palette", () => {
    for (const [name, p] of Object.entries(palettes)) {
      const fill = name === "floating" ? "#67E8F9" : p.purple;
      expect(contrastRatio(inkOn(fill), fill), name).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("light theme keeps white labels on the purple button", () => {
    expect(inkOn(lightPalette.purple)).toBe("#FFFFFF");
  });
  it("secondary button labels and inputs are readable on dark and floating", () => {
    for (const [name, p] of Object.entries(palettes)) {
      expect(contrastRatio(p.purple, p.lilac, p.bg), name + " secondary").toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.ink, p.paper, p.bg), name + " input").toBeGreaterThanOrEqual(4.5);
    }
  });
  it("the old fixed colours failed on dark and floating accents", () => {
    expect(contrastRatio("#FFFFFF", darkPalette.purple)).toBeLessThan(3);
    expect(contrastRatio("#FFFFFF", floatingPalette.purple)).toBeLessThan(3);
    expect(contrastRatio("#6D55A5", darkPalette.bg)).toBeLessThan(4.5);
  });
});

describe("bidi parts for smart text", () => {
  it("joins back to the bidi display string and keeps links intact", async () => {
    const { bidiParts } = await import("./bidi");
    const text = "راسلني على sophia.app.team@gmail.com أو افتح https://sophia.app اليوم";
    const parts = [
      { kind: "text", text: "راسلني على " },
      { kind: "link", text: "sophia.app.team@gmail.com", url: "mailto:x" },
      { kind: "text", text: " أو افتح " },
      { kind: "link", text: "https://sophia.app", url: "https://sophia.app" },
      { kind: "text", text: " اليوم" },
    ];
    const out = bidiParts(text, parts);
    expect(stripBidiMarks(out.map((p) => p.text).join(""))).toBe(text);
    expect(out[0]!.text.startsWith(RLM)).toBe(true);
    expect(out[1]!.text).toBe(LRI + "sophia.app.team@gmail.com" + PDI);
    expect(out[3]!.text).toBe(LRI + "https://sophia.app" + PDI);
  });
  it("leaves English parts unchanged", async () => {
    const { bidiParts } = await import("./bidi");
    const parts = [{ kind: "text", text: "see " }, { kind: "link", text: "sophia.app", url: "https://sophia.app" }];
    expect(bidiParts("see sophia.app", parts)).toEqual(parts);
  });
});
