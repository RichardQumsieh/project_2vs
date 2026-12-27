import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readSrc(name: string): string {
  return readFileSync(resolve(__dirname, name), "utf8");
}

describe("Build 77 audit polish: loading states, RTL inputs, and accessibility labels", () => {
  it("SophiaRoutinesScreen renders a loading indicator before showing empty state and supports RTL inputs", () => {
    const src = readSrc("sophia-routines-screen.tsx");
    expect(src).toContain("const [loading, setLoading] = useState(true)");
    expect(src).toContain("ActivityIndicator");
    expect(src).toContain("isRTL()");
    expect(src).toContain('accessibilityLabel={t("routines.create")}');
    expect(src).toContain('accessibilityLabel={t("routines.delete")}');
  });

  it("SophiaMemoryScreen renders a loading indicator before showing empty state and localizes accessibility labels", () => {
    const src = readSrc("sophia-memory-screen.tsx");
    expect(src).toContain("const [loading, setLoading] = useState(true)");
    expect(src).toContain("ActivityIndicator");
    expect(src).toContain("isRTL()");
    expect(src).not.toContain("accessibilityLabel={`Delete ${item.kind}`}");
    expect(src).toContain('accessibilityLabel={t("glassMemory.clearAll")}');
  });

  it("SophiaDocumentCard, SophiaDocViewer, and SavedScreen expose accessibility labels on icon and action buttons", () => {
    const docCard = readSrc("sophia-document-card.tsx");
    expect(docCard).toContain('accessibilityLabel={t("app.close")}');
    expect(docCard).toContain("isRTL()");

    const docViewer = readSrc("sophia-doc-viewer.tsx");
    expect(docViewer).toContain('accessibilityLabel={t("app.close")}');

    const saved = readSrc("saved-screen.tsx");
    expect(saved).toContain('accessibilityLabel={t("saved.openChat")}');
  });
});
