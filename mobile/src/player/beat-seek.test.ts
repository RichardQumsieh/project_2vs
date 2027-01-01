import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BeatPulseScheduler } from "./beat-pulse-scheduler";
import {
  estimatedPositionMs,
  onPlayerClock,
  playerClockSample,
  publishClock,
  publishClockSeek,
  publishYoutubeClock,
  publishYoutubeClockSeek,
  resetClock,
  type YoutubeMasterStatus,
} from "./player-clock";
import { ScrubThrottle, TransportTimeline } from "./transport-timeline";

const D = 300_000;

for (const source of ["youtube", "local"] as const) {
  describe(source + " beat sync across seeks", () => {
    const clock = () => Date.now();
    let off: () => void = () => undefined;
    const driver = {
      snap: vi.fn<(ratio: number) => void>(),
      settle: vi.fn<(ratio: number) => void>(),
      glide: vi.fn<(duration: number) => void>(),
      correct: vi.fn<(ratio: number, correction: number, remaining: number) => void>(),
    };
    const fire = vi.fn();
    let timeline: TransportTimeline;
    let scheduler: BeatPulseScheduler;

    function report(position: number, status: YoutubeMasterStatus = "playing") {
      if (source === "youtube") publishYoutubeClock(position, D, status, clock());
      else publishClock(position, D, status === "playing", clock());
    }
    function seek(position: number, playing = true) {
      if (source === "youtube") publishYoutubeClockSeek(position, D, playing, clock());
      else publishClockSeek(position, D, playing, clock());
    }
    function advance(ms: number) {
      vi.advanceTimersByTime(ms);
    }
    function clearCalls() {
      Object.values(driver).forEach((fn) => fn.mockClear());
      fire.mockClear();
    }
    function animations() {
      return driver.snap.mock.calls.length + driver.settle.mock.calls.length
        + driver.glide.mock.calls.length + driver.correct.mock.calls.length;
    }

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(1000);
      Object.values(driver).forEach((fn) => fn.mockReset());
      fire.mockReset();
      resetClock(10_200, D, true, clock());
      report(10_200);
      timeline = new TransportTimeline(driver, 10_200);
      scheduler = new BeatPulseScheduler(fire, () => clock(), 120);
      off = onPlayerClock((sample) => {
        timeline.update(sample, clock());
        scheduler.update(sample);
      });
      clearCalls();
    });

    afterEach(() => {
      off();
      scheduler.stop();
      vi.clearAllTimers();
      vi.useRealTimers();
    });

    it("keeps one progress animation running through routine ticks", () => {
      for (let i = 1; i <= 8; i++) {
        advance(400);
        report(10_200 + i * 400);
      }
      expect(animations()).toBe(0);
      expect(fire).toHaveBeenCalledTimes(6);
      expect(estimatedPositionMs(playerClockSample(), clock())).toBeCloseTo(13_400, -1);
    });

    it("jumps 60 seconds forward without replaying skipped beats", () => {
      const oldGeneration = timeline.generation;
      advance(100);
      seek(70_200);
      expect(playerClockSample().positionMs).toBe(70_200);
      expect(driver.snap).toHaveBeenCalledTimes(1);
      expect(driver.snap.mock.calls[0]![0]).toBeCloseTo(70_200 / D);
      expect(driver.glide).toHaveBeenCalledTimes(1);
      expect(fire).not.toHaveBeenCalled();
      expect(timeline.frame(10_300, oldGeneration, playerClockSample(), clock())).toBeNull();

      // A delayed report from before the seek must not restore the old timeline.
      report(10_300);
      expect(estimatedPositionMs(playerClockSample(), clock())).toBe(70_200);

      advance(299);
      expect(fire).not.toHaveBeenCalled();
      advance(1);
      expect(fire).toHaveBeenCalledTimes(1);
      report(70_500);
      expect(driver.snap).toHaveBeenCalledTimes(1);
    });

    it("jumps backward and ignores delayed reports from the later position", () => {
      seek(70_200);
      report(70_200);
      clearCalls();
      const oldGeneration = timeline.generation;

      advance(100);
      seek(10_200);
      expect(driver.snap).toHaveBeenCalledTimes(1);
      expect(driver.snap.mock.calls[0]![0]).toBeCloseTo(10_200 / D);

      advance(100);
      report(70_400);
      expect(estimatedPositionMs(playerClockSample(), clock())).toBe(10_300);
      expect(timeline.frame(70_400, oldGeneration, playerClockSample(), clock())).toBeNull();

      report(10_300);
      expect(estimatedPositionMs(playerClockSample(), clock())).toBe(10_300);
      expect(fire).not.toHaveBeenCalled();
      advance(200);
      expect(fire).toHaveBeenCalledTimes(1);

      clearCalls();
      const result = timeline.update(playerClockSample(), clock());
      expect(result.labelMs).toBe(10_500);
      expect(driver.snap).not.toHaveBeenCalled();
    });

    it("pauses without firing and resumes from the current position", () => {
      advance(100);
      report(10_300, "paused");
      expect(playerClockSample().playing).toBe(false);
      clearCalls();

      advance(60_000);
      expect(fire).not.toHaveBeenCalled();
      expect(estimatedPositionMs(playerClockSample(), clock())).toBe(10_300);

      seek(40_200, false);
      report(40_200, "paused");
      expect(playerClockSample().positionMs).toBe(40_200);
      expect(driver.snap.mock.calls.at(-1)![0]).toBeCloseTo(40_200 / D);
      expect(fire).not.toHaveBeenCalled();

      clearCalls();
      report(40_200, "playing");
      expect(driver.glide).toHaveBeenCalledTimes(1);
      advance(299);
      expect(fire).not.toHaveBeenCalled();
      advance(1);
      expect(fire).toHaveBeenCalledTimes(1);
    });

    it("resyncs directly after a large jump caused by buffering or app resume", () => {
      // The app returns a minute later at a different position.
      advance(60_000);
      expect(fire.mock.calls.length).toBeLessThanOrEqual(4);
      clearCalls();
      // Use a position that differs from the local clock's extrapolation as well.
      report(130_200);
      expect(playerClockSample().positionMs).toBe(130_200);
      expect(driver.snap).toHaveBeenCalledTimes(1);
      expect(driver.snap.mock.calls[0]![0]).toBeCloseTo(130_200 / D);
      expect(fire).not.toHaveBeenCalled();

      advance(100);
      report(130_300, "buffering");
      clearCalls();
      advance(5000);
      report(190_200, "playing");
      expect(playerClockSample().positionMs).toBe(190_200);
      expect(driver.snap).toHaveBeenCalledTimes(1);
      expect(driver.snap.mock.calls[0]![0]).toBeCloseTo(190_200 / D);
      expect(fire).not.toHaveBeenCalled();
    });
  });
}

describe("scrub preview throttling", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("coalesces drag movements and discards pending previews on release or cancellation", () => {
    const publish = vi.fn();
    const throttle = new ScrubThrottle(publish, () => Date.now());
    throttle.begin(1000);
    for (let i = 1; i <= 50; i++) throttle.push(1000 + i * 100);
    expect(publish).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    expect(publish.mock.calls).toEqual([[1000], [6000]]);

    throttle.push(7000);
    throttle.cancel();
    vi.advanceTimersByTime(500);
    expect(publish).toHaveBeenCalledTimes(2);
  });
});

describe("late beat timer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("drops a beat when the timer runs more than 150ms late", () => {
    let now = 0;
    const fire = vi.fn();
    const scheduler = new BeatPulseScheduler(fire, () => now, 120);
    scheduler.update({ positionMs: 1000, durationMs: D, playing: true, at: 0, seekSeq: 0, started: true });
    now = 700;
    vi.advanceTimersByTime(500);
    expect(fire).not.toHaveBeenCalled();
    scheduler.stop();
  });
});
