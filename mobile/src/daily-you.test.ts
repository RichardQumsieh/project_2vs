import { describe, expect, it } from "vitest";
import {
  formatDailyDayLabel,
  formatDailyShareText,
  mergeDailyHistory,
  resolveDailyImageUrl,
  type DailyLesson,
} from "./daily-you-model";
import { dailyYouAr, dailyYouEn } from "./i18n-daily-you";

const SAMPLE: DailyLesson = {
  id: "lesson-1",
  dayKey: "2026-12-31",
  language: "en",
  category: "faith",
  categoryLabel: "Christian Faith",
  categorySubtitle: "Walking with Christ, Scripture & grace",
  categoryIcon: "sparkles-outline",
  title: "Quiet Trust in an Anxious Age",
  hook: "Peace is not the absence of noise, but the presence of Christ in the middle of it.",
  paragraphs: ["First paragraph.", "Second paragraph."],
  actions: [
    "Begin the morning with five minutes in the Gospels.",
    "Pray for one person you are tempted to resent.",
  ],
  quote: { text: "Peace I leave with you; my peace I give you.", source: "John 14:27" },
  imageUrl: "/daily-you/lesson-1/image",
  imagePath: "/daily-you/lesson-1/image",
  bookmarked: false,
  artifactId: null,
  createdAt: "2026-12-31T08:00:00.000Z",
};

describe("Daily You mobile helpers", () => {
  it("keeps EN and AR i18n keys in exact 1:1 parity", () => {
    expect(Object.keys(dailyYouEn).sort()).toEqual(Object.keys(dailyYouAr).sort());
    for (const k of Object.keys(dailyYouEn) as (keyof typeof dailyYouEn)[]) {
      expect(dailyYouEn[k].trim().length).toBeGreaterThan(0);
      expect(dailyYouAr[k].trim().length).toBeGreaterThan(0);
    }
  });

  it("resolves signed S3 URLs without auth headers and relative paths with auth headers", () => {
    const signed = resolveDailyImageUrl(
      { imageUrl: "https://s3.example.com/a.png", imagePath: "/daily-you/1/image" },
      "https://api.example.com",
      { Cookie: "sid=abc" },
    );
    expect(signed).toEqual({ uri: "https://s3.example.com/a.png" });

    const rel = resolveDailyImageUrl(
      { imageUrl: "/daily-you/1/image", imagePath: "/daily-you/1/image" },
      "https://api.example.com",
      { Cookie: "sid=abc" },
    );
    expect(rel).toEqual({ uri: "https://api.example.com/daily-you/1/image", headers: { Cookie: "sid=abc" } });
  });

  it("merges paginated history without duplicates", () => {
    const b = { ...SAMPLE, id: "lesson-2", dayKey: "2026-12-30" };
    const merged = mergeDailyHistory([SAMPLE], [SAMPLE, b]);
    expect(merged.map((i) => i.id)).toEqual(["lesson-1", "lesson-2"]);
  });

  it("formats share text and date label cleanly", () => {
    const text = formatDailyShareText(SAMPLE);
    expect(text).toContain("Christian Faith · 2026-12-31");
    expect(text).toContain("Quiet Trust in an Anxious Age");
    expect(text).toContain("1. Begin the morning");
    expect(text).toContain("John 14:27");

    const label = formatDailyDayLabel("2026-12-31", "en");
    expect(label).toContain("31");
  });
});
