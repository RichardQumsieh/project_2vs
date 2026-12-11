import { describe, expect, it } from "vitest";
import { HEADER, headerActions, menuItems, nameWidth } from "./chat-header-model";

describe("chat header layout", () => {
  it("keeps call buttons and the menu on a 360dp phone, with room for the name", () => {
    expect(headerActions(360)).toEqual(["audio", "video", "more"]);
    expect(nameWidth(360)).toBeGreaterThanOrEqual(HEADER.minName);
    expect(menuItems(360, false)).toEqual(["info", "media", "delete"]);
    expect(menuItems(360, true)).toEqual(["info", "media", "members", "delete"]);
  });
  it("moves video into the menu on very narrow phones and adds info inline on wide ones", () => {
    expect(headerActions(300)).toEqual(["audio", "more"]);
    expect(menuItems(300, false)[0]).toBe("video");
    expect(headerActions(430)).toEqual(["info", "audio", "video", "more"]);
    expect(headerActions(200)).toEqual(["more"]);
    for (const w of [280, 320, 360, 390, 430, 600]) expect(nameWidth(w)).toBeGreaterThanOrEqual(w < 300 ? 0 : HEADER.minName);
  });
  it("always ends the menu with delete", () => {
    for (const w of [300, 360, 430]) expect(menuItems(w, true).at(-1)).toBe("delete");
  });
});
