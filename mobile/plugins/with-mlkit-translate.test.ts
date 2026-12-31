import { describe, expect, it } from "vitest";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require("./with-mlkit-translate.js");

describe("with-mlkit-translate config plugin", () => {
  it("injects ML Kit translate and language-id dependencies once", () => {
    const gradle = "android {}\ndependencies {\n    implementation 'foo:bar:1.0'\n}\n";
    const once = plugin.addMlKitDependencies(gradle);
    expect(once).toContain('implementation "com.google.mlkit:translate:17.0.3"');
    expect(once).toContain('implementation "com.google.mlkit:language-id:17.0.6"');
    expect(plugin.addMlKitDependencies(once)).toBe(once);
  });

  it("registers SophiaMlKitTranslatePackage in MainApplication once", () => {
    const mainApp = "PackageList(this).packages.apply {\n              // add(MyReactNativePackage())\n            }";
    const once = plugin.registerPackageInMainApplication(mainApp);
    expect(once).toContain("add(com.sophia.messenger.translate.SophiaMlKitTranslatePackage())");
    expect(plugin.registerPackageInMainApplication(once)).toBe(once);
  });
});
