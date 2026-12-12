import { describe, expect, it } from "vitest";
import { isNewBuild, safeDownloadUrl } from "./app-version";

describe("web update notice", () => {
  it("detects a changed build id", () => {
    expect(isNewBuild("a", "b")).toBe(true);
    expect(isNewBuild("a", "a")).toBe(false);
    expect(isNewBuild(null, "b")).toBe(false);
    expect(isNewBuild("dev", "b")).toBe(false);
  });
  it("only accepts https download links", () => {
    expect(safeDownloadUrl("https://github.com/x/y/releases/latest")).toBe("https://github.com/x/y/releases/latest");
    expect(safeDownloadUrl("javascript:alert(1)")).toBeNull();
    expect(safeDownloadUrl("")).toBeNull();
  });
});
