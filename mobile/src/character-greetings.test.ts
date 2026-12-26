import { describe, expect, it, vi } from "vitest";
import { CHARACTER_GREETINGS, GREETING_DEBOUNCE_MS, createGreetingDebouncer, pickGreeting } from "./character-greetings";

describe("character greetings", () => {
  it("has 6 to 8 distinct greetings for each character", () => {
    for (const id of ["sophia", "oscar"] as const) {
      const lines = CHARACTER_GREETINGS[id];
      expect(lines.length).toBeGreaterThanOrEqual(6);
      expect(lines.length).toBeLessThanOrEqual(8);
      expect(new Set(lines).size).toBe(lines.length);
    }
  });

  it("never repeats the previous line back to back", () => {
    for (const id of ["sophia", "oscar"] as const) {
      for (const previous of CHARACTER_GREETINGS[id]) {
        for (let i = 0; i < 50; i += 1) {
          expect(pickGreeting(id, previous, () => i / 50)).not.toBe(previous);
        }
      }
    }
  });

  it("can reach every line and stays in range at the edges", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i += 1) seen.add(pickGreeting("sophia", null, () => i / 100));
    expect(seen.size).toBe(CHARACTER_GREETINGS.sophia.length);
    expect(CHARACTER_GREETINGS.oscar).toContain(pickGreeting("oscar", null, () => 0.999999));
    expect(CHARACTER_GREETINGS.oscar).toContain(pickGreeting("oscar", null, () => 1));
  });
});

function fakeScheduler() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    scheduler: {
      set: (fn: () => void, ms: number) => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
      clear: (handle: unknown) => { timers.delete(handle as number); },
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
    },
  };
}

describe("greeting debounce", () => {
  it("speaks the new character after about 800 ms", () => {
    const clock = fakeScheduler();
    const onSettled = vi.fn();
    const d = createGreetingDebouncer({ onSettled, scheduler: clock.scheduler });
    expect(GREETING_DEBOUNCE_MS).toBe(800);
    d.select("sophia", "oscar");
    clock.advance(799);
    expect(onSettled).not.toHaveBeenCalled();
    clock.advance(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith("oscar");
  });

  it("lets only the last selection speak during rapid switching", () => {
    const clock = fakeScheduler();
    const onSettled = vi.fn();
    const d = createGreetingDebouncer({ onSettled, scheduler: clock.scheduler });
    d.select("sophia", "oscar");
    clock.advance(300);
    d.select("oscar", "sophia");
    clock.advance(300);
    d.select("sophia", "oscar");
    clock.advance(800);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith("oscar");
  });

  it("says nothing when rapid switching ends back on the starting character", () => {
    const clock = fakeScheduler();
    const onSettled = vi.fn();
    const d = createGreetingDebouncer({ onSettled, scheduler: clock.scheduler });
    d.select("sophia", "oscar");
    clock.advance(200);
    d.select("oscar", "sophia");
    clock.advance(800);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("starts a fresh burst after the previous one settled, and cancel drops a pending greeting", () => {
    const clock = fakeScheduler();
    const onSettled = vi.fn();
    const d = createGreetingDebouncer({ onSettled, scheduler: clock.scheduler });
    d.select("sophia", "oscar");
    clock.advance(800);
    d.select("oscar", "sophia");
    clock.advance(800);
    expect(onSettled.mock.calls.map((c) => c[0])).toEqual(["oscar", "sophia"]);
    d.select("sophia", "oscar");
    d.cancel();
    clock.advance(1000);
    expect(onSettled).toHaveBeenCalledTimes(2);
  });
});
