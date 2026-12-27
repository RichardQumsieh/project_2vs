import { describe, expect, it, vi } from "vitest";
import type { LibraryItem } from "./sophia-library-api";
import {
  LIBRARY_PAGE_SIZE,
  applyBookmark,
  audioMimeForUri,
  isFiltered,
  libraryListInput,
  musicImportFlagKey,
  openTargetFor,
  revertBookmark,
  runLocalMusicImport,
  songsNeedingImport,
  typeBadge,
  type ImportDeps,
  type LocalSongLike,
} from "./sophia-library-model";

function item(id: string, extra: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id,
    type: "images",
    kind: "image",
    title: "Item " + id,
    bookmarked: false,
    createdAt: "2026-12-20T10:00:00.000Z",
    bytes: 1000,
    mimeType: "image/jpeg",
    filename: id + ".jpg",
    formats: ["jpg"],
    hasPdf: false,
    thumbnailUrl: null,
    fileUrl: "/sophia/library/" + id + "/file",
    sourceId: id,
    docId: null,
    language: null,
    ...extra,
  };
}

describe("My files query building", () => {
  it("asks for the first page of everything by default", () => {
    expect(libraryListInput({ type: "all", bookmarked: false, q: "" })).toEqual({
      type: "all", bookmarked: false, q: "", cursor: null, limit: LIBRARY_PAGE_SIZE,
    });
  });

  it("trims the search, keeps the type chip, bookmark toggle and cursor", () => {
    expect(libraryListInput({ type: "pdfs", bookmarked: true, q: "  petra  " }, "abc")).toEqual({
      type: "pdfs", bookmarked: true, q: "petra", cursor: "abc", limit: LIBRARY_PAGE_SIZE,
    });
  });

  it("knows when the list is narrowed", () => {
    expect(isFiltered({ type: "all", bookmarked: false, q: "   " })).toBe(false);
    expect(isFiltered({ type: "music", bookmarked: false, q: "" })).toBe(true);
    expect(isFiltered({ type: "all", bookmarked: true, q: "" })).toBe(true);
    expect(isFiltered({ type: "all", bookmarked: false, q: "song" })).toBe(true);
  });
});

describe("My files bookmark undo", () => {
  it("flips the star optimistically", () => {
    const items = [item("a"), item("b")];
    const next = applyBookmark(items, "a", true, false);
    expect(next.map((row) => row.bookmarked)).toEqual([true, false]);
    expect(items[0]!.bookmarked).toBe(false);
  });

  it("drops an unstarred item while the Bookmarked filter is on", () => {
    const items = [item("a", { bookmarked: true }), item("b", { bookmarked: true })];
    expect(applyBookmark(items, "a", false, true).map((row) => row.id)).toEqual(["b"]);
  });

  it("restores the previous star when the server refuses", () => {
    const before = [item("a"), item("b")];
    const optimistic = applyBookmark(before, "a", true, false);
    expect(revertBookmark(optimistic, before[0], 0)).toEqual(before);
  });

  it("puts a dropped item back at its old place", () => {
    const before = [item("a", { bookmarked: true }), item("b", { bookmarked: true }), item("c", { bookmarked: true })];
    const optimistic = applyBookmark(before, "b", false, true);
    expect(optimistic.map((row) => row.id)).toEqual(["a", "c"]);
    expect(revertBookmark(optimistic, before[1], 1).map((row) => row.id)).toEqual(["a", "b", "c"]);
  });

  it("clamps the restore index and ignores a missing previous item", () => {
    const items = [item("a")];
    const gone = item("z", { bookmarked: true });
    expect(revertBookmark(items, gone, 9).map((row) => row.id)).toEqual(["a", "z"]);
    expect(revertBookmark(items, undefined, 0)).toBe(items);
  });
});

describe("My files viewer choice", () => {
  it("opens presentations and documents in the doc viewer", () => {
    expect(openTargetFor(item("d", { type: "decks", docId: "doc1" }))).toBe("doc");
    expect(openTargetFor(item("d", { type: "docs", docId: "doc2" }))).toBe("doc");
    expect(openTargetFor(item("d", { type: "images", docId: "doc3" }))).toBe("doc");
  });

  it("opens videos, songs and images in their own viewers", () => {
    expect(openTargetFor(item("v", { type: "videos" }))).toBe("video");
    expect(openTargetFor(item("m", { type: "music" }))).toBe("music");
    expect(openTargetFor(item("i", { type: "images" }))).toBe("image");
  });

  it("labels badges by format", () => {
    expect(typeBadge(item("d", { type: "decks", docId: "doc1", formats: ["pptx", "pdf"], hasPdf: true }), false)).toBe("PPTX · PDF");
    expect(typeBadge(item("d", { type: "decks", docId: "doc1", formats: ["pptx", "pdf"], hasPdf: true }), true)).toBe("PDF");
    expect(typeBadge(item("m", { type: "music", formats: ["mp3"] }), false)).toBe("MP3");
    expect(typeBadge(item("m", { type: "music", formats: [] }), false)).toBe("MUSIC");
  });
});

function song(id: string, extra: Partial<LocalSongLike> = {}): LocalSongLike {
  return { id, title: "Song " + id, updatedAt: "2026-12-01T00:00:00.000Z", neuralUri: "file:///songs/" + id + ".mp3", ...extra };
}

function deps(overrides: Partial<ImportDeps<LocalSongLike>> = {}) {
  const store = { flag: false, done: [] as string[] };
  const base: ImportDeps<LocalSongLike> = {
    flagDone: async () => store.flag,
    setFlagDone: async () => { store.flag = true; },
    readDoneIds: async () => store.done,
    writeDoneIds: async (ids) => { store.done = ids; },
    listSongs: async () => [],
    fileSize: async () => 1024,
    readBase64: async () => "AAAA",
    upload: vi.fn(async (body: { localId: string }) => ({ id: "art-" + body.localId })),
    rememberArtifact: vi.fn(async () => undefined),
  };
  return { deps: { ...base, ...overrides }, store };
}

describe("My files local song import guard", () => {
  it("only picks rendered songs the cloud doesn't have yet", () => {
    const songs = [
      song("a"),
      song("b", { neuralUri: null }),
      song("c", { audioArtifactId: "art-c" }),
      song("bad id!"),
      song("e"),
    ];
    expect(songsNeedingImport(songs, ["e"]).map((row) => row.id)).toEqual(["a"]);
  });

  it("keys the one-time flag per user", () => {
    expect(musicImportFlagKey("user/1")).toBe("sophia_my_files_music_import_v1_user1");
    expect(musicImportFlagKey("u2")).not.toBe(musicImportFlagKey("u3"));
  });

  it("does nothing once the flag is set", async () => {
    const upload = vi.fn(async () => ({ id: "x" }));
    const { deps: d } = deps({ flagDone: async () => true, listSongs: async () => [song("a")], upload });
    expect(await runLocalMusicImport(d)).toEqual({ ran: false, uploaded: 0, skipped: 0, failed: 0 });
    expect(upload).not.toHaveBeenCalled();
  });

  it("uploads pending songs, remembers their artifacts and sets the flag", async () => {
    const upload = vi.fn(async (body: { localId: string }) => ({ id: "art-" + body.localId }));
    const rememberArtifact = vi.fn(async () => undefined);
    const { deps: d, store } = deps({ listSongs: async () => [song("a", { favorite: true }), song("w", { neuralUri: "file:///songs/w.wav" })], upload, rememberArtifact });
    expect(await runLocalMusicImport(d)).toEqual({ ran: true, uploaded: 2, skipped: 0, failed: 0 });
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ localId: "a", mimeType: "audio/mpeg", favorite: true, audioBase64: "AAAA" }));
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ localId: "w", mimeType: "audio/wav" }));
    expect(rememberArtifact).toHaveBeenCalledWith("a", "art-a");
    expect(store.flag).toBe(true);
    expect(store.done.sort()).toEqual(["a", "w"]);
  });

  it("skips missing or oversized files without retrying them", async () => {
    const upload = vi.fn(async () => ({ id: "x" }));
    const { deps: d, store } = deps({
      listSongs: async () => [song("missing"), song("huge")],
      fileSize: async (uri) => (uri.includes("missing") ? null : 31 * 1024 * 1024),
      upload,
    });
    expect(await runLocalMusicImport(d)).toEqual({ ran: true, uploaded: 0, skipped: 2, failed: 0 });
    expect(upload).not.toHaveBeenCalled();
    expect(store.flag).toBe(true);
  });

  it("leaves the flag unset after a failure and retries only the failed song", async () => {
    let fail = true;
    const upload = vi.fn(async (body: { localId: string }) => {
      if (body.localId === "b" && fail) throw new Error("offline");
      return { id: "art-" + body.localId };
    });
    const { deps: d, store } = deps({ listSongs: async () => [song("a"), song("b")], upload });
    expect(await runLocalMusicImport(d)).toEqual({ ran: true, uploaded: 1, skipped: 0, failed: 1 });
    expect(store.flag).toBe(false);
    expect(store.done).toEqual(["a"]);
    fail = false;
    upload.mockClear();
    expect(await runLocalMusicImport(d)).toEqual({ ran: true, uploaded: 1, skipped: 0, failed: 0 });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ localId: "b" }));
    expect(store.flag).toBe(true);
  });

  it("maps audio extensions to mime types", () => {
    expect(audioMimeForUri("file:///a.wav")).toBe("audio/wav");
    expect(audioMimeForUri("file:///a.m4a")).toBe("audio/mp4");
    expect(audioMimeForUri("file:///a.mp3?x=1")).toBe("audio/mpeg");
  });
});
