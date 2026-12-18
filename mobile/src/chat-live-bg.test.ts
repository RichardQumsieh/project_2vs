import { describe, expect, it } from "vitest";
import { CHAT_LIVE_BG_TEMPLATES, findChatLiveBg, liveBgStorageKey, parseLiveBgId } from "./chat-live-bg-model";

describe("chat live background templates", () => {
  it("provides at least 8 unique curated templates with valid palettes", () => {
    expect(CHAT_LIVE_BG_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    const ids = new Set(CHAT_LIVE_BG_TEMPLATES.map((t) => t.id));
    expect(ids.size).toBe(CHAT_LIVE_BG_TEMPLATES.length);
    for (const template of CHAT_LIVE_BG_TEMPLATES) {
      expect(template.dark.length).toBe(4);
      expect(template.light.length).toBe(4);
      expect(template.periodMs).toBeGreaterThanOrEqual(8000);
      expect(findChatLiveBg(template.id)?.name).toBe(template.name);
    }
  });

  it("parses valid ids and rejects unknown values", () => {
    expect(parseLiveBgId("aurora")).toBe("aurora");
    expect(parseLiveBgId("  starfield ")).toBe("starfield");
    expect(parseLiveBgId("unknown")).toBeNull();
    expect(parseLiveBgId("")).toBeNull();
    expect(parseLiveBgId(null)).toBeNull();
  });

  it("sanitizes SecureStore keys for any conversation id", () => {
    const key = liveBgStorageKey("conv/123:abc?x=1");
    expect(/^[A-Za-z0-9._-]+$/.test(key)).toBe(true);
    expect(key.startsWith("sophia.chatLiveBg.")).toBe(true);
  });
});
