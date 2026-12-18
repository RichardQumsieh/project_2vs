import { describe, expect, it } from "vitest";
import { WELCOME_SLIDES, nextSlideIndex, prevSlideIndex, tapDirectionForX, tourStorageKey } from "./welcome-tour-model";

describe("welcome tour model", () => {
  it("covers all core Sophia features in 8 slides", () => {
    expect(WELCOME_SLIDES.length).toBe(8);
    const ids = WELCOME_SLIDES.map((s) => s.id);
    expect(ids).toEqual(["e2ee", "sophia", "glows", "moments", "deals", "horizon", "people", "ready"]);
  });

  it("steps cleanly forward and backward and signals done at the end", () => {
    expect(nextSlideIndex(0)).toBe(1);
    expect(nextSlideIndex(WELCOME_SLIDES.length - 1)).toBe("done");
    expect(prevSlideIndex(0)).toBe(0);
    expect(prevSlideIndex(3)).toBe(2);
  });

  it("mirrors tap zones in RTL", () => {
    expect(tapDirectionForX(40, 400, false)).toBe("prev");
    expect(tapDirectionForX(300, 400, false)).toBe("next");
    expect(tapDirectionForX(360, 400, true)).toBe("prev");
    expect(tapDirectionForX(100, 400, true)).toBe("next");
  });

  it("sanitizes per-user storage keys", () => {
    expect(tourStorageKey("user-123")).toBe("sophia_welcome_tour_v1_user-123");
  });
});
