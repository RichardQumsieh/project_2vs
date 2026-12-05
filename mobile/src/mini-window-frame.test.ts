import { describe, expect, it } from "vitest";
import { avoidKeyboard, clampFrame, defaultFrame, dockSide, MIN_WINDOW } from "./mini-window-frame";
import { registerThread, threadHandle, waitForThread } from "./thread-bridge";

const bounds = { width: 390, height: 844, top: 100, bottom: 844 };

describe("mini window frame", () => {
  it("opens in the upper part of the screen, inside the margins", () => {
    const frame = defaultFrame(bounds);
    expect(frame.y).toBeGreaterThanOrEqual(bounds.top);
    expect(frame.x).toBeGreaterThanOrEqual(8);
    expect(frame.x + frame.width).toBeLessThanOrEqual(bounds.width - 8);
    expect(frame.height).toBeLessThan((bounds.bottom - bounds.top) * 0.6);
  });

  it("never drags off screen or under the top bar, and never shrinks below the minimum", () => {
    expect(clampFrame({ x: -200, y: -50, width: 10, height: 10 }, bounds)).toEqual({ x: 8, y: 100, width: MIN_WINDOW.width, height: MIN_WINDOW.height });
    const far = clampFrame({ x: 900, y: 2000, width: 300, height: 300 }, bounds);
    expect(far.x + far.width).toBeLessThanOrEqual(bounds.width - 8);
    expect(far.y + far.height).toBeLessThanOrEqual(bounds.bottom);
    expect(clampFrame({ x: 0, y: 0, width: 5000, height: 5000 }, bounds).width).toBe(bounds.width - 16);
  });

  it("lifts above the keyboard and drops back when it closes", () => {
    const frame = { x: 10, y: 400, width: 300, height: 400 };
    const lifted = avoidKeyboard(frame, bounds, 320);
    expect(lifted.y + lifted.height).toBeLessThanOrEqual(bounds.height - 320);
    expect(lifted.y).toBeGreaterThanOrEqual(bounds.top);
    expect(avoidKeyboard(frame, bounds, 0)).toBe(frame);
    expect(avoidKeyboard({ ...frame, y: 110, height: 260 }, bounds, 320)).toEqual({ ...frame, y: 110, height: 260 });
  });

  it("docks the minimised pill to the nearer edge", () => {
    expect(dockSide({ x: 10, y: 0, width: 200, height: 300 }, bounds)).toBe("left");
    expect(dockSide({ x: 180, y: 0, width: 200, height: 300 }, bounds)).toBe("right");
  });
});

describe("thread bridge", () => {
  const handle = (id: string) => ({ conversationId: id, isLocked: () => false, send: async () => "sent" as const, setDraft: () => undefined });

  it("hands Sophia the mounted thread, and waits for one that is opening", async () => {
    const waiting = waitForThread("c1", 1000);
    const unregister = registerThread(handle("c1"));
    expect(await waiting).not.toBeNull();
    expect(threadHandle("c1")).not.toBeNull();
    unregister();
    expect(threadHandle("c1")).toBeNull();
  });

  it("times out honestly when the chat never mounts", async () => {
    expect(await waitForThread("never", 20)).toBeNull();
  });

  it("does not let an old unmount remove a newer thread", () => {
    const first = registerThread(handle("c2"));
    const second = registerThread(handle("c2"));
    first();
    expect(threadHandle("c2")).not.toBeNull();
    second();
  });
});
