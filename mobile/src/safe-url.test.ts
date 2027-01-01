import { describe, expect, it } from "vitest";
import { safeExternalUrl } from "./safe-url";

describe("safeExternalUrl", () => {
  it("allows https and http URLs without embedded credentials", () => {
    expect(safeExternalUrl("https://sophia.apps.grok.bot/help")).toBe("https://sophia.apps.grok.bot/help");
    expect(safeExternalUrl("http://example.com/article")).toBe("http://example.com/article");
  });

  it("blocks dangerous or non-web URL schemes", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///data/data/com.sophia.messenger/databases/sophia-chat.db",
      "intent://scan/#Intent;scheme=zxing;end",
      "content://com.android.contacts/contacts",
      "tel:+1234567890",
      "https://user:pass@example.com/",
      "",
      null,
      undefined,
    ]) {
      expect(safeExternalUrl(bad)).toBeNull();
    }
  });
});
