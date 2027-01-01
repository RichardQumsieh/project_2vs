import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_MINI_APPS } from "../../frontend/lib/living/builtins";
import { TABS, isSubpage, isTab, pageForNavTarget, tabIndex } from "./app-pages";
import { backFrom, recordOpen } from "./nav-history";
import { isLegacyLivingTarget, opensLegacyLibrary, parseLayoutLink, requestSettings, subscribeSettingsRequest, takeSettingsRequest } from "./living-merge";
import { LIBRARY_KEY, loadLibrary, loadMiniStore, memoryKv, saveLibraryItem } from "./living-store";
import { indicatorOffset, tabEnterSign, tabIndicatorWidth } from "./tab-bar-model";
import { en } from "./i18n-en";
import { ar } from "./i18n-ar";

const src = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("Living canvas merged into Living Studio", () => {
  it("redirects old navigation targets to Living Studio and its saved library", () => {
    for (const target of ["living", "living-canvas", "library"]) {
      expect(pageForNavTarget(target)).toBe("studio");
      expect(isLegacyLivingTarget(target)).toBe(true);
      expect(opensLegacyLibrary(target)).toBe(true);
    }
    expect(pageForNavTarget("unknown-old-page")).toBe("studio");
    expect(opensLegacyLibrary("unknown-old-page")).toBe(true);
    expect(opensLegacyLibrary("studio")).toBe(false);
    expect(opensLegacyLibrary("living-studio")).toBe(false);
    expect(opensLegacyLibrary("inbox")).toBe(false);
    expect(isSubpage("living")).toBe(false);
  });

  it("redirects external links and ignores unrelated ones", () => {
    for (const scheme of ["sophia", "com.sophia.messenger"]) {
      expect(parseLayoutLink(scheme + "://living")).toBe("library");
      expect(parseLayoutLink(scheme + "://living-canvas/")).toBe("library");
      expect(parseLayoutLink(scheme + "://library?from=old")).toBe("library");
      expect(parseLayoutLink(scheme + "://living-studio")).toBe("studio");
      expect(parseLayoutLink(scheme + "://you")).toBe("you");
      expect(parseLayoutLink(scheme + "://settings")).toBe("settings");
    }
    expect(parseLayoutLink("sophia://add/ABCDEFGHJKMN")).toBeNull();
    expect(parseLayoutLink("https://example.com/living")).toBeNull();
    expect(parseLayoutLink("sophia://unknown")).toBeNull();
    expect(parseLayoutLink(null)).toBeNull();
  });

  it("reads everything saved by the old canvas without rewriting or deleting it", async () => {
    const kv = memoryKv();
    const app = BUILTIN_MINI_APPS[0]!;
    const library = JSON.stringify([
      { kind: "miniapp", app, savedAt: "2026-01-01T00:00:00.000Z" },
      { kind: "screen", id: "screen-old", prompt: "My week", screen: { v: 1, title: "My week", root: { type: "text", value: "Hello" } }, savedAt: "2026-01-02T00:00:00.000Z" },
    ]);
    kv.data.set(LIBRARY_KEY, library);
    kv.data.set("living:store:" + app.id, JSON.stringify({ score: 7 }));
    const items = await loadLibrary(kv);
    expect(items.map((item) => item.kind)).toEqual(["miniapp", "screen"]);
    expect(await loadMiniStore(kv, app.id)).toEqual({ score: 7 });
    expect(kv.data.get(LIBRARY_KEY)).toBe(library);

    await saveLibraryItem(kv, { kind: "screen", id: "screen-new", prompt: "New", screen: items[1]!.kind === "screen" ? items[1]!.screen : { v: 1, root: { type: "text", value: "New" } }, savedAt: "2026-01-03T00:00:00.000Z" });
    expect(await loadLibrary(kv)).toHaveLength(3);
    expect(await loadMiniStore(kv, app.id)).toEqual({ score: 7 });
  });

  it("shows the old canvas inside Living Studio and removes its separate entry point", () => {
    const app = src("../App.tsx");
    expect(app).toContain("<LivingStudio embedded cookie={cookie}");
    expect(app).not.toContain('page === "living"');
    expect(app).not.toContain("onLiving");
    expect(src("studio-screen.tsx")).toContain("<StudioLibrarySection");
    expect(src("living-studio.tsx")).toContain("if (embedded) return");
  });
});

describe("fixed You tab", () => {
  it("is the last main tab, keeps the header shortcut and shows the avatar", () => {
    expect(TABS[TABS.length - 1]).toBe("you");
    expect(isTab("you")).toBe(true);
    expect(isSubpage("you")).toBe(false);
    expect(pageForNavTarget("you")).toBe("you");
    expect(pageForNavTarget("settings")).toBe("you");
    const app = src("../App.tsx");
    expect(app.match(/<You profile=/g)).toHaveLength(1);
    expect(app).toContain("youAvatar={(selected, accent)");
    expect(app).toContain('accessibilityLabel={t("you.openProfile")}');
    expect(app).toContain('return <ScrollPage tab="you"');
  });

  it("returns from settings to the place they were opened from", () => {
    const fromYou = recordOpen([], { deck: "app", page: "you", tab: "you" }, "themes");
    expect(backFrom(fromYou, "themes", "you").place).toEqual({ deck: "app", page: "you", tab: "you" });
    const fromSophia = recordOpen([], { deck: "home" }, "saved");
    expect(backFrom(fromSophia, "saved", "you").place).toEqual({ deck: "home" });
    expect(backFrom([], "notifications", "inbox").place).toEqual({ deck: "app", page: "you", tab: "you" });
  });

  it("fits six tabs on narrow phones and mirrors in Arabic", () => {
    const you = tabIndex("you");
    for (const width of [320, 360, 412]) {
      const tabWidth = (width - 12) / TABS.length;
      expect(tabWidth).toBeGreaterThanOrEqual(48);
      const pill = tabIndicatorWidth(tabWidth, TABS.length);
      expect(pill).toBeLessThan(tabWidth);
      const start = (tabWidth - pill) / 2;
      expect(start + you * tabWidth + pill).toBeLessThanOrEqual(width - 12);
      expect(indicatorOffset(you, tabWidth, false)).toBe(you * tabWidth);
      expect(indicatorOffset(you, tabWidth, true)).toBe(-you * tabWidth);
    }
    expect(tabEnterSign(tabIndex("pulse"), you, false)).toBe(1);
    expect(tabEnterSign(tabIndex("pulse"), you, true)).toBe(-1);
    const bar = src("tab-bar.tsx");
    expect(bar).toContain("adjustsFontSizeToFit");
    expect(bar).not.toContain("withSpring");
  });

  it("delivers a settings link before or after the You tab mounts", () => {
    requestSettings();
    expect(takeSettingsRequest()).toBe(true);
    expect(takeSettingsRequest()).toBe(false);
    let calls = 0;
    const stop = subscribeSettingsRequest(() => { calls++; });
    requestSettings();
    stop();
    requestSettings();
    expect(calls).toBe(1);
    expect(takeSettingsRequest()).toBe(true);
  });

  it("has English and Arabic text", () => {
    for (const key of ["you.settings", "you.settingsHint", "you.openProfile", "app.you", "livingStudio.screensMiniAppsThemes", "livingStudio.screensMiniAppsThemesHint"] as const) {
      expect(en[key].length).toBeGreaterThan(0);
      expect(ar[key]).toMatch(/\p{Script=Arabic}/u);
    }
  });
});
