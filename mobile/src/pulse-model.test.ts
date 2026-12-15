import { describe, expect, it } from "vitest";
import { ar } from "./i18n-ar";
import { en } from "./i18n-en";
import {
  SECTION_ORDER,
  editionDateLabel,
  faviconUrl,
  filterChips,
  goalProgress,
  leadStory,
  localDay,
  monogram,
  nextTurns,
  readingMinutes,
  shareMessage,
  storiesFor,
  timeAgo,
  toggleSaved,
  type PulseEdition,
  type PulseStory,
} from "./pulse-model";

function story(id: string, section: PulseStory["section"], extra: Partial<PulseStory> = {}): PulseStory {
  return {
    id, section, title: "Title " + id, headline: "Headline " + id, link: "https://example.org/" + id, sourceName: "Nature", domain: "nature.com",
    publishedAt: "2026-12-15T05:00:00Z", excerpt: "Excerpt", summary: "Summary", why: "Why", think: "Think?", copyLanguage: "en", ...extra,
  };
}

const edition: PulseEdition = {
  date: "2026-12-15", generatedAt: "2026-12-15T00:05:00Z", mode: "ai", leadId: "b", editorNote: "Note",
  sections: ["ai", "space"], stories: [story("a", "ai"), story("b", "space"), story("c", "ai")],
};

describe("pulse model", () => {
  it("puts the lead on the cover and the rest in the feed", () => {
    expect(leadStory(edition)?.id).toBe("b");
    expect(storiesFor(edition, "all").map((s) => s.id)).toEqual(["a", "c"]);
    expect(storiesFor(edition, "space").map((s) => s.id)).toEqual(["b"]);
    expect(storiesFor(edition, "saved")).toEqual([]);
    expect(filterChips(edition)).toEqual(["all", "ai", "space", "saved"]);
    expect(filterChips(null)).toEqual(["all", "saved"]);
  });

  it("formats relative times and local days", () => {
    const now = new Date("2026-12-15T08:00:00Z");
    expect(timeAgo("2026-12-15T07:59:30Z", now)).toEqual({ unit: "now", count: 0 });
    expect(timeAgo("2026-12-15T07:30:00Z", now)).toEqual({ unit: "minutes", count: 30 });
    expect(timeAgo("2026-12-15T05:00:00Z", now)).toEqual({ unit: "hours", count: 3 });
    expect(timeAgo("2026-12-13T08:00:00Z", now)).toEqual({ unit: "days", count: 2 });
    expect(timeAgo(null, now)).toBeNull();
    expect(localDay(new Date(2026, 0, 5, 23, 0))).toBe("2026-01-05");
  });

  it("always shares the source link and keeps conversations short", () => {
    const text = shareMessage(story("a", "ai"), "via Sophia Pulse");
    expect(text).toContain("https://example.org/a");
    expect(text).toContain("Nature");
    expect(shareMessage(story("x", "ai", { summary: null }), "x")).toContain("Excerpt");
    let turns = nextTurns([], "  hi  ");
    expect(turns).toEqual([{ role: "user", content: "hi" }]);
    expect(nextTurns(turns, "   ")).toHaveLength(1);
    for (let i = 0; i < 20; i += 1) turns = nextTurns(turns, "q" + i);
    expect(turns.length).toBeLessThanOrEqual(12);
  });

  it("tracks saves, goals and reading time", () => {
    expect(toggleSaved(["a"], "b")).toEqual(["b", "a"]);
    expect(toggleSaved(["a", "b"], "a")).toEqual(["b"]);
    expect(goalProgress({ readToday: 1, goal: 3 })).toBeCloseTo(1 / 3);
    expect(goalProgress({ readToday: 5, goal: 3 })).toBe(1);
    expect(readingMinutes(story("a", "ai"))).toBe(1);
  });

  it("builds safe favicon URLs and monograms", () => {
    expect(faviconUrl("nature.com")).toBe("https://www.google.com/s2/favicons?sz=64&domain=nature.com");
    expect(faviconUrl("evil.com&x=<script>")).not.toContain("<");
    expect(monogram("The Conversation")).toBe("C");
    expect(monogram("Hacker News · github.com")).toBe("G");
    expect(editionDateLabel("2026-12-15", "en")).toMatch(/15/);
  });

  it("has English and Arabic copy for every section", () => {
    for (const id of SECTION_ORDER) {
      const key = ("pulse.section." + id) as keyof typeof en;
      expect(en[key]).toBeTruthy();
      expect(ar[key]).toMatch(/\p{Script=Arabic}/u);
    }
  });
});

import { cardLayout, photoIndexes, storyImageUrl } from "./pulse-model";

describe("pulse photos", () => {
  it("resolves proxy paths against the API and rejects unsafe URLs", () => {
    expect(storyImageUrl("/pulse/image?u=abc&s=def", "https://api.sophia-build.com/")).toBe("https://api.sophia-build.com/pulse/image?u=abc&s=def");
    expect(storyImageUrl("https://cdn.example.org/a.jpg", "https://api.sophia-build.com")).toBe("https://cdn.example.org/a.jpg");
    expect(storyImageUrl("http://cdn.example.org/a.jpg", "https://api.sophia-build.com")).toBeNull();
    expect(storyImageUrl("javascript:alert(1)", "https://api.sophia-build.com")).toBeNull();
    expect(storyImageUrl(null, "https://api.sophia-build.com")).toBeNull();
    expect(storyImageUrl(undefined, "https://api.sophia-build.com")).toBeNull();
  });

  it("alternates large and small cards among photo stories only", () => {
    const stories = [
      { id: "a", imageUrl: "/pulse/image?u=1" },
      { id: "b", imageUrl: null },
      { id: "c", imageUrl: "/pulse/image?u=2" },
      { id: "d", imageUrl: "/pulse/image?u=3" },
    ];
    const idx = photoIndexes(stories);
    expect(stories.map((s) => cardLayout(s, idx.get(s.id) ?? 0))).toEqual(["feature", "row", "row", "feature"]);
  });
});
