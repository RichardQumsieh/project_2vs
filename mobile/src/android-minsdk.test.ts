import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

describe("Android 10 support (minSdk 29)", () => {
  it("targets Android 10 as the oldest supported version and keeps target SDK 36", () => {
    const app = JSON.parse(readFileSync(join(root, "app.json"), "utf8")) as {
      expo: { plugins: Array<string | [string, { android?: { minSdkVersion?: number; targetSdkVersion?: number } }]> };
    };
    const props = app.expo.plugins.find((p) => Array.isArray(p) && p[0] === "expo-build-properties") as
      | [string, { android?: { minSdkVersion?: number; targetSdkVersion?: number } }]
      | undefined;
    expect(props?.[1].android?.minSdkVersion).toBe(29);
    // Google Play requires target SDK 36 for new apps; lowering minSdk must not change it.
    expect(props?.[1].android?.targetSdkVersion ?? 36).toBe(36);
  });

  it("uses the dataSync foreground service type for ongoing calls below Android 11", () => {
    const source = readFileSync(join(root, "native/call/CallForegroundService.kt"), "utf8");
    const body = source.slice(source.indexOf("private fun ongoingType()"));
    const guard = body.indexOf("Build.VERSION.SDK_INT < Build.VERSION_CODES.R");
    const mic = body.indexOf("FOREGROUND_SERVICE_TYPE_MICROPHONE");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(mic);
    expect(body.slice(guard, mic)).toContain("FOREGROUND_SERVICE_TYPE_DATA_SYNC");
  });

  it("declares dataSync on the call service so Android 10 accepts that type", () => {
    const plugin = readFileSync(join(root, "plugins/with-call-notifications.js"), "utf8");
    expect(plugin).toMatch(/foregroundServiceType": "[^"]*dataSync/);
  });
});
