import { describe, expect, it, vi } from "vitest";
import { createVoiceLevelsStore } from "./voice-levels";
import { readFileSync } from "node:fs";

describe("voice levels store", () => {
  it("keeps a fixed-length rolling window", () => {
    const store = createVoiceLevelsStore(3);
    store.push(0.5);
    store.push(0.9);
    store.push(0.2);
    store.push(0.7);
    expect(store.get()).toEqual([0.9, 0.2, 0.7]);
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    const store = createVoiceLevelsStore(2);
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.push(0.4);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    store.push(0.6);
    store.reset();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.listenerCount()).toBe(0);
  });

  it("does not keep microphone levels in the studio screen state", () => {
    const bar = readFileSync(new URL("./agent-voice-bar.tsx", import.meta.url), "utf8");
    expect(bar).not.toContain("setLevels");
    expect(bar).toContain("useSyncExternalStore(store.subscribe, store.get, store.get)");
  });
});

describe("hands-free button", () => {
  it("starts and stops hands-free on a single tap, with no hold or double-tap", () => {
    const bar = readFileSync(new URL("./agent-voice-bar.tsx", import.meta.url), "utf8");
    const button = bar.slice(bar.indexOf("export function AgentVoiceButton"));
    expect(button).toContain("onPress={voice.toggleHandsFree}");
    expect(button).not.toContain("onLongPress");
    expect(button).not.toContain("onPressIn");
    expect(button).not.toMatch(/mic/i);
  });
});
