import { describe, expect, it } from "vitest";
import { libraryItemId, loadLibrary, saveLibraryItem, removeLibraryItem, loadMiniStore, saveMiniStore, memoryKv, queueLivingShare, takeLivingShares } from "./living-store";
import { BUILTIN_MINI_APPS } from "../../frontend/lib/living/builtins";
import { encodeMiniAppPayload, parseMiniAppPayload } from "../../frontend/lib/living/ui-spec";
import { vibeForPrompt, vibeMotion, vibeSound, parseThemeVibe } from "../../frontend/lib/themes/vibe";
import { messagePreviewText } from "../../frontend/lib/chat-payload";

describe("living library", () => {
  it("saves, dedupes and removes mini-apps", async () => {
    const kv = memoryKv();
    const app = BUILTIN_MINI_APPS[0];
    await saveLibraryItem(kv, { kind: "miniapp", app, savedAt: "2026-01-01" });
    await saveLibraryItem(kv, { kind: "miniapp", app, savedAt: "2026-01-02" });
    const items = await loadLibrary(kv);
    expect(items).toHaveLength(1);
    await removeLibraryItem(kv, libraryItemId(items[0]));
    expect(await loadLibrary(kv)).toHaveLength(0);
  });
  it("keeps a mini-app store per app", async () => {
    const kv = memoryKv();
    await saveMiniStore(kv, "a", { __state: { n: 1 } });
    expect(await loadMiniStore(kv, "a")).toEqual({ __state: { n: 1 } });
    expect(await loadMiniStore(kv, "b")).toEqual({});
  });
  it("queues shares for one conversation once", () => {
    const app = BUILTIN_MINI_APPS[1];
    queueLivingShare("c1", encodeMiniAppPayload(app));
    const out = takeLivingShares("c1");
    expect(out).toHaveLength(1);
    expect(parseMiniAppPayload(out[0])?.id).toBe(app.id);
    expect(takeLivingShares("c1")).toHaveLength(0);
  });
  it("previews mini-app payloads in the inbox", () => {
    expect(messagePreviewText(encodeMiniAppPayload(BUILTIN_MINI_APPS[0]))).toContain("Mini-app");
  });
});

describe("theme vibe", () => {
  it("maps prompts to motion and sound", () => {
    const vibe = vibeForPrompt("cozy rainy night");
    expect(parseThemeVibe(vibe)).toEqual(vibe);
    const motion = vibeMotion(vibe);
    expect(motion.pressedScale).toBeGreaterThan(0.8);
    expect(motion.pressedScale).toBeLessThan(1);
    const sound = vibeSound({ ...vibe, sound: "silent" });
    expect(sound.muted).toBe(true);
  });
});
