import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appLayer, deckDuration, DECK_DRIFT_PX, DECK_MS, DECK_REDUCED_MS, homeLayer, stageMayMount } from "./deck-transition";
import { backFrom, recordOpen, type NavHistory } from "./nav-history";
import { breathRing, breathRuns, BREATH_SCALE, callEnterSpec, callExitSpec, CALL_ENTER_MS } from "./call-motion";

const src = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("studio <-> chats transition", () => {
  it("is a short fade-through between 220 and 280 ms, shorter with reduced motion", () => {
    expect(DECK_MS).toBeGreaterThanOrEqual(220);
    expect(DECK_MS).toBeLessThanOrEqual(280);
    expect(deckDuration(false)).toBe(DECK_MS);
    expect(deckDuration(true)).toBe(DECK_REDUCED_MS);
  });

  it("shows exactly one side at rest", () => {
    expect(homeLayer(0, false, false).opacity).toBe(1);
    expect(homeLayer(1, false, false).opacity).toBe(0);
    expect(appLayer(0, false, false).opacity).toBe(0);
    expect(appLayer(1, false, false).opacity).toBe(1);
  });

  it("scales only slightly and never overshoots", () => {
    for (let i = 0; i <= 20; i++) {
      const p = i / 20;
      const home = homeLayer(p, false, false);
      const app = appLayer(p, false, false);
      expect(home.scale).toBeGreaterThanOrEqual(1);
      expect(home.scale).toBeLessThanOrEqual(1.03 + 1e-9);
      expect(app.scale).toBeLessThanOrEqual(1);
      expect(app.scale).toBeGreaterThanOrEqual(0.97 - 1e-9);
      expect(home.opacity).toBeGreaterThanOrEqual(0);
      expect(home.opacity).toBeLessThanOrEqual(1);
    }
  });

  it("mirrors the drift in Arabic (RTL)", () => {
    expect(homeLayer(1, false, false).translateX).toBeCloseTo(DECK_DRIFT_PX);
    expect(homeLayer(1, true, false).translateX).toBeCloseTo(-DECK_DRIFT_PX);
    expect(appLayer(0, false, false).translateX).toBeCloseTo(-DECK_DRIFT_PX);
    expect(appLayer(0, true, false).translateX).toBeCloseTo(DECK_DRIFT_PX);
  });

  it("reduced motion fades only", () => {
    expect(homeLayer(0.5, false, true)).toEqual({ opacity: 0.5, scale: 1, translateX: 0 });
    expect(appLayer(0.5, true, true)).toEqual({ opacity: 1, scale: 1, translateX: 0 });
  });

  it("no longer uses the 3D book page turn", () => {
    const deck = src("page-deck.tsx");
    expect(deck).not.toMatch(/rotateY|perspective|PageGradient|pageShade/);
    expect(deck).not.toMatch(/withSpring|springify/);
    expect(deck).toMatch(/withTiming/);
  });
});

describe("3D stage mounts after the transition", () => {
  it("waits until Sophia's page has settled", () => {
    expect(stageMayMount({ mounted: false, homeSettled: false, side: "home" })).toBe(false);
    expect(stageMayMount({ mounted: false, homeSettled: true, side: "app" })).toBe(false);
    expect(stageMayMount({ mounted: false, homeSettled: true, side: "home" })).toBe(true);
  });

  it("stays mounted once loaded, so returning never reloads it", () => {
    expect(stageMayMount({ mounted: true, homeSettled: false, side: "app" })).toBe(true);
  });

  it("the app gates the stage on stageReady", () => {
    expect(src("../App.tsx")).toMatch(/live && stageReady && viewMode === "studio"/);
  });
});

describe("Back returns to where a screen was opened from", () => {
  it("returns Saved opened from the 3D studio back to the studio, not to You", () => {
    const h = recordOpen([], { deck: "home" }, "saved");
    const back = backFrom(h, "saved", "inbox");
    expect(back.place).toEqual({ deck: "home" });
    expect(back.history).toEqual([]);
  });

  it("returns Quests opened from Inbox back to Inbox", () => {
    const h = recordOpen([], { deck: "app", page: "inbox", tab: "inbox" }, "quests");
    expect(backFrom(h, "quests", "inbox").place).toEqual({ deck: "app", page: "inbox", tab: "inbox" });
  });

  it("steps back through nested settings: You -> Agent -> Knowledge", () => {
    let h: NavHistory = recordOpen([], { deck: "app", page: "moments", tab: "moments" }, "you");
    h = recordOpen(h, { deck: "app", page: "you", tab: "moments" }, "agent");
    h = recordOpen(h, { deck: "app", page: "agent", tab: "moments" }, "knowledge");
    let back = backFrom(h, "knowledge", "moments");
    expect(back.place).toEqual({ deck: "app", page: "agent", tab: "moments" });
    back = backFrom(back.history, "agent", "moments");
    expect(back.place).toEqual({ deck: "app", page: "you", tab: "moments" });
    back = backFrom(back.history, "you", "moments");
    expect(back.place).toEqual({ deck: "app", page: "moments", tab: "moments" });
  });

  it("returns to You from the studio when the studio was opened from You", () => {
    const h = recordOpen([], { deck: "app", page: "you", tab: "pulse" }, "avatar");
    expect(backFrom(h, "avatar", "pulse").place).toEqual({ deck: "app", page: "you", tab: "pulse" });
  });

  it("does not stack the same sub-page twice", () => {
    const h = recordOpen([], { deck: "app", page: "you", tab: "inbox" }, "saved");
    expect(recordOpen(h, { deck: "app", page: "saved", tab: "inbox" }, "saved")).toBe(h);
  });

  it("falls back to the fixed parent when nothing was recorded", () => {
    expect(backFrom([], "themes", "pulse").place).toEqual({ deck: "app", page: "you", tab: "pulse" });
    expect(backFrom([], "you", "pulse").place).toEqual({ deck: "app", page: "pulse", tab: "pulse" });
    expect(backFrom([], "knowledge", "inbox").place).toEqual({ deck: "app", page: "agent", tab: "inbox" });
  });
});

describe("call screen motion", () => {
  it("enters with a short fade and slight scale, no spring", () => {
    const spec = callEnterSpec(false);
    expect(spec.duration).toBe(CALL_ENTER_MS);
    expect(spec.fromScale).toBeGreaterThan(1);
    expect(spec.fromScale).toBeLessThanOrEqual(1.06);
    expect(callEnterSpec(true).fromScale).toBe(1);
    expect(callExitSpec(false).duration).toBeLessThanOrEqual(240);
    const screen = src("call-screen.tsx");
    expect(screen).not.toMatch(/springify|withSpring|SlideInDown/);
  });

  it("breathes gently and stays within a small range", () => {
    expect(BREATH_SCALE).toBeLessThanOrEqual(0.08);
    expect(breathRing(0).scale).toBe(1);
    expect(breathRing(1).scale).toBeCloseTo(1 + BREATH_SCALE);
    expect(breathRing(1).opacity).toBeGreaterThan(breathRing(0).opacity);
    expect(breathRing(2).scale).toBeCloseTo(1 + BREATH_SCALE);
  });

  it("pauses the breathing glow when not visible or with reduced motion", () => {
    expect(breathRuns({ reduceMotion: false, appActive: true, visible: true })).toBe(true);
    expect(breathRuns({ reduceMotion: false, appActive: false, visible: true })).toBe(false);
    expect(breathRuns({ reduceMotion: false, appActive: true, visible: false })).toBe(false);
    expect(breathRuns({ reduceMotion: true, appActive: true, visible: true })).toBe(false);
  });
});
