import { describe, expect, it } from "vitest";
import { compareVersions, installedLabel, isNewer, parseLatestRelease, releaseKey, shouldCheck, updateStatus, CHECK_INTERVAL_MS } from "./app-update";

const latest = (over: Partial<ReturnType<typeof base>> = {}) => ({ ...base(), ...over });
function base() {
  return { platform: "android", version: "1.0.0", build: 45, notes: ["A"], downloadUrl: "https://x.test/a.apk", minSupportedBuild: 0, publishedAt: "2026-12-12T00:00:00.000Z" };
}

describe("app update logic", () => {
  it("compares versions numerically", () => {
    expect(compareVersions("1.2.10", "1.2.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("v2.0.0", "1.9.9")).toBeGreaterThan(0);
  });

  it("detects newer builds and versions", () => {
    expect(isNewer(latest(), { version: "1.0.0", build: 44 })).toBe(true);
    expect(isNewer(latest(), { version: "1.0.0", build: 45 })).toBe(false);
    expect(isNewer(latest(), { version: "1.0.0", build: 46 })).toBe(false);
    expect(isNewer(latest({ build: 0 }), { version: "1.0.0", build: 1 })).toBe(false);
    expect(isNewer(latest({ version: "1.1.0" }), { version: "1.0.0", build: null })).toBe(true);
  });

  it("blocks builds below minSupportedBuild", () => {
    expect(updateStatus(latest({ minSupportedBuild: 45 }), { version: "1.0.0", build: 44 })).toBe("required");
    expect(updateStatus(latest({ minSupportedBuild: 44 }), { version: "1.0.0", build: 44 })).toBe("available");
    expect(updateStatus(latest({ build: 44 }), { version: "1.0.0", build: 44 })).toBe("current");
    expect(updateStatus(null, { version: "1.0.0", build: 44 })).toBe("current");
    // Unknown installed build (dev client) never blocks.
    expect(updateStatus(latest({ minSupportedBuild: 45 }), { version: "1.0.0", build: null })).toBe("current");
  });

  it("parses and sanitises the server payload", () => {
    const parsed = parseLatestRelease({ version: "1.0.0", build: 45, notes: [" A ", 3, ""], downloadUrl: "javascript:alert(1)", minSupportedBuild: "40" });
    expect(parsed?.notes).toEqual(["A"]);
    expect(parsed?.downloadUrl).toBe("");
    expect(parsed?.minSupportedBuild).toBe(40);
    expect(parseLatestRelease({ version: "1.0.0" })).toBeNull();
    expect(parseLatestRelease(null)).toBeNull();
    expect(releaseKey(latest())).toBe("1.0.0+45");
  });

  it("throttles checks", () => {
    const now = 10 * CHECK_INTERVAL_MS;
    expect(shouldCheck(null, now, "foreground")).toBe(true);
    expect(shouldCheck(now - 1000, now, "foreground")).toBe(false);
    expect(shouldCheck(now - 1000, now, "manual")).toBe(true);
    expect(shouldCheck(now - 1000, now, "launch")).toBe(true);
    expect(shouldCheck(now - 60 * 60 * 1000, now, "interval")).toBe(false);
    expect(shouldCheck(now - CHECK_INTERVAL_MS, now, "interval")).toBe(true);
    expect(installedLabel({ version: "1.0.0", build: 44 })).toBe("Version 1.0.0 (build 44)");
  });
});
