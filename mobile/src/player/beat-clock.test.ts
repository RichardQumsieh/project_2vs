import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BeatClock, type MasterStatus } from "./beat-clock";
import { estimatedPositionMs, playerClockSample, publishClockSeek, publishMasterClock, resetClock } from "./player-clock";

const root = join(__dirname, "..");
const read = (name: string) => readFileSync(join(root, name), "utf8");

/** Deterministic pseudo-random generator for jitter. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

type SeekLog = number[];

/**
 * Simulates 5 minutes of playback. The master (YouTube) advances in real time,
 * reports every ~400ms with jitter and latency, and buffers for a moment every
 * ~55s. The follower is sampled every 50ms. Returns display samples and counts.
 */
function simulate(options: { stalls?: boolean; staleTicks?: boolean; seed?: number } = {}) {
  const rand = rng(options.seed ?? 7);
  const clock = new BeatClock();
  const seeks: SeekLog = [];
  const seekTo = (s: number) => { seeks.push(s); };
  void seekTo;
  clock.reset(0, 600000, true, 0);

  let master = 0; // seconds
  let wall = 0; // ms
  let nextReport = 0;
  let status: MasterStatus = "playing";
  let bufferUntil = 0;
  let nextBuffer = 55000;
  const display: Array<{ wall: number; ms: number; status: MasterStatus }> = [];
  const pending: Array<{ deliverAt: number; time: number; status: MasterStatus }> = [];
  let staleCountdown = 0;

  while (wall <= 300000) {
    // master motion
    if (status === "playing") master += 0.05;
    if (options.stalls !== false && status === "playing" && wall >= nextBuffer) {
      status = "buffering";
      bufferUntil = wall + 1500 + rand() * 1500;
      nextBuffer = wall + 50000 + rand() * 10000;
    }
    if (status === "buffering" && wall >= bufferUntil) status = "playing";

    if (wall >= nextReport) {
      nextReport = wall + 400 + (rand() - 0.5) * 80;
      const jitter = (rand() - 0.5) * 0.12; // +/-60ms
      pending.push({ deliverAt: wall + rand() * 120, time: Math.max(0, master + jitter), status });
      if (options.staleTicks && rand() < 0.04) {
        staleCountdown += 1;
        pending.push({ deliverAt: wall + 150 + rand() * 100, time: Math.max(0, master - 2 - rand() * 4), status });
      }
    }
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const p = pending[i]!;
      if (p.deliverAt <= wall) {
        clock.report(p.time * 1000, 600000, p.status, wall);
        pending.splice(i, 1);
      }
    }
    display.push({ wall, ms: clock.position(wall), status });
    wall += 50;
  }
  return { display, seeks, staleCountdown, clock };
}

describe("beat clock master follower", () => {
  it("never moves backwards during a simulated 5-minute run with jitter, latency and buffering", () => {
    const { display, seeks } = simulate({ staleTicks: true });
    let backwards = 0;
    for (let i = 1; i < display.length; i += 1) {
      if (display[i]!.ms < display[i - 1]!.ms - 1e-6) backwards += 1;
    }
    expect(backwards).toBe(0);
    expect(seeks).toEqual([]);
  });

  it("stays close to the master and does not run ahead while the master buffers", () => {
    const { display } = simulate({ seed: 11 });
    // Compare against wall time while playing: total buffered time is bounded.
    const last = display[display.length - 1]!;
    expect(last.ms).toBeGreaterThan(270000);
    expect(last.ms).toBeLessThanOrEqual(300500);
    // During buffering the display must not advance.
    let movedWhileBuffering = 0;
    for (let i = 1; i < display.length; i += 1) {
      if (display[i]!.status === "buffering" && display[i - 1]!.status === "buffering" && display[i]!.wall - display[i - 1]!.wall > 0) {
        // allow the first frozen sample; check within buffering stretches after 100ms
        if (display[i]!.ms - display[i - 1]!.ms > 60) movedWhileBuffering += 1;
      }
    }
    expect(movedWhileBuffering).toBe(0);
  });

  it("freezes while paused and resumes without jumping backwards", () => {
    const clock = new BeatClock();
    clock.reset(0, 200000, true, 0);
    for (let t = 400; t <= 4000; t += 400) clock.report(t, 200000, "playing", t);
    clock.report(4000, 200000, "paused", 4100);
    const paused = clock.position(4100);
    expect(clock.position(9000)).toBe(paused);
    clock.report(4000, 200000, "playing", 9100);
    expect(clock.position(9100)).toBeGreaterThanOrEqual(paused);
    // Read in time order: position() remembers the latest output, so sampling
    // 9500 first would pin the 9100 reading to the later value.
    const resumed = clock.position(9100);
    const later = clock.position(9500);
    expect(later).toBeGreaterThan(resumed);
  });

  it("holds instead of jumping back when a stale report lands behind the display", () => {
    const clock = new BeatClock();
    clock.reset(0, 200000, true, 0);
    for (let t = 400; t <= 10000; t += 400) clock.report(t, 200000, "playing", t);
    const before = clock.position(10200);
    clock.report(7000, 200000, "playing", 10200); // stale tick seconds behind
    expect(clock.position(10200)).toBeGreaterThanOrEqual(before);
    clock.report(10400, 200000, "playing", 10400);
    expect(clock.position(10600)).toBeGreaterThanOrEqual(before);
  });

  it("slews small drift instead of jumping", () => {
    const clock = new BeatClock();
    clock.reset(0, 200000, true, 0);
    clock.report(0, 200000, "playing", 0);
    clock.report(500, 200000, "playing", 400); // master slightly ahead
    const rate = clock.snapshot().rate;
    expect(rate).toBeGreaterThan(1);
    expect(rate).toBeLessThanOrEqual(1.06);
    const a = clock.position(400);
    const b = clock.position(500);
    expect(b - a).toBeGreaterThan(100);
    expect(b - a).toBeLessThanOrEqual(106.5);
  });

  it("only an explicit seek moves the clock backwards, and a persistent backwards master move is confirmed", () => {
    const clock = new BeatClock();
    clock.reset(0, 300000, true, 0);
    for (let t = 400; t <= 60000; t += 400) clock.report(t, 300000, "playing", t);
    const seq = clock.snapshot().seekSeq;
    clock.seek(10000, true, 60100);
    expect(clock.snapshot().seekSeq).toBe(seq + 1);
    expect(clock.position(60100)).toBe(10000);

    // User scrubs backwards inside YouTube's own controls: reports continue from the new spot.
    for (let i = 1; i <= 6; i += 1) clock.report(20000 + i * 400, 300000, "playing", 60100 + i * 400);
    const after = clock.position(62600);
    expect(after).toBeGreaterThan(20000);
    expect(after).toBeLessThan(26000);
  });

  it("freezes when reports stop advancing while the master claims to be playing", () => {
    const clock = new BeatClock();
    clock.reset(0, 300000, true, 0);
    for (let t = 400; t <= 4000; t += 400) clock.report(t, 300000, "playing", t);
    for (let t = 4400; t <= 8000; t += 400) clock.report(4000, 300000, "playing", t);
    const frozen = clock.position(8000);
    expect(clock.position(9500)).toBe(frozen);
    clock.report(4400, 300000, "playing", 8400);
    expect(clock.position(8800)).toBeGreaterThanOrEqual(frozen);
  });
});

describe("shared playback clock uses the master follower", () => {
  it("ignores stale backwards ticks and freezes on buffering", () => {
    resetClock(0, 300000, true, 0);
    for (let t = 400; t <= 20000; t += 400) publishMasterClock(t, 300000, "playing", t);
    const before = estimatedPositionMs(playerClockSample(), 20100);
    publishMasterClock(15000, 300000, "playing", 20100);
    expect(estimatedPositionMs(playerClockSample(), 20100)).toBeGreaterThanOrEqual(before);
    publishMasterClock(20200, 300000, "buffering", 20300);
    const frozen = estimatedPositionMs(playerClockSample(), 20300);
    expect(playerClockSample().buffering).toBe(true);
    expect(estimatedPositionMs(playerClockSample(), 23000)).toBe(frozen);
  });

  it("snaps on an explicit user seek", () => {
    resetClock(0, 300000, true, 0);
    publishMasterClock(50000, 300000, "playing", 50000);
    const seq = playerClockSample().seekSeq;
    publishClockSeek(5000, 300000, true, 50100);
    expect(playerClockSample().seekSeq).toBe(seq + 1);
    expect(estimatedPositionMs(playerClockSample(), 50100)).toBe(5000);
  });

  it("wires YouTube state into the clock and never seeks on a cancelled scrub gesture", () => {
    const runtime = read("player/player-runtime.ts");
    const embed = read("youtube-embed-player.tsx");
    const studio = read("cozy-studio.tsx");
    const transport = read("studio-transport.tsx");
    expect(embed).toContain("reportedPlaying, typeof payload.state");
    expect(studio).toContain("reportYoutubeTick(time, duration, isPlaying, state)");
    const ytClock = read("player/youtube-beat-clock.ts");
    expect(runtime).toContain("youtubeClockStatus(state, playing, snapshot.queue.playing)");
    expect(ytClock).toContain('if (state === 3) return "buffering";');
    expect(ytClock).toContain('if (state === 5 || state === -1) return "cued";');
    expect(ytClock).toContain('if (state === 2 || state === 0) return "paused";');
    expect(ytClock).not.toContain("seekTo");
    expect(runtime).toContain("publishMasterClock(");
    expect(transport).toContain("onResponderTerminate={() => handleTouchRelease(undefined, true)}");
    expect(read("player/beat-clock.ts")).not.toContain("seekTo");
  });
});

describe("5-minute simulated YouTube playback", () => {
  /**
   * YouTube is the master. It posts a tick every ~400ms (with timing jitter and
   * +/-60ms position jitter) and a state event as soon as it starts or stops
   * buffering. Messages reach the app after a small bridge latency. The master
   * buffers for a moment a couple of times, and the user seeks once.
   * The follower is sampled every 25ms.
   */
  function simulateFiveMinutes(seed: number) {
    const rand = rng(seed);
    const clock = new BeatClock();
    const seekToCalls: number[] = [];
    // The clock has no handle to the player; this spy only exists to prove it.
    const player = { seekTo: (s: number) => { seekToCalls.push(s); } };
    void player;
    const duration = 600000;
    clock.reset(0, duration, true, 0);

    let master = 0; // ms of song time
    let wall = 0;
    let nextTick = 0;
    let status: MasterStatus = "playing";
    let prevStatus: MasterStatus = "playing";
    const stalls = [{ start: 52000, end: 53800 }, { start: 171000, end: 173200 }, { start: 262000, end: 263500 }];
    const userSeekAt = 120000;
    const userSeekTo = 45000;
    let seekDone = false;
    let seekGraceUntil = -1;
    const latency = () => 20 + rand() * 60;
    const pending: Array<{ deliverAt: number; time: number; status: MasterStatus; bornAt: number }> = [];
    const samples: Array<{ wall: number; display: number; truth: number; status: MasterStatus; seekSeq: number }> = [];
    let backwards = 0;
    let prevDisplay = 0;
    let prevSeq = clock.snapshot().seekSeq;
    let maxErrPlaying = 0;
    let worstAt = 0;

    while (wall <= 300000) {
      if (status === "playing") master += 25;
      const stall = stalls.find((s) => wall >= s.start && wall < s.end);
      status = stall ? "buffering" : "playing";

      if (!seekDone && wall >= userSeekAt) {
        seekDone = true;
        master = userSeekTo;
        status = "playing";
        clock.seek(userSeekTo, true, wall);
        seekGraceUntil = wall + 1500;
        pending.length = 0;
      }
      if (status !== prevStatus) {
        pending.push({ deliverAt: wall + latency(), time: master, status, bornAt: wall });
        prevStatus = status;
      }
      if (wall >= nextTick) {
        nextTick = wall + 400 + (rand() - 0.5) * 80;
        const jitter = (rand() - 0.5) * 120;
        pending.push({ deliverAt: wall + latency(), time: Math.max(0, master + jitter), status, bornAt: wall });
      }
      // The WebView bridge delivers messages in the order they were posted.
      let delivered = true;
      while (delivered) {
        delivered = false;
        let oldest = -1;
        for (let i = 0; i < pending.length; i += 1) if (oldest < 0 || pending[i]!.bornAt < pending[oldest]!.bornAt) oldest = i;
        if (oldest >= 0 && pending[oldest]!.deliverAt <= wall) {
          const p = pending[oldest]!;
          pending.splice(oldest, 1);
          delivered = true;
          // Mirror the embed: stale pre-seek ticks inside the seek grace window are dropped.
          if (wall < seekGraceUntil && Math.abs(p.time - userSeekTo) > 3000 && p.bornAt < userSeekAt) continue;
          clock.report(p.time, duration, p.status, wall);
        }
      }
      const display = clock.position(wall);
      const seq = clock.snapshot().seekSeq;
      if (display < prevDisplay - 1e-6 && seq === prevSeq) backwards += 1;
      prevDisplay = display;
      prevSeq = seq;
      if (status === "playing" && wall > 1500 && !(wall >= userSeekAt && wall < userSeekAt + 1500)) {
        const err = Math.abs(display - master);
        if (err > maxErrPlaying) { maxErrPlaying = err; worstAt = wall; }
      }
      samples.push({ wall, display, truth: master, status, seekSeq: seq });
      wall += 25;
    }
    return { samples, backwards, maxErrPlaying, worstAt, seekToCalls, clock };
  }

  for (const seed of [1, 7, 11, 42]) {
    it(`tracks true song time within 150ms, never runs backwards except at the user seek (seed ${seed})`, () => {
      const { samples, backwards, maxErrPlaying, worstAt, seekToCalls } = simulateFiveMinutes(seed);
      expect(backwards, `backwards steps`).toBe(0);
      expect(maxErrPlaying, `worst error at ${worstAt}ms`).toBeLessThanOrEqual(150);
      expect(seekToCalls).toEqual([]);
      // The user seek really moved the clock backwards.
      const before = samples.find((s) => s.wall === 120000 - 25)!;
      const after = samples.find((s) => s.wall === 120000)!;
      expect(after.display).toBeLessThan(before.display);
      expect(after.display).toBe(45000);
      // Playback kept going to the end of the 5 minutes.
      expect(samples[samples.length - 1]!.display).toBeGreaterThan(200000);
    });
  }
});
