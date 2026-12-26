import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RING_RETRY_DELAYS_MS, ringAppStateAction, ringRetryDelay } from "./call-ring-policy";

describe("call ring policy", () => {
  it("retries a bounded number of times", () => {
    expect(ringRetryDelay(0)).toBe(RING_RETRY_DELAYS_MS[0]);
    expect(ringRetryDelay(RING_RETRY_DELAYS_MS.length - 1)).toBeGreaterThan(0);
    expect(ringRetryDelay(RING_RETRY_DELAYS_MS.length)).toBeNull();
    expect(RING_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(4000);
  });

  it("keeps the outgoing ringback through a permission prompt", () => {
    expect(ringAppStateAction("background", "ringback", true)).toBe("none");
    expect(ringAppStateAction("inactive", "ringback", true)).toBe("none");
  });

  it("restarts the wanted loop on return to the foreground when it is not playing", () => {
    expect(ringAppStateAction("active", "ringback", false)).toBe("restart");
    expect(ringAppStateAction("active", "ringtone", false)).toBe("restart");
    expect(ringAppStateAction("active", "ringback", true)).toBe("none");
    expect(ringAppStateAction("active", null, false)).toBe("none");
  });

  it("stops the incoming ringtone while the app is away", () => {
    expect(ringAppStateAction("background", "ringtone", true)).toBe("stop-playback");
  });

  it("preloads both ring sounds and retries playback", () => {
    const sounds = readFileSync(join(__dirname, "sounds.ts"), "utf8");
    expect(sounds).toContain('"end", "ringback", "ringtone"');
    expect(sounds).toContain("scheduleRetry(kind, sound)");
    expect(sounds).toContain("ringAppStateAction(state, wanted, playing)");
  });
});
