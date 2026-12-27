import { describe, expect, it } from "vitest";
import { chatsWithStars, groupBookmarks, mergeChatStars, parsePending, queuePending, sortStars } from "./saved-bookmarks-model";
import { isSubpage, subpageParent } from "./app-pages";
import { savedAr, savedEn } from "./i18n-saved";

describe("starred message bookmark sync", () => {
  it("keeps only the newest queued change per message", () => {
    const first = queuePending([], { conversationId: "c1", messageKey: "m1", starred: true });
    const next = queuePending(first, { conversationId: "c1", messageKey: "m1", starred: false });
    expect(next).toEqual([{ conversationId: "c1", messageKey: "m1", starred: false }]);
  });

  it("ignores corrupt pending data", () => {
    expect(parsePending("nope")).toEqual([]);
    expect(parsePending(JSON.stringify([{ conversationId: "c", messageKey: "m", starred: true }, { bad: 1 }]))).toHaveLength(1);
  });

  it("applies this phone's unconfirmed changes on top of the server list", () => {
    const server = groupBookmarks([
      { conversationId: "c1", messageKey: "a" },
      { conversationId: "c1", messageKey: "b" },
      { conversationId: "c2", messageKey: "z" },
    ]);
    const pending = [
      { conversationId: "c1", messageKey: "b", starred: false },
      { conversationId: "c1", messageKey: "c", starred: true },
    ];
    expect(mergeChatStars(server.get("c1") ?? [], pending, "c1").sort()).toEqual(["a", "c"]);
    expect(mergeChatStars(server.get("c2") ?? [], pending, "c2")).toEqual(["z"]);
  });

  it("lists every chat that has stars", () => {
    const server = groupBookmarks([{ conversationId: "c2", messageKey: "z" }]);
    expect(chatsWithStars(server, [{ conversationId: "c3", messageKey: "q", starred: true }], ["c1"]).sort()).toEqual(["c1", "c2", "c3"]);
  });

  it("sorts newest first", () => {
    const sorted = sortStars([
      { conversationId: "c", messageKey: "old", createdAt: "2026-01-01T00:00:00Z" },
      { conversationId: "c", messageKey: "new", createdAt: "2026-12-01T00:00:00Z" },
    ]);
    expect(sorted[0]!.messageKey).toBe("new");
  });
});

describe("Saved page", () => {
  it("is a sub-page that goes back to You", () => {
    expect(isSubpage("saved")).toBe(true);
    expect(subpageParent("saved")).toBe("you");
  });

  it("has matching English and Arabic copy", () => {
    expect(Object.keys(savedAr).sort()).toEqual(Object.keys(savedEn).sort());
    for (const value of Object.values(savedAr)) expect(value.length).toBeGreaterThan(0);
  });
});
