import { vi } from "vitest";
vi.mock("expo-file-system/legacy", () => ({ cacheDirectory: "/tmp/", EncodingType: { Base64: "base64" }, writeAsStringAsync: vi.fn() }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: vi.fn(async () => false), shareAsync: vi.fn() }));
vi.mock("./api", () => ({ API_URL: "https://api.example.com", request: vi.fn(), requestBytes: vi.fn() }));
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bidiDocText, DOC_THEME_PALETTES, formatLatexReadable, getDocPalette, resolveDocImageSource, sampleMathCurve } from "./sophia-docs-api";
import { en } from "./i18n-en";
import { ar } from "./i18n-ar";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Sophia Presentations & Documents Studio (mobile)", () => {
  it("provides 6 cohesive theme palettes with fallback", () => {
    expect(Object.keys(DOC_THEME_PALETTES)).toHaveLength(6);
    expect(getDocPalette("petra_sand").id).toBe("petra_sand");
    expect(getDocPalette("unknown").id).toBe("obsidian_gold");
  });

  it("samples math curves accurately for SVG function plotting", () => {
    const pts = sampleMathCurve("y = -x^2 + 4x", 0, 4, 40);
    expect(pts.length).toBeGreaterThan(30);
    const peak = pts.reduce((best, p) => (p.y > best.y ? p : best), pts[0]!);
    expect(Math.abs(peak.x - 2)).toBeLessThan(0.15);
    expect(Math.abs(peak.y - 4)).toBeLessThan(0.15);
  });

  it("formats LaTeX expressions into clean readable notation", () => {
    expect(formatLatexReadable("\\frac{a}{b} + \\sqrt{x} \\approx \\pi")).toBe("(a) / (b) + √(x) ≈ π");
  });

  it("isolates mixed Arabic/English runs with Unicode RLM and LRI/PDI", () => {
    const mixed = bidiDocText("عرض PowerPoint عن البتراء 2027", true);
    expect(mixed.startsWith("\u200F")).toBe(true);
    expect(mixed).toContain("\u2066PowerPoint\u2069");
    expect(bidiDocText("Pure English slide")).toBe("Pure English slide");
  });

  it("uses timed cubic easing only (no springs) and GlassOrbs in the card/viewer", () => {
    const card = read("./sophia-doc-card.tsx");
    const viewer = read("./sophia-doc-viewer.tsx");
    expect(card).toContain("GlassOrbs");
    expect(viewer).toContain("withTiming");
    expect(viewer).not.toMatch(/withSpring|withDecay/);
    expect(card).not.toMatch(/withSpring|withDecay/);
  });

  it("resolves presigned https, data URIs, and authenticated backend image paths", () => {
    expect(resolveDocImageSource("https://s3.example.com/signed.png", "sid=1")).toEqual({ uri: "https://s3.example.com/signed.png" });
    expect(resolveDocImageSource("data:image/png;base64,abc", "sid=1")).toEqual({ uri: "data:image/png;base64,abc" });
    expect(resolveDocImageSource("/sophia/docs/doc_1/image/slide-0", "sid=1")).toEqual({
      uri: "https://api.example.com/sophia/docs/doc_1/image/slide-0",
      headers: { Cookie: "sid=1" },
    });
  });

  it("uses react-native-safe-area-context insets, renders slide photos, and exposes dismiss/minimize controls", () => {
    const viewer = read("./sophia-doc-viewer.tsx");
    const card = read("./sophia-doc-card.tsx");
    expect(viewer).toContain("useSafeAreaInsets");
    expect(viewer).toContain("react-native-safe-area-context");
    expect(viewer).not.toContain("SafeAreaView");
    expect(viewer).toContain("resolveDocImageSource");
    expect(viewer).toContain("<Image");
    expect(card).toContain("onDismiss");
    expect(card).toContain("setMinimized");
  });

  it("has matching English and Arabic strings for sophiaDocs", () => {
    const enKeys = Object.keys(en).filter((k) => k.startsWith("sophiaDocs.")).sort();
    const arKeys = Object.keys(ar).filter((k) => k.startsWith("sophiaDocs.")).sort();
    expect(enKeys.length).toBeGreaterThanOrEqual(14);
    expect(arKeys).toEqual(enKeys);
  });
});
