import { describe, expect, it } from "vitest";
import { avatarChromeFrame, confirmationCopy, parseAvatarTools, searchLocalLines, toolNeedsConfirmation } from "./avatar-tools";
import { FACE_CLEAR_RATIO } from "./avatar-motion";

describe("avatar tools and chrome", () => {
  it("confirms calls and drops tools that are not in the allowlist", () => {
    const tools = parseAvatarTools([
      { name: "start_call", arguments: { query: "Ada", mode: "video" } },
      { name: "search_messages", arguments: { query: "jazz" } },
      { name: "send_message", arguments: { text: "hello" } },
      { name: "generate_theme", arguments: { prompt: "ocean" } },
      { name: "change_settings", arguments: { key: "deleteAccount", value: true } },
    ]);
    expect(tools.map((tool) => tool.name)).toEqual(["start_call", "search_messages", "generate_theme"]);
    expect(tools[0]?.confirm).toBe(true);
    expect(tools[1]?.confirm).toBe(false);
    expect(confirmationCopy(tools[0]!).toLowerCase()).toContain("confirm");
    expect(toolNeedsConfirmation("delete_message", {})).toBe(true);
  });

  it("searches only the Sophia lines it was given", () => {
    const hits = searchLocalLines("jazz", [
      { id: "1", text: "I like jazz", source: "sophia" },
      { id: "2", text: "The board decision stays private", source: "sophia" },
    ]);
    expect(hits.map((hit) => hit.id)).toEqual(["1"]);
    expect(searchLocalLines("a", [{ id: "1", text: "a secret", source: "sophia" }])).toEqual([]);
  });

  it("hugs content under a 46% cap and stays above the keyboard and below the top bar", () => {
    for (const [screenHeight, insetTop, insetBottom] of [[844, 47, 34], [740, 24, 16]] as const) {
      const idle = avatarChromeFrame({ screenHeight, keyboardHeight: 0, insetTop, insetBottom });
      const typing = avatarChromeFrame({ screenHeight, keyboardHeight: 320, insetTop, insetBottom });
      expect(idle.maxHeight).toBeLessThanOrEqual(screenHeight * 0.46);
      expect(idle.coversFace).toBe(false);
      expect(idle.topBarTop).toBeGreaterThanOrEqual(insetTop);
      expect(typing.inputAboveKeyboard).toBe(true);
      expect(typing.bottom).toBeGreaterThan(idle.bottom);
      expect(screenHeight - typing.bottom - typing.maxHeight).toBeGreaterThanOrEqual(typing.topBarBottom);
    }
    expect(FACE_CLEAR_RATIO).toBeGreaterThan(0);
  });
});
