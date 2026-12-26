import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  modules: {} as Record<string, unknown>,
  platform: { OS: "android" },
}));
const store = vi.hoisted(() => new Map<string, string>());
const fs = vi.hoisted(() => ({ files: new Set<string>(), downloads: [] as string[], failDownload: false }));

vi.mock("react-native", () => ({
  Platform: native.platform,
  NativeModules: native.modules,
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    store.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    store.delete(key);
  },
}));
vi.mock("expo-file-system", () => {
  class Directory {
    uri: string;
    constructor(_base: unknown, name: string) {
      this.uri = `file:///docs/${name}`;
    }
    get exists() {
      return [...fs.files].some((f) => f.startsWith(this.uri + "/"));
    }
    create() {}
    delete() {
      for (const f of [...fs.files]) if (f.startsWith(this.uri + "/")) fs.files.delete(f);
    }
    list() {
      return [...fs.files].filter((f) => f.startsWith(this.uri + "/")).map((f) => new File(f));
    }
  }
  class File {
    uri: string;
    constructor(a: unknown, b?: string) {
      this.uri = typeof a === "string" ? a : `${(a as Directory).uri}/${b}`;
    }
    get exists() {
      return fs.files.has(this.uri);
    }
    delete() {
      fs.files.delete(this.uri);
    }
    static async downloadFileAsync(url: string, target: File) {
      fs.downloads.push(url);
      if (fs.failDownload) throw new Error("offline");
      fs.files.add(target.uri);
      return target;
    }
  }
  return { Directory, File, Paths: { document: "file:///docs" } };
});

type Icons = typeof import("./app-icons");
async function fresh(): Promise<Icons> {
  vi.resetModules();
  return import("./app-icons");
}

const REMOTE = "https://b2.example.com/themes/u1/icon.png?sig=abc";

beforeEach(() => {
  store.clear();
  fs.files.clear();
  fs.downloads.length = 0;
  fs.failDownload = false;
  native.platform.OS = "android";
  for (const key of Object.keys(native.modules)) delete native.modules[key];
});

describe("AI icon storage", () => {
  it("applies the AI icon, keeps a local copy, and shows it inside Sophia by default", async () => {
    const icons = await fresh();
    const badge = await icons.applyCustomIconBadge({ uri: REMOTE, name: "Neon Sophia" });
    expect(badge.localUri).toMatch(/^file:\/\/\/docs\/sophia-ai-icon\/ai-icon-/);
    expect(badge.showInApp).toBe(true);
    expect(icons.customIconDisplayUri(badge)).toBe(badge.localUri);
    const loaded = await icons.loadCustomIconBadge();
    expect(loaded?.localUri).toBe(badge.localUri);
    expect(loaded?.showInApp).toBe(true);
  });

  it("falls back to the remote URL when the download fails", async () => {
    fs.failDownload = true;
    const icons = await fresh();
    const badge = await icons.applyCustomIconBadge({ uri: REMOTE, name: "Neon Sophia" });
    expect(badge.localUri).toBeUndefined();
    expect(icons.customIconDisplayUri(badge)).toBe(REMOTE);
  });

  it("remembers the Show inside Sophia toggle and clears everything on remove", async () => {
    const icons = await fresh();
    await icons.applyCustomIconBadge({ uri: REMOTE, name: "Neon Sophia" });
    await icons.setCustomIconShownInApp(false);
    expect((await icons.loadCustomIconBadge())?.showInApp).toBe(false);
    await icons.setCustomIconShownInApp(true);
    expect((await icons.loadCustomIconBadge())?.showInApp).toBe(true);
    await icons.clearCustomIconBadge();
    expect(await icons.loadCustomIconBadge()).toBeNull();
    expect(fs.files.size).toBe(0);
  });
});

describe("home-screen shortcut pinning", () => {
  it("reports unsupported when the native module or pin method is missing, or off Android", async () => {
    let icons = await fresh();
    expect(await icons.isPinShortcutSupported()).toBe(false);

    native.modules.SophiaAppIcon = { getCurrentIcon: async () => "default", setIcon: async () => "default" };
    icons = await fresh();
    expect(await icons.isPinShortcutSupported()).toBe(false);

    native.modules.SophiaAppIcon = {
      getCurrentIcon: async () => "default",
      setIcon: async () => "default",
      isPinShortcutSupported: async () => true,
    };
    icons = await fresh();
    expect(await icons.isPinShortcutSupported()).toBe(true);

    native.platform.OS = "ios";
    expect(await icons.isPinShortcutSupported()).toBe(false);
  });

  it("reports unsupported when the native check throws", async () => {
    native.modules.SophiaAppIcon = {
      setIcon: async () => "default",
      isPinShortcutSupported: async () => {
        throw new Error("boom");
      },
    };
    const icons = await fresh();
    expect(await icons.isPinShortcutSupported()).toBe(false);
  });

  it("pins the cached local file with the Sophia label", async () => {
    const pinShortcut = vi.fn(async (_uri: string, _label: string) => true);
    native.modules.SophiaAppIcon = { setIcon: async () => "default", pinShortcut };
    const icons = await fresh();
    const badge = await icons.applyCustomIconBadge({ uri: REMOTE, name: "Neon Sophia" });
    const result = await icons.pinAiIconShortcut(badge);
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/home screen/i);
    expect(pinShortcut).toHaveBeenCalledWith(badge.localUri, "Sophia");
    expect(fs.downloads).toEqual([REMOTE]);
  });

  it("downloads the image first when no local copy exists", async () => {
    const pinShortcut = vi.fn(async (_uri: string, _label: string) => true);
    native.modules.SophiaAppIcon = { setIcon: async () => "default", pinShortcut };
    const icons = await fresh();
    const result = await icons.pinAiIconShortcut({ uri: REMOTE, name: "Neon Sophia" });
    expect(result.ok).toBe(true);
    expect(fs.downloads).toEqual([REMOTE]);
    expect(pinShortcut.mock.calls[0][0]).toMatch(/^file:\/\/\/docs\/sophia-ai-icon\//);
  });

  it("explains when the image cannot be downloaded, without calling native code", async () => {
    const pinShortcut = vi.fn(async () => true);
    native.modules.SophiaAppIcon = { setIcon: async () => "default", pinShortcut };
    fs.failDownload = true;
    const icons = await fresh();
    const result = await icons.pinAiIconShortcut({ uri: REMOTE, name: "Neon Sophia" });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/download/i);
    expect(pinShortcut).not.toHaveBeenCalled();
  });

  it("returns the native error message when the launcher refuses, and a clear message without the native module", async () => {
    native.modules.SophiaAppIcon = {
      setIcon: async () => "default",
      pinShortcut: async () => {
        throw new Error("This home screen does not support adding shortcuts.");
      },
    };
    let icons = await fresh();
    const badge = await icons.applyCustomIconBadge({ uri: REMOTE, name: "Neon Sophia" });
    expect(await icons.pinAiIconShortcut(badge)).toEqual({ ok: false, message: "This home screen does not support adding shortcuts." });

    delete native.modules.SophiaAppIcon;
    icons = await fresh();
    const result = await icons.pinAiIconShortcut({ uri: REMOTE, name: "Neon Sophia", localUri: "file:///docs/sophia-ai-icon/x.img" });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/installed Android app/);
  });
});
