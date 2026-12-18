import { describe, expect, it } from "vitest";
import {
  CHAT_LIVE_BG_TEMPLATES,
  STATIC_WALLPAPER_PRESETS,
  findChatLiveBg,
  findStaticWallpaper,
  liveBgStorageKey,
  parseCustomLiveBgSpec,
  parseLiveBgId,
  parseWallpaperChoice,
  serializeWallpaperChoice,
  wallpaperChoiceLabel,
} from "./chat-live-bg-model";

describe("chat-live-bg-model", () => {
  it("provides 10 animated templates with smooth visible cycles", () => {
    expect(CHAT_LIVE_BG_TEMPLATES).toHaveLength(10);
    for (const tpl of CHAT_LIVE_BG_TEMPLATES) {
      expect(findChatLiveBg(tpl.id)?.name).toBe(tpl.name);
      expect(tpl.periodMs).toBeGreaterThanOrEqual(4000);
      expect(tpl.periodMs).toBeLessThanOrEqual(7000);
    }
    expect(parseLiveBgId("aurora")).toBe("aurora");
    expect(parseLiveBgId("nonexistent")).toBeNull();
  });

  it("provides 6 curated static wallpaper presets", () => {
    expect(STATIC_WALLPAPER_PRESETS).toHaveLength(6);
    for (const preset of STATIC_WALLPAPER_PRESETS) {
      expect(findStaticWallpaper(preset.id)?.name).toBe(preset.name);
    }
  });

  it("round-trips live, custom-live, static-preset, static-image, and legacy plain IDs", () => {
    expect(parseWallpaperChoice("aurora")).toEqual({ kind: "live", templateId: "aurora" });

    const custom = parseCustomLiveBgSpec({
      id: "ai-1",
      name: "Amman Sunset",
      style: "aurora",
      dark: ["#120912", "#F97316", "#EC4899", "#8B5CF6"],
      light: ["#FFF5EE", "#FB923C", "#F472B6", "#C084FC"],
      periodMs: 5200,
      intensity: 1.1,
    });
    expect(custom).not.toBeNull();
    const serialized = serializeWallpaperChoice({ kind: "custom-live", spec: custom! });
    expect(parseWallpaperChoice(serialized)).toEqual({ kind: "custom-live", spec: custom });
    expect(wallpaperChoiceLabel({ kind: "custom-live", spec: custom! })).toBe("Amman Sunset");

    const st = serializeWallpaperChoice({ kind: "static-preset", presetId: "botanical-dusk" });
    expect(parseWallpaperChoice(st)).toEqual({ kind: "static-preset", presetId: "botanical-dusk" });

    const img = serializeWallpaperChoice({ kind: "static-image", uri: "https://api.sophia-build.com/themes/assets?token=abc", name: "AI Art" });
    expect(parseWallpaperChoice(img)).toEqual({
      kind: "static-image",
      uri: "https://api.sophia-build.com/themes/assets?token=abc",
      name: "AI Art",
      accent: undefined,
    });

    expect(parseWallpaperChoice(JSON.stringify({ kind: "static-image", uri: "javascript:alert(1)" }))).toBeNull();
  });

  it("sanitizes storage keys for SecureStore", () => {
    expect(liveBgStorageKey("conv/123:abc")).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});
