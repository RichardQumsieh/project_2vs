import { describe, expect, it } from "vitest";
import rawPlugin from "./with-wake-word";
const plugin = rawPlugin as unknown as { registerWakeWordPackage: (src: string) => string; addWakeWordManifest: (m: any) => any };

describe("with-wake-word Expo config plugin", () => {
  it("registers WakeWordPackage in MainApplication.kt idempotently", () => {
    const sample = [
      "package com.sophia.messenger",
      "",
      "class MainApplication : Application() {",
      "  override fun getPackages(): List<ReactPackage> =",
      "    PackageList(this).packages.apply {",
      "      // Packages that cannot be autolinked yet can be added manually here",
      "    }",
      "}",
    ].join("\n");
    const once = plugin.registerWakeWordPackage(sample);
    expect(once).toContain("import com.sophia.messenger.wakeword.WakeWordPackage");
    expect(once).toContain("add(WakeWordPackage())");
    const twice = plugin.registerWakeWordPackage(once);
    expect(twice).toBe(once);
  });

  it("adds microphone foreground service permissions and service declaration idempotently", () => {
    const manifest = {
      manifest: {
        "uses-permission": [],
        application: [{ service: [] }],
      },
    };
    const once = plugin.addWakeWordManifest(manifest);
    const perms = once.manifest["uses-permission"].map((p: { $: { "android:name": string } }) => p.$["android:name"]);
    expect(perms).toContain("android.permission.FOREGROUND_SERVICE");
    expect(perms).toContain("android.permission.FOREGROUND_SERVICE_MICROPHONE");
    expect(once.manifest.application[0].service).toHaveLength(1);
    expect(once.manifest.application[0].service[0].$["android:foregroundServiceType"]).toBe("microphone");

    const twice = plugin.addWakeWordManifest(once);
    expect(twice.manifest.application[0].service).toHaveLength(1);
  });
});
