import { describe, expect, it } from "vitest";
import { ar } from "./i18n-ar";
import { en } from "./i18n-en";
import {
  COVER_IDS, aiErrorKind, coverGradient, coverPhotoId, distanceMeters, groupByDay, journeyDates, minutesLeft, moodEmoji, planFromItinerary,
  projectPoints, shouldSendPosition, smoothPath,
} from "./journey-model";

describe("journeys model", () => {
  it("resolves covers, with the neon (Vice City) gradient and photo covers", () => {
    expect(COVER_IDS).toContain("neon");
    expect(coverGradient("gradient:neon")[0]).toBe("#FF2D95");
    expect(coverGradient("photo:abc")).toEqual(coverGradient("gradient:dusk"));
    expect(coverGradient("gradient:unknown")).toEqual(coverGradient(null));
    expect(coverPhotoId("photo:123")).toBe("123");
    expect(coverPhotoId("gradient:dusk")).toBeNull();
    expect(moodEmoji("awe")).toBe("🤩");
    expect(moodEmoji(null)).toBeNull();
  });

  it("groups stops by local calendar day and keeps their global index", () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const sections = groupByDay([{ at: at(20, 8) }, { at: at(20, 18) }, { at: at(21, 9) }]);
    expect(sections.map((s) => s.items.map((i) => i.index))).toEqual([[0, 1], [2]]);
  });

  it("turns composer choices into dates", () => {
    const now = new Date(2026, 11, 15, 14, 30);
    expect(journeyDates("now", "open", now)).toEqual({ startsAt: now, endsAt: null });
    const tomorrow = journeyDates("tomorrow", "weekend", now);
    expect(tomorrow.startsAt.getDate()).toBe(16);
    expect(tomorrow.startsAt.getHours()).toBe(9);
    expect(tomorrow.endsAt!.getTime() - tomorrow.startsAt.getTime()).toBe(3 * 86_400_000);
  });

  it("places an itinerary on the chosen start day in local time", () => {
    const start = new Date(2026, 11, 20, 9);
    const plan = planFromItinerary({ title: "Petra", summary: null, stops: [
      { day: 1, time: "08:00", place: "Siq", note: "Walk early", mood: "awe", at: null },
      { day: 2, time: null, place: "Wadi Rum", note: null, mood: null, at: null },
    ] }, start);
    expect(new Date(plan[0]!.at).getHours()).toBe(8);
    expect(new Date(plan[1]!.at).getDate()).toBe(21);
    expect(plan[1]).not.toHaveProperty("note");
  });

  it("throttles live updates by movement and time", () => {
    const amman = { lat: 31.9539, lng: 35.9106 };
    expect(Math.round(distanceMeters(amman, { lat: 31.9629, lng: 35.9106 }))).toBeGreaterThan(990);
    expect(shouldSendPosition(null, amman, 0, "coarse")).toBe(true);
    const last = { ...amman, at: 0 };
    expect(shouldSendPosition(last, { lat: 31.96, lng: 35.92 }, 10_000, "precise")).toBe(false);
    expect(shouldSendPosition(last, { lat: 31.9541, lng: 35.9106 }, 30_000, "precise")).toBe(false);
    expect(shouldSendPosition(last, { lat: 31.9545, lng: 35.9106 }, 30_000, "precise")).toBe(true);
    expect(shouldSendPosition(last, { lat: 31.9545, lng: 35.9106 }, 30_000, "coarse")).toBe(false);
    expect(shouldSendPosition(last, amman, 121_000, "coarse")).toBe(true);
    expect(minutesLeft(new Date(90_000).toISOString(), new Date(0))).toBe(2);
    expect(minutesLeft(new Date(0).toISOString(), new Date(5_000))).toBe(0);
  });

  it("projects the route sketch inside its box", () => {
    const points = projectPoints([{ lat: 30.32, lng: 35.44 }, { lat: 29.57, lng: 35.42 }, { lat: 31.95, lng: 35.91 }], 300, 150);
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(17.9);
      expect(p.x).toBeLessThanOrEqual(282.1);
      expect(p.y).toBeGreaterThanOrEqual(17.9);
      expect(p.y).toBeLessThanOrEqual(132.1);
    }
    expect(points[2]!.y).toBeLessThan(points[1]!.y);
    expect(projectPoints([{ lat: 1, lng: 1 }], 100, 100)[0]).toEqual({ x: 50, y: 50 });
    expect(smoothPath(points)).toMatch(/^M[\d.]+ [\d.]+ C/);
  });

  it("maps Sophia errors and has Arabic copy for every journeys string", () => {
    expect(aiErrorKind("cloud_consent_required")).toBe("consent");
    expect(aiErrorKind("journey_ai_daily_limit")).toBe("limit");
    expect(aiErrorKind(undefined)).toBe("other");
    const keys = Object.keys(en).filter((key) => key.startsWith("journeys."));
    expect(keys.length).toBeGreaterThan(100);
    for (const key of keys) expect(ar[key as keyof typeof ar], key).toMatch(/\p{Script=Arabic}/u);
  });
});
