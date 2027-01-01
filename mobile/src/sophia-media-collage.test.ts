import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ar } from "./i18n-ar";
import { en, type CopyKey } from "./i18n-en";
import { translate } from "./i18n-core";
import { collageRowsFor, filterPickerChats } from "./sophia-collage-model";

vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///tmp/cache/",
  downloadAsync: vi.fn(),
}));
vi.mock("expo-media-library", () => ({
  Asset: { create: vi.fn() },
  requestPermissionsAsync: vi.fn(),
}));
vi.mock("expo-sharing", () => ({
  isAvailableAsync: vi.fn(),
  shareAsync: vi.fn(),
}));
vi.mock("./app-lock", () => ({
  withExternalActivity: <T,>(fn: () => Promise<T>) => fn(),
}));
vi.mock("./gallery-permissions", () => ({
  checkGallerySavePermission: (fn: () => Promise<{ granted: boolean }>) => fn(),
}));
vi.mock("./api", () => ({
  API_URL: "https://api.sophia.test",
  authHeaders: (cookie: string) => ({ Authorization: `Bearer ${cookie}` }),
}));

import {
  extensionForMime,
  resolveMediaUrl,
  saveRemoteMediaToGallery,
  shareRemoteMedia,
} from "./sophia-media-actions";

describe("Issue 1: generated image actions & Send to a chat picker", () => {
  it("resolves extensions and media URLs cleanly", () => {
    expect(extensionForMime("image/png")).toBe("png");
    expect(extensionForMime("image/webp; charset=utf-8")).toBe("webp");
    expect(extensionForMime("video/mp4", "video")).toBe("mp4");
    expect(extensionForMime(undefined, "image")).toBe("jpg");
    expect(resolveMediaUrl("/sophia/media/abc/file")).toBe("https://api.sophia.test/sophia/media/abc/file");
    expect(resolveMediaUrl("https://cdn.example.org/a.jpg")).toBe("https://cdn.example.org/a.jpg");
  });

  it("saves remote media to the device gallery when permission is granted", async () => {
    const created: string[] = [];
    const res = await saveRemoteMediaToGallery(
      { urlOrPath: "/sophia/media/m1/file", cookie: "tok", id: "m1", mime: "image/png" },
      {
        cacheDir: "file:///cache/",
        requestGalleryPermission: async () => ({ granted: true }),
        downloadFile: async (_url, targetUri) => ({ uri: targetUri, status: 200, mime: "image/png" }),
        createAsset: async (uri) => { created.push(uri); },
      },
    );
    expect(res).toEqual({ ok: true });
    expect(created.length).toBe(1);
    expect(created[0]).toMatch(/\.png$/);
  });

  it("reports permission denied honestly without downloading", async () => {
    let downloaded = false;
    const res = await saveRemoteMediaToGallery(
      { urlOrPath: "/sophia/media/m1/file", cookie: "tok", id: "m1" },
      {
        requestGalleryPermission: async () => ({ granted: false }),
        downloadFile: async (_url, targetUri) => {
          downloaded = true;
          return { uri: targetUri, status: 200 };
        },
      },
    );
    expect(res).toEqual({ ok: false, reason: "permission" });
    expect(downloaded).toBe(false);
  });

  it("shares remote media through the system share sheet", async () => {
    const shared: { uri: string; mimeType: string; dialogTitle?: string }[] = [];
    const res = await shareRemoteMedia(
      { urlOrPath: "/sophia/media/m2/file", cookie: "tok", id: "m2", mime: "image/jpeg", dialogTitle: "Sunset" },
      {
        cacheDir: "file:///cache/",
        isSharingAvailable: async () => true,
        downloadFile: async (_url, targetUri) => ({ uri: targetUri, status: 200, mime: "image/jpeg" }),
        shareFile: async (uri, opts) => { shared.push({ uri, ...opts }); },
      },
    );
    expect(res).toEqual({ ok: true });
    expect(shared.length).toBe(1);
    expect(shared[0]?.mimeType).toBe("image/jpeg");
    expect(shared[0]?.dialogTitle).toBe("Sunset");
  });

  it("returns unavailable when sharing is not supported on the device", async () => {
    const res = await shareRemoteMedia(
      { urlOrPath: "/sophia/media/m2/file", cookie: "tok", id: "m2" },
      { isSharingAvailable: async () => false },
    );
    expect(res).toEqual({ ok: false, reason: "unavailable" });
  });

  it("filters and prioritizes chats in the Send to a chat picker", () => {
    const chats = [
      { id: "c1", name: "Family Group" },
      { id: "c2", name: "Ada Lovelace" },
      { id: "c3", name: "Physics Study" },
    ];
    expect(filterPickerChats(chats, "", (c) => c.name, "c3").map((c) => c.id)).toEqual(["c3", "c1", "c2"]);
    expect(filterPickerChats(chats, "ada", (c) => c.name).map((c) => c.id)).toEqual(["c2"]);
    expect(filterPickerChats(chats, "zzz", (c) => c.name)).toEqual([]);
  });

  it("replaces the ambiguous 'Send' button on MediaCard with clear Save to gallery / Share / Send to a chat actions", () => {
    const cardsSrc = readFileSync(join(__dirname, "sophia-cards.tsx"), "utf8");
    const mediaCardStart = cardsSrc.indexOf("export function MediaCard(");
    const mediaCardEnd = cardsSrc.indexOf("export function SearchResultCards(");
    const mediaCardBlock = cardsSrc.slice(mediaCardStart, mediaCardEnd > mediaCardStart ? mediaCardEnd : undefined);

    expect(mediaCardBlock).not.toContain('t("miniAppCard.send")');
    expect(mediaCardBlock).toContain('t("mediaCard.saveToGallery")');
    expect(mediaCardBlock).toContain('t("mediaCard.share")');
    expect(mediaCardBlock).toContain('t("mediaCard.sendToChat")');
  });
});

describe("Issue 2: photo & video collage card layout, viewers, and EN/AR copy", () => {
  it("plans balanced masonry / 3-up rows covering every image index 0..n-1 exactly once", () => {
    expect(collageRowsFor(0)).toEqual([]);
    for (let n = 1; n <= 9; n += 1) {
      const rows = collageRowsFor(n);
      const flat = rows.flatMap((r) => r.indices);
      expect(flat).toEqual(Array.from({ length: n }, (_, i) => i));
      for (const row of rows) {
        expect(row.weights.length).toBe(row.indices.length);
        expect(row.height).toBeGreaterThan(80);
        if (n >= 2) expect(row.indices.length).toBeGreaterThanOrEqual(2);
      }
    }
    expect(collageRowsFor(12).flatMap((r) => r.indices).length).toBe(9);
  });

  it("wires swipeable fullscreen lightbox, YouTube player, source attribution, and no spring animations", () => {
    const collageSrc = readFileSync(join(__dirname, "sophia-collage-card.tsx"), "utf8");
    expect(collageSrc).toContain("YoutubeEmbedPlayer");
    expect(collageSrc).toContain("pagingEnabled");
    expect(collageSrc).toContain('t("collage.openSource")');
    expect(collageSrc).toContain('t("mediaCard.saveToGallery")');
    expect(collageSrc).toContain('t("mediaCard.share")');
    expect(collageSrc).not.toContain("withSpring");
  });

  it("provides complete EN and AR translations for all mediaCard and collage keys", () => {
    const keys: CopyKey[] = [
      "mediaCard.saveToGallery",
      "mediaCard.savingToGallery",
      "mediaCard.savedToGallery",
      "mediaCard.galleryPermission",
      "mediaCard.saveFailed",
      "mediaCard.share",
      "mediaCard.shareFailed",
      "mediaCard.sendToChat",
      "mediaCard.sendToChatTitle",
      "mediaCard.sendToChatSubtitle",
      "mediaCard.searchChats",
      "mediaCard.noChatsYet",
      "mediaCard.noMatchingChats",
      "mediaCard.loadingChats",
      "mediaCard.loadChatsFailed",
      "mediaCard.saveToLibrary",
      "mediaCard.savedInLibrary",
      "mediaCard.currentChat",
      "mediaCard.kindImage",
      "mediaCard.kindVideo",
      "collage.photosCount",
      "collage.onePhoto",
      "collage.videosCount",
      "collage.oneVideo",
      "collage.videosHeading",
      "collage.openSource",
      "collage.sourceCredit",
      "collage.watchVideo",
      "collage.openOnWeb",
      "collage.photoOf",
      "collage.nothingFound",
      "collage.previousPhoto",
      "collage.nextPhoto",
      "collage.closeViewer",
    ];
    for (const key of keys) {
      expect(en[key]?.trim().length).toBeGreaterThan(0);
      expect(ar[key]?.trim().length).toBeGreaterThan(0);
    }
    expect(translate("en", "collage.photosCount", { count: 8 })).toBe("8 photos");
    expect(translate("ar", "collage.photosCount", { count: 8 })).toBe("8 صور");
    expect(translate("en", "collage.photoOf", { current: 2, total: 9 })).toBe("2 of 9");
    expect(translate("ar", "collage.photoOf", { current: 2, total: 9 })).toBe("2 من 9");
  });
});
