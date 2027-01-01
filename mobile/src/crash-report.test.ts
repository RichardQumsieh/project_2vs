import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android", Version: 33 } }));
vi.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "84" }));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock("./i18n", () => ({ appLocale: () => "en", t: (key: string) => key }));
vi.mock("./api", () => ({ WEB_URL: "https://sophia.apps.grok.bot" }));

import { buildCrashPayload, scrubCrashText } from "./crash-report";
import { crashAr, crashEn } from "./i18n-crash";

describe("crash reports", () => {
  it("scrubs emails, tokens, query strings and phone numbers before sending", () => {
    const dirty = "Failed for sara@example.com with Bearer abc123 at https://api.sophia-build.com/x?token=zzz phone +962791234567";
    const clean = scrubCrashText(dirty);
    expect(clean).not.toContain("sara@example.com");
    expect(clean).not.toContain("abc123");
    expect(clean).not.toContain("token=zzz");
    expect(clean).not.toContain("791234567");
    expect(clean).toContain("Failed for");
  });

  it("builds an anonymous payload with app and device versions", () => {
    const error = new Error("Cannot read property of undefined for omar@example.com");
    const payload = buildCrashPayload("render", error, "\n    in AvatarRoom", new Date("2027-01-01T06:00:00Z"));
    expect(payload.kind).toBe("render");
    expect(payload.message).toContain("Cannot read property");
    expect(payload.message).not.toContain("omar@example.com");
    expect(payload.componentStack).toContain("AvatarRoom");
    expect(payload.platform).toBe("android");
    expect(payload.buildVersion).toBe("84");
    expect(payload.occurredAt).toBe("2027-01-01T06:00:00.000Z");
    expect(Object.keys(payload).sort()).toEqual(["appVersion", "buildVersion", "componentStack", "kind", "language", "message", "occurredAt", "osVersion", "platform", "stack"]);
  });

  it("wraps the whole app in the error boundary and installs the global handler", () => {
    const app = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");
    expect(app).toContain("<AppErrorBoundary>");
    expect(app.indexOf("<AppErrorBoundary>")).toBeLessThan(app.indexOf("<AppContent />"));
    const entry = readFileSync(join(__dirname, "..", "index.js"), "utf8");
    expect(entry).toContain("installGlobalCrashHandler()");
  });

  it("has English and Arabic recovery copy", () => {
    expect(Object.keys(crashEn).sort()).toEqual(Object.keys(crashAr).sort());
    expect(crashEn["crash.retry"]).toBe("Try again");
  });
});
