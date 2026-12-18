import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { ALTERNATE_ICONS, addIconAliases } = require("./with-alternate-app-icons.js");

describe("with-alternate-app-icons config plugin", () => {
  it("adds all 5 disabled activity-alias entries idempotently", () => {
    const manifest: Record<string, any> = {
      manifest: {
        application: [{ $: { "android:name": ".MainApplication" } }],
      },
    };
    addIconAliases(manifest);
    addIconAliases(manifest);
    const aliases = manifest.manifest.application[0]["activity-alias"];
    expect(aliases).toHaveLength(ALTERNATE_ICONS.length);
    for (const alias of aliases) {
      expect(alias.$["android:enabled"]).toBe("false");
      expect(alias.$["android:targetActivity"]).toBe(".MainActivity");
      expect(alias.$["android:exported"]).toBe("true");
    }
  });
});
