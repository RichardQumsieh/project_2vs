import { describe, expect, it } from "vitest";
import { HEADER, headerActions, menuItems, nameWidth } from "./chat-header-model";

describe("chat header layout", () => {
  it("always keeps at least the minimum name width across phone sizes", () => {
    for (const width of [320, 360, 390, 412, 430, 768]) {
      const actions = headerActions(width);
      expect(actions[actions.length - 1]).toBe("more");
      expect(nameWidth(width)).toBeGreaterThanOrEqual(HEADER.minName);
    }
  });

  it("puts search and call actions inline on standard phones, and moves video to the menu on narrow phones", () => {
    expect(headerActions(360)).toEqual(["search", "audio", "more"]);
    expect(menuItems(360, false)).toContain("video");
    expect(menuItems(360, false)).toContain("brief");
    expect(headerActions(390)).toEqual(["search", "audio", "video", "more"]);
    expect(menuItems(390, false)).not.toContain("video");
    expect(menuItems(390, false)).toContain("brief");
    expect(headerActions(430)).toEqual(["search", "info", "audio", "video", "more"]);
  });

  it("includes Members only for groups and always puts Delete last", () => {
    const direct = menuItems(390, false);
    const group = menuItems(390, true);
    expect(direct).not.toContain("members");
    expect(group).toContain("members");
    expect(direct[direct.length - 1]).toBe("delete");
    expect(group[group.length - 1]).toBe("delete");
  });
});
