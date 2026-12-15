import { describe, expect, it, vi } from "vitest";
import { createRoutingCache, isStaleRoutingError } from "./conversation-routing";

describe("conversation routing cache", () => {
  it("fetches once, then serves sends from memory until the TTL", async () => {
    let clock = 0;
    const load = vi.fn(async (key: string) => ({ key, devices: ["d1"] }));
    const cache = createRoutingCache(load, { ttlMs: 1000, now: () => clock });
    await cache.get("c1");
    await cache.get("c1");
    clock = 999;
    await cache.get("c1");
    expect(load).toHaveBeenCalledTimes(1);
    clock = 1000;
    await cache.get("c1");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight request between concurrent sends", async () => {
    let resolve!: (value: number) => void;
    const load = vi.fn(() => new Promise<number>((done) => { resolve = done; }));
    const cache = createRoutingCache(load);
    const both = Promise.all([cache.get("c1"), cache.get("c1")]);
    resolve(7);
    expect(await both).toEqual([7, 7]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("refetches on fresh or after invalidate", async () => {
    let n = 0;
    const cache = createRoutingCache(async () => ++n);
    expect(await cache.get("c1")).toBe(1);
    expect(await cache.get("c1", { fresh: true })).toBe(2);
    expect(await cache.get("c1")).toBe(2);
    cache.invalidate("c1");
    expect(await cache.get("c1")).toBe(3);
  });

  it("does not repopulate after clear() during a load (lock while sending)", async () => {
    let resolve!: (value: string) => void;
    let calls = 0;
    const cache = createRoutingCache(() => {
      calls += 1;
      return calls === 1 ? new Promise<string>((done) => { resolve = done; }) : Promise.resolve("new");
    });
    const first = cache.get("c1");
    cache.clear();
    resolve("old");
    expect(await first).toBe("old");
    expect(await cache.get("c1")).toBe("new");
  });

  it("evicts the oldest entry past maxEntries", async () => {
    const load = vi.fn(async (key: string) => key);
    const cache = createRoutingCache(load, { maxEntries: 2 });
    await cache.get("a");
    await cache.get("b");
    await cache.get("c");
    await cache.get("a");
    expect(load).toHaveBeenCalledTimes(4);
  });
});

describe("stale routing errors", () => {
  it("matches the server's device-list and archive-key 409s only", () => {
    const err = (message: string, status = 409) => Object.assign(new Error(message), { status });
    expect(isStaleRoutingError(err("The active device list changed. Refresh and retry sending."))).toBe(true);
    expect(isStaleRoutingError(err("Account archive keys changed or are unavailable. Refresh and retry sending."))).toBe(true);
    expect(isStaleRoutingError(err("Every other conversation member needs an active messaging device."))).toBe(true);
    expect(isStaleRoutingError(err("This message has already been deleted."))).toBe(false);
    expect(isStaleRoutingError(err("The active device list changed.", 500))).toBe(false);
    expect(isStaleRoutingError(new Error("network down"))).toBe(false);
    expect(isStaleRoutingError(null)).toBe(false);
  });
});
