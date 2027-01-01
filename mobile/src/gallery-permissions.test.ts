import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "android", Version: 33 as number }));
vi.mock("react-native", () => ({ Platform: platform }));

import { checkGallerySavePermission, checkLibraryPickPermission } from "./gallery-permissions";

const app = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8")).expo;
const removed = [
  "android.permission.READ_MEDIA_IMAGES",
  "android.permission.READ_MEDIA_VIDEO",
  "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

describe("gallery permissions", () => {
  beforeEach(() => { platform.OS = "android"; platform.Version = 33; });

  it("opens the Android system picker without asking for gallery access", async () => {
    const request = vi.fn(async () => ({ granted: false }));
    await expect(checkLibraryPickPermission(request)).resolves.toEqual({ granted: true });
    expect(request).not.toHaveBeenCalled();
  });

  it("saves to the Android gallery without asking for gallery access", async () => {
    const request = vi.fn(async () => ({ granted: false }));
    await expect(checkGallerySavePermission(request)).resolves.toEqual({ granted: true });
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the existing permission prompts on iOS", async () => {
    platform.OS = "ios";
    const denied = vi.fn(async () => ({ granted: false }));
    const granted = vi.fn(async () => ({ granted: true }));
    await expect(checkLibraryPickPermission(denied)).resolves.toEqual({ granted: false });
    await expect(checkGallerySavePermission(granted)).resolves.toEqual({ granted: true });
    expect(denied).toHaveBeenCalledTimes(1);
    expect(granted).toHaveBeenCalledTimes(1);
  });

  it("blocks broad photo and video access but keeps audio access for the music library", () => {
    expect(app.android.blockedPermissions).toEqual(expect.arrayContaining(removed));
    for (const permission of removed) expect(app.android.permissions).not.toContain(permission);
    expect(app.android.permissions).toContain("android.permission.READ_MEDIA_AUDIO");
    expect(app.android.blockedPermissions).not.toContain("android.permission.READ_MEDIA_AUDIO");
    // Android 10-12 list device music through READ_EXTERNAL_STORAGE; libraries declare it with maxSdkVersion 32.
    expect(app.android.blockedPermissions).not.toContain("android.permission.READ_EXTERNAL_STORAGE");
    const media = app.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === "expo-media-library");
    expect(media[1].granularPermissions).toEqual(["audio"]);
  });

  it("routes every gallery permission request through the Android-aware checks", () => {
    const files = [...sourceFiles(join(__dirname)), join(__dirname, "..", "App.tsx")];
    let pickers = 0;
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const name = file.slice(join(__dirname, "..").length + 1);
      const count = (pattern: RegExp) => (text.match(pattern) ?? []).length;
      const libraryRequests = count(/ImagePicker\.(request|get)MediaLibraryPermissionsAsync\(/g);
      const guarded = count(/checkLibraryPickPermission\(\(\) => (withExternalActivity\(\(\) => )?ImagePicker\.requestMediaLibraryPermissionsAsync\(\)/g);
      expect(guarded, name).toBe(libraryRequests);
      if (text.includes("ImagePicker.launchImageLibraryAsync(")) {
        pickers++;
        expect(text, name).not.toMatch(/legacy:\s*true/);
      }
      if (text.includes('from "expo-media-library"') && name !== "src/device-library.ts") {
        const saves = count(/requestPermissionsAsync\(true\)/g);
        const guardedSaves = count(/checkGallerySavePermission\(\(\) => withExternalActivity\(\(\) => requestPermissionsAsync\(true\)\)\)/g);
        expect(guardedSaves, name).toBe(saves);
        expect(text, name).not.toMatch(/new Query\(|getAssetsAsync\(|getAssets\(/);
      }
    }
    expect(pickers).toBeGreaterThanOrEqual(6);
    const audio = readFileSync(join(__dirname, "device-library.ts"), "utf8");
    expect(audio).toContain('requestPermissionsAsync(false, ["audio"])');
    expect(audio).toContain("MediaType.AUDIO");
  });
});
