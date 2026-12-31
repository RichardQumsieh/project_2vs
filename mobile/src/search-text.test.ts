import { describe, expect, it } from "vitest";
import {
  buildSearchSnippet,
  findHighlightRanges,
  matchesSearchQuery,
  normalizeSearchText,
} from "./search-text";

describe("search-text (English, Latin diacritics, Arabic tashkeel & variants)", () => {
  it("normalizes case, Latin accents, Arabic diacritics, alef variants, teh marbuta and alef maksura", () => {
    expect(normalizeSearchText("Café Résumé")).toBe("cafe resume");
    expect(normalizeSearchText("أَهْلاً وَسَهْلاً")).toBe("اهلا وسهلا");
    expect(normalizeSearchText("إبراهيم و آمنة في المدرسة")).toBe("ابراهيم و امنه في المدرسه");
    expect(normalizeSearchText("مُوسَىٰ")).toBe("موسي");
    expect(normalizeSearchText("شـــكـــراً")).toBe("شكرا");
  });

  it("matches multi-word queries across Arabic variants and Latin accents", () => {
    expect(matchesSearchQuery("أهلاً يا أحمد، موعدنا في المقهى غداً", "اهلا احمد المقهي")).toBe(true);
    expect(matchesSearchQuery("Let's meet at the Café tomorrow", "cafe tomorrow")).toBe(true);
    expect(matchesSearchQuery("Hello world", "missing")).toBe(false);
  });

  it("maps highlight ranges back to exact original characters including diacritics", () => {
    const text = "مرحباً بِأَحْمَدَ في القَاهِرَةِ";
    const ranges = findHighlightRanges(text, "احمد");
    expect(ranges.length).toBe(1);
    const slice = text.slice(ranges[0]!.start, ranges[0]!.end);
    expect(normalizeSearchText(slice)).toBe("احمد");
  });

  it("builds a centered snippet around the match", () => {
    const long = "A".repeat(80) + " important meeting on Friday " + "B".repeat(80);
    const snippet = buildSearchSnippet(long, "meeting", 60);
    expect(snippet).toContain("meeting");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
  });
});
