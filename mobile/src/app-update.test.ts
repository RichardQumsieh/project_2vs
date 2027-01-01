import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareVersions, installedLabel, isNewer, parseLatestRelease, releaseKey, shouldCheck, updateStatus, CHECK_INTERVAL_MS, isPlayStoreBuild, updateTargets, PLAY_STORE_WEB_URL, SIDELOAD_FALLBACK_URL } from "./app-update";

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

describe("Google Play update routing", () => {
  it("treats only explicit flags as a Play build", () => {
    expect(isPlayStoreBuild("1")).toBe(true);
    expect(isPlayStoreBuild("true")).toBe(true);
    expect(isPlayStoreBuild(undefined)).toBe(false);
    expect(isPlayStoreBuild("")).toBe(false);
    expect(isPlayStoreBuild("0")).toBe(false);
  });

  it("sends Play builds to the Play listing and never to an APK", () => {
    const targets = updateTargets(latest(), true);
    expect(targets[0]).toBe("market://details?id=com.sophia.messenger");
    expect(targets).toContain(PLAY_STORE_WEB_URL);
    expect(targets.some((url) => /\.apk|github\.com/i.test(url))).toBe(false);
    expect(updateTargets(null, true).some((url) => /\.apk|github\.com/i.test(url))).toBe(false);
  });

  it("keeps the APK download for sideloaded builds", () => {
    expect(updateTargets(latest(), false)).toEqual(["https://x.test/a.apk"]);
    expect(updateTargets(latest({ downloadUrl: "" }), false)).toEqual([SIDELOAD_FALLBACK_URL]);
    expect(updateTargets(null, false)).toEqual([SIDELOAD_FALLBACK_URL]);
  });
});

describe("Play build configuration", () => {
  it("builds the production profile as an app bundle with the Play flag", () => {
    const eas = JSON.parse(readFileSync(new URL("../eas.json", import.meta.url), "utf8"));
    expect(eas.build.production.android.buildType).toBe("app-bundle");
    expect(eas.build.production.env.EXPO_PUBLIC_PLAY_STORE).toBe("1");
    expect(eas.build.preview.env.EXPO_PUBLIC_PLAY_STORE).toBeUndefined();
    expect(eas.build.preview.android.buildType).toBe("apk");
  });

  it("blocks overlay and contacts-write permissions", () => {
    const app = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
    expect(app.expo.android.blockedPermissions).toEqual(expect.arrayContaining([
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.WRITE_CONTACTS",
    ]));
  });
});
