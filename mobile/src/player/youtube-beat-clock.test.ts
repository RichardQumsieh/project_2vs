import { describe, expect, it } from "vitest";
import { YoutubeBeatClock, youtubeClockStatus } from "./youtube-beat-clock";

const D = 200_000;

function playing(clock: YoutubeBeatClock, from = 10_000, start = 0) {
  for (let i = 0; i <= 5; i++) clock.report(from + i * 400, D, "playing", start + i * 400);
  return start + 5 * 400;
}

describe("youtubeClockStatus", () => {
  it("maps YouTube states: buffering, cued, unstarted, paused and ended freeze", () => {
    expect(youtubeClockStatus(1, true, true)).toBe("playing");
    expect(youtubeClockStatus(3, null, true)).toBe("buffering");
    expect(youtubeClockStatus(5, null, true)).toBe("cued");
    expect(youtubeClockStatus(-1, null, true)).toBe("cued");
    expect(youtubeClockStatus(2, false, true)).toBe("paused");
    expect(youtubeClockStatus(0, false, true)).toBe("paused");
    expect(youtubeClockStatus(undefined, null, true)).toBe("playing");
    expect(youtubeClockStatus(undefined, null, false)).toBe("paused");
  });
});

describe("YoutubeBeatClock", () => {
  it("follows YouTube's reported time while playing and glides between reports", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    expect(Math.abs(c.position(t) - 12_000)).toBeLessThan(50);
    expect(Math.abs(c.position(t + 200) - 12_200)).toBeLessThan(50);
  });

  it("freezes at YouTube's real time while buffering, even if the display glided ahead", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    // Buffering starts; YouTube's time stays at 12.0s but the display glided to ~12.9s.
    c.report(12_000, D, "buffering", t + 900);
    expect(c.snapshot().advancing).toBe(false);
    expect(c.position(t + 900)).toBe(12_000);
    expect(c.position(t + 5000)).toBe(12_000);
  });

  it("freezes while paused or cued", () => {
    for (const status of ["paused", "cued"] as const) {
      const c = new YoutubeBeatClock();
      const t = playing(c);
      c.report(12_100, D, status, t + 100);
      expect(c.snapshot().advancing).toBe(false);
      expect(c.position(t + 4000)).toBe(12_100);
    }
  });

  it("re-anchors on YouTube's real time when playing resumes", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    c.report(12_000, D, "buffering", t + 300);
    c.report(12_000, D, "buffering", t + 2300);
    c.report(12_050, D, "playing", t + 2600);
    expect(c.snapshot().advancing).toBe(true);
    expect(Math.abs(c.position(t + 2600) - 12_050)).toBeLessThan(10);
    expect(Math.abs(c.position(t + 3000) - 12_450)).toBeLessThan(10);
  });

  it("never extrapolates past the duration", () => {
    const c = new YoutubeBeatClock();
    c.report(D - 300, D, "playing", 0);
    expect(c.position(1000)).toBe(D);
  });

  it("caps how far the display glides when reports stop", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    expect(c.position(t + 10_000)).toBeLessThanOrEqual(12_000 + 1500);
  });

  it("freezes at the last reported time when YouTube goes silent", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    expect(c.checkSilence(t + 800)).toBe(false);
    expect(c.checkSilence(t + 2000)).toBe(true);
    expect(c.snapshot().advancing).toBe(false);
    expect(c.position(t + 9000)).toBe(12_000);
    // Reports return: re-anchor on the real time.
    c.report(12_100, D, "playing", t + 9100);
    expect(c.snapshot().advancing).toBe(true);
    expect(c.position(t + 9100)).toBe(12_100);
  });

  it("ignores a stale backwards sample", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    c.report(3_000, D, "playing", t + 400);
    expect(c.position(t + 400)).toBeGreaterThanOrEqual(12_000);
    c.report(12_800, D, "playing", t + 800);
    expect(c.position(t + 800)).toBeGreaterThan(12_000);
  });

  it("does not jump backwards on a stale sample while buffering", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    c.report(0, D, "buffering", t + 400);
    expect(c.position(t + 400)).toBeGreaterThan(11_500);
  });

  it("follows a real backwards scrub once confirmed", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    c.report(4_000, D, "playing", t + 400);
    c.report(4_400, D, "playing", t + 800);
    c.report(4_800, D, "playing", t + 1200);
    expect(Math.abs(c.position(t + 1200) - 4_800)).toBeLessThan(50);
  });

  it("follows a loop wrap back to the start", () => {
    const c = new YoutubeBeatClock();
    c.report(D - 500, D, "playing", 0);
    c.report(200, D, "playing", 700);
    expect(c.position(700)).toBe(200);
  });

  it("snaps to an explicit user seek, including backwards", () => {
    const c = new YoutubeBeatClock();
    const t = playing(c);
    const seq = c.snapshot().seekSeq;
    c.seek(2_000, true, t + 100);
    expect(c.position(t + 100)).toBe(2_000);
    expect(c.snapshot().seekSeq).toBe(seq + 1);
  });
});
