import { describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}));

import { chromeScheme, isChromeTheme } from "./theme-preference";

describe("chrome theme preference", () => {
  it("treats floating colours as the dark glass scheme and ignores unknown values", () => {
    expect(isChromeTheme("floating")).toBe(true);
    expect(isChromeTheme("sepia")).toBe(false);
    expect(chromeScheme("floating", "light")).toBe("dark");
    expect(chromeScheme("system", "light")).toBe("light");
    expect(chromeScheme("light", "dark")).toBe("light");
  });
});
