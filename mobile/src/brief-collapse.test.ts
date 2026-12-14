import { describe, expect, it } from "vitest";
import { createBriefCollapseStore, parseBriefCollapsed, serializeBriefCollapsed } from "./brief-collapse";

function memory(initial: string | null = null) {
  let value = initial;
  return { get: async () => value, set: async (next: string) => { value = next; }, read: () => value };
}

describe("daily brief collapsed state", () => {
  it("starts collapsed on first run, like the card always did", () => {
    expect(parseBriefCollapsed(null)).toBe(true);
    expect(parseBriefCollapsed("junk")).toBe(true);
    expect(parseBriefCollapsed("0")).toBe(false);
    expect(parseBriefCollapsed("1")).toBe(true);
    expect(parseBriefCollapsed(serializeBriefCollapsed(false))).toBe(false);
  });

  it("remembers expanded and collapsed across restarts", async () => {
    const storage = memory();
    const first = createBriefCollapseStore(storage);
    await first.load();
    expect(first.current()).toBe(true);
    first.toggle();
    expect(first.current()).toBe(false);
    const second = createBriefCollapseStore(storage);
    expect(await second.load()).toBe(false);
    second.set(true);
    const third = createBriefCollapseStore(storage);
    expect(await third.load()).toBe(true);
  });

  it("lets a tap before loading finishes win over the stored value", async () => {
    const storage = memory("0");
    const store = createBriefCollapseStore(storage);
    const loading = store.load();
    store.set(true);
    await loading;
    expect(store.current()).toBe(true);
  });

  it("survives storage errors", async () => {
    const store = createBriefCollapseStore({ get: async () => { throw new Error("nope"); }, set: async () => { throw new Error("nope"); } });
    expect(await store.load()).toBe(true);
    store.set(false);
    expect(store.current()).toBe(false);
  });
});
