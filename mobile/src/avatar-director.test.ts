import { describe, expect, it } from "vitest";
import { avatarActionForPage, avatarClipForAction, avatarTextureFilename } from "./avatar-director";

describe("avatar action director", () => {
  it("maps app contexts to clips present in the supplied model", () => {
    expect(avatarActionForPage("chat")).toBe("listening");
    expect(avatarActionForPage("assistant")).toBe("talking");
    expect(avatarActionForPage("avatar")).toBe("wave");
    expect(avatarActionForPage("inbox")).toBe("idle");
    expect(avatarClipForAction("dance")).toBe("Shake_It_Off_Dance");
    expect(avatarClipForAction("hop")).toBe("happy_jump_m");
  });

  it("resolves native texture URLs from the bundled glTF paths", () => {
    expect(avatarTextureFilename("companion-albedo.jpg")).toBe("companion-albedo.jpg");
    expect(avatarTextureFilename("expo-three-path-companion-normal.png")).toBe("companion-normal.png");
    expect(avatarTextureFilename("missing-texture.png")).toBeUndefined();
  });
});
