import { afterEach, describe, expect, it } from "vitest";
import { assignLiveSlots, clearSketchSnapshots, isSketchLive, markSketchStatic, MAX_LIVE_SKETCHES, registerSketchCard, rememberSketchSnapshot, resetSketchSlots, setVisibleMessages, clearVisibleMessages, sketchSnapshot, subscribeSketchSlots } from "./sketch-slots";

afterEach(() => { resetSketchSlots(); clearSketchSnapshots(); });

describe("live preview slots", () => {
  it("caps live previews and keeps current holders while they stay visible", () => {
    expect(MAX_LIVE_SKETCHES).toBe(3);
    const first = assignLiveSlots(["a", "b", "c", "d"], new Set());
    expect([...first]).toEqual(["a", "b", "c"]);
    // d scrolls into view first in the list order, but a/b/c keep their slots
    expect([...assignLiveSlots(["d", "a", "b", "c"], first)].sort()).toEqual(["a", "b", "c"]);
    // a leaves the screen: d takes the free slot
    expect([...assignLiveSlots(["d", "b", "c"], first)].sort()).toEqual(["b", "c", "d"]);
    expect(assignLiveSlots([], first).size).toBe(0);
  });

  it("only visible, registered sketch cards go live, and lose it when they scroll away", () => {
    const seen: boolean[] = [];
    const off = subscribeSketchSlots(() => seen.push(isSketchLive("m1")));
    const un1 = registerSketchCard("m1");
    registerSketchCard("m2");
    expect(isSketchLive("m1")).toBe(false);
    setVisibleMessages("list", ["m0", "m1", "m2"]);
    expect(isSketchLive("m0")).toBe(false);
    expect(isSketchLive("m1")).toBe(true);
    expect(isSketchLive("m2")).toBe(true);
    setVisibleMessages("list", ["m2"]);
    expect(isSketchLive("m1")).toBe(false);
    expect(seen).toContain(true);
    setVisibleMessages("list", ["m1", "m2"]);
    expect(isSketchLive("m1")).toBe(true);
    un1();
    expect(isSketchLive("m1")).toBe(false);
    clearVisibleMessages("list");
    expect(isSketchLive("m2")).toBe(false);
    off();
  });

  it("never exceeds the cap across several cards, and a static-only card gives its slot back", () => {
    for (const id of ["a", "b", "c", "d", "e"]) registerSketchCard(id);
    setVisibleMessages("list", ["a", "b", "c", "d", "e"]);
    const live = () => ["a", "b", "c", "d", "e"].filter(isSketchLive);
    expect(live()).toEqual(["a", "b", "c"]);
    markSketchStatic("a");
    expect(live()).toEqual(["b", "c", "d"]);
    setVisibleMessages("other", ["e"]);
    expect(live().length).toBe(3);
  });

  it("remembers a few snapshots, validating them", () => {
    rememberSketchSnapshot("x", "data:image/png;base64,AAAA");
    expect(sketchSnapshot("x")).toBe("data:image/png;base64,AAAA");
    rememberSketchSnapshot("y", "javascript:alert(1)");
    expect(sketchSnapshot("y")).toBeNull();
    for (let i = 0; i < 40; i++) rememberSketchSnapshot("k" + i, "data:image/png;base64,AAAA");
    expect(sketchSnapshot("x")).toBeNull();
    expect(sketchSnapshot("k39")).not.toBeNull();
  });
});
