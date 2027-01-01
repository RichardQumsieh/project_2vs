/**
 * Beat clock: a read-only follower of the media player.
 *
 * The YouTube player (or the local audio player) is the single master clock.
 * The beat clock only READS the master's reported position and turns the
 * ~400ms reports into a smooth, monotonic timeline for the scrubber, time
 * labels and beat-synced visuals:
 *
 * - Between reports the position glides forward on a monotonic local clock.
 * - Small drift between a report and the prediction is absorbed by slewing the
 *   playback rate slightly (never by jumping, never by seeking the player).
 * - A report that lands behind the displayed position never moves it backwards;
 *   the clock holds or slows down until the master catches up.
 * - While the master is buffering or paused the clock freezes.
 * - Only an explicit user seek (or a new track) may move the clock backwards.
 *   A backwards move of the master that persists (e.g. the user scrubbed inside
 *   YouTube's own controls) is accepted only after it is confirmed by several
 *   consecutive, advancing reports.
 *
 * This module never talks to the player, so it cannot cause seeks or buffering.
 */

export type MasterStatus = "playing" | "paused" | "buffering";

export type BeatClockSnapshot = {
  /** Displayed position at `at`. */
  positionMs: number;
  durationMs: number;
  /** True while the clock advances (master playing and not stalled). */
  advancing: boolean;
  /** Monotonic timestamp (ms) of the anchor. */
  at: number;
  /** Current slew rate (1 = realtime). */
  rate: number;
  /** Increments on every explicit seek / track change so listeners can snap. */
  seekSeq: number;
  /** True once the clock has an anchor. */
  started: boolean;
};

export type BeatClockOptions = {
  /** Reports this far behind the prediction are treated as stale/jitter, not drift. */
  jitterMs?: number;
  /** A backwards master move larger than this starts backwards-seek confirmation. */
  backwardJumpMs?: number;
  /** Consecutive advancing reports needed to confirm a backwards master seek. */
  backwardConfirmReports?: number;
  /** Minimum time the backwards reports must span before confirming. */
  backwardConfirmMs?: number;
  /** A forward master jump larger than this is treated as a forward seek. */
  forwardJumpMs?: number;
  /** Max slew away from realtime (0.06 = +/-6%). */
  maxSlew?: number;
  /** Time constant for drift correction. */
  slewWindowMs?: number;
  /** If reports stop advancing for this long while "playing", treat as a stall and freeze. */
  stallMs?: number;
};

const DEFAULTS: Required<BeatClockOptions> = {
  jitterMs: 350,
  backwardJumpMs: 1500,
  backwardConfirmReports: 3,
  backwardConfirmMs: 700,
  forwardJumpMs: 2500,
  maxSlew: 0.06,
  slewWindowMs: 2500,
  stallMs: 1200,
};

export function monotonicNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  if (perf && typeof perf.now === "function") return perf.now();
  return Date.now();
}

/** How close to the end (ms) the previous report must be to count as a loop wrap. */
export const LOOP_WRAP_END_WINDOW_MS = 2500;
/** How close to the start (ms) the new report must be to count as a loop wrap. */
export const LOOP_WRAP_START_WINDOW_MS = 2000;

/**
 * A single-track repeat (or a native loop) jumps from near the end straight back
 * to near 0 while still playing. That is a real restart, not jitter, so the
 * follower should snap to the start immediately instead of waiting for confirmation.
 */
export function isLoopWrap(previousMs: number | null, reportedMs: number, durationMs: number): boolean {
  if (previousMs === null || !(durationMs > 0)) return false;
  if (durationMs <= LOOP_WRAP_START_WINDOW_MS) return false;
  const nearEnd = previousMs >= durationMs - LOOP_WRAP_END_WINDOW_MS;
  const nearStart = reportedMs <= LOOP_WRAP_START_WINDOW_MS;
  return nearEnd && nearStart && previousMs - reportedMs > LOOP_WRAP_START_WINDOW_MS;
}

export class BeatClock {
  private readonly opts: Required<BeatClockOptions>;
  private positionMs = 0;
  private durationMs = 0;
  private advancing = false;
  private at = 0;
  private rate = 1;
  private seekSeq = 0;
  private status: MasterStatus = "paused";
  /** Master wants to play (playing or buffering). */
  private wantsPlay = false;
  private lastReportMs: number | null = null;
  private lastReportAt = 0;
  private lastAdvanceReportAt = 0;
  private stalled = false;
  private backCandidate: { firstMs: number; lastMs: number; since: number; count: number } | null = null;
  private lastOutputMs = 0;
  /** True once the clock has been anchored at least once (reset, seek or report). */
  private started = false;

  constructor(options: BeatClockOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  snapshot(): BeatClockSnapshot {
    return {
      positionMs: this.positionMs,
      durationMs: this.durationMs,
      advancing: this.advancing,
      at: this.at,
      rate: this.rate,
      seekSeq: this.seekSeq,
      started: this.started,
    };
  }

  masterStatus(): MasterStatus {
    return this.status;
  }

  private clampDuration(value: number) {
    if (this.durationMs > 0 && value > this.durationMs) return this.durationMs;
    return Math.max(0, value);
  }

  /** Predicted position at `now` from the current anchor. */
  private predict(now: number): number {
    // `at` is a monotonic timestamp and may legitimately be 0 (or negative on
    // some clocks), so "not started" is tracked explicitly.
    if (!this.advancing || !this.started) return this.positionMs;
    const elapsed = Math.max(0, now - this.at);
    return this.clampDuration(this.positionMs + elapsed * this.rate);
  }

  private anchor(positionMs: number, now: number, advancing: boolean, rate = 1) {
    this.positionMs = this.clampDuration(positionMs);
    this.at = now;
    this.advancing = advancing;
    this.rate = advancing ? rate : 1;
    this.started = true;
  }

  /** Displayed position now. Monotonic unless an explicit seek/track change happened. */
  position(now = monotonicNow()): number {
    const predicted = this.predict(now);
    // Guard against tiny numeric regressions; explicit seeks reset lastOutputMs.
    const out = Math.max(predicted, this.lastOutputMs);
    this.lastOutputMs = out;
    return out;
  }

  private resetBackCandidate() {
    this.backCandidate = null;
  }

  /**
   * A report from the master player. Never seeks anything; only updates the follower.
   */
  report(reportMs: number, durationMs: number, status: MasterStatus, now = monotonicNow()) {
    if (durationMs > 0) this.durationMs = durationMs;
    const reported = Number.isFinite(reportMs) ? Math.max(0, reportMs) : (this.lastReportMs ?? this.positionMs);
    const predicted = this.predict(now);
    const previousStatus = this.status;
    this.status = status;

    if (status !== "playing") {
      // Buffering or paused: freeze the clock where it is shown right now.
      const frozen = Math.max(predicted, this.lastOutputMs);
      // The app may return from the background long after the last report.
      // Resync directly to the player instead of freezing at an old extrapolation.
      if (this.started && this.advancing && now - this.at > this.opts.forwardJumpMs
          && Math.abs(reported - frozen) > this.opts.forwardJumpMs
          && (reported >= (this.lastReportMs ?? 0) || isLoopWrap(this.lastReportMs, reported, this.durationMs))) {
        this.wantsPlay = status === "buffering";
        this.seekSeq += 1;
        this.lastOutputMs = reported;
        this.anchor(reported, now, false);
        this.stalled = false;
        this.lastReportMs = reported;
        this.lastReportAt = now;
        this.lastAdvanceReportAt = now;
        this.resetBackCandidate();
        return;
      }
      this.wantsPlay = status === "buffering";
      if (status === "paused") {
        // While paused the master can be scrubbed with YouTube's own controls.
        // Follow it only when it clearly moved and the report is stable.
        if (isLoopWrap(this.lastReportMs, reported, this.durationMs)) {
          this.seekSeq += 1;
          this.lastOutputMs = reported;
          this.anchor(reported, now, false);
        } else if (Math.abs(reported - frozen) > this.opts.backwardJumpMs && this.lastReportMs !== null && Math.abs(reported - this.lastReportMs) < this.opts.jitterMs) {
          this.seekSeq += 1;
          this.lastOutputMs = reported;
          this.anchor(reported, now, false);
        } else {
          this.anchor(frozen, now, false);
        }
      } else {
        this.anchor(frozen, now, false);
      }
      this.stalled = false;
      this.lastReportMs = reported;
      this.lastReportAt = now;
      this.lastAdvanceReportAt = now;
      this.resetBackCandidate();
      return;
    }

    // Master reports playing.
    const resumed = previousStatus !== "playing" || !this.wantsPlay;
    this.wantsPlay = true;

    // Loop wrap: the master restarted from the end back to the beginning.
    if (isLoopWrap(this.lastReportMs, reported, this.durationMs)) {
      this.seekSeq += 1;
      this.lastOutputMs = reported;
      this.stalled = false;
      this.resetBackCandidate();
      this.lastReportMs = reported;
      this.lastReportAt = now;
      this.lastAdvanceReportAt = now;
      this.anchor(reported, now, true);
      return;
    }

    const advanced = this.lastReportMs === null || reported > this.lastReportMs + 20;
    if (advanced) this.lastAdvanceReportAt = now;
    const previousReport = this.lastReportMs;
    this.lastReportMs = reported;
    this.lastReportAt = now;

    if (resumed) {
      this.stalled = false;
      this.resetBackCandidate();
      // Resume from the frozen display. If the master is clearly somewhere else
      // (e.g. it restarted or was moved while paused), follow the master.
      const frozen = Math.max(predicted, this.lastOutputMs);
      if (Math.abs(reported - frozen) > this.opts.forwardJumpMs) {
        this.seekSeq += 1;
        this.lastOutputMs = reported;
        this.anchor(reported, now, true);
      } else {
        this.anchor(frozen, now, true);
      }
      return;
    }

    if (this.stalled) {
      if (!advanced) {
        // Still stalled: stay frozen.
        return;
      }
      this.stalled = false;
      const frozen = Math.max(predicted, this.lastOutputMs);
      if (reported - frozen > this.opts.forwardJumpMs) {
        this.seekSeq += 1;
        this.lastOutputMs = reported;
        this.resetBackCandidate();
        this.anchor(reported, now, true);
        return;
      }
      this.anchor(Math.max(frozen, Math.min(reported, frozen + this.opts.jitterMs)), now, true);
      return;
    }

    // Stall detection: reports keep arriving but the master's time stops moving.
    if (!advanced && now - this.lastAdvanceReportAt >= this.opts.stallMs) {
      this.stalled = true;
      const frozen = Math.max(predicted, this.lastOutputMs);
      this.anchor(frozen, now, false);
      this.resetBackCandidate();
      return;
    }

    const current = Math.max(predicted, this.lastOutputMs);
    const error = reported - current;

    // Large backwards move: could be a stale tick or a real backwards scrub.
    if (error < -this.opts.backwardJumpMs) {
      const candidate = this.backCandidate;
      const consistent = candidate !== null
        && previousReport !== null
        && reported >= candidate.lastMs - this.opts.jitterMs
        && reported <= candidate.lastMs + 1500;
      if (candidate && consistent) {
        candidate.lastMs = reported;
        candidate.count += 1;
        const moved = reported - candidate.firstMs;
        if (candidate.count >= this.opts.backwardConfirmReports && now - candidate.since >= this.opts.backwardConfirmMs && moved > 100) {
          // Confirmed: the master really moved backwards (user scrubbed in the player).
          this.seekSeq += 1;
          this.lastOutputMs = reported;
          this.anchor(reported, now, true);
          this.resetBackCandidate();
        }
        return;
      }
      this.backCandidate = { firstMs: reported, lastMs: reported, since: now, count: 1 };
      return;
    }
    this.resetBackCandidate();

    // Large forward jump: the master moved forward (seek in the player's own controls).
    if (error > this.opts.forwardJumpMs) {
      this.seekSeq += 1;
      this.lastOutputMs = reported;
      this.anchor(reported, now, true);
      return;
    }

    // Normal playback: keep the displayed position as the anchor (never backwards)
    // and slew the rate so small drift is absorbed smoothly.
    let rate = 1;
    if (error > this.opts.jitterMs) {
      // Master is ahead of the display (beyond jitter) but not a jump: speed up to catch it.
      rate = 1 + this.opts.maxSlew;
    } else {
      rate = 1 + Math.max(-this.opts.maxSlew, Math.min(this.opts.maxSlew, error / this.opts.slewWindowMs));
    }
    if (error < -this.opts.jitterMs) rate = 1 - this.opts.maxSlew;
    this.anchor(current, now, true, rate);
  }

  /** Explicit user seek (scrubber) — the only app action allowed to move the clock backwards. */
  seek(positionMs: number, playing: boolean, now = monotonicNow()) {
    this.seekSeq += 1;
    const target = Math.max(0, positionMs);
    this.lastOutputMs = target;
    this.lastReportMs = null;
    this.lastAdvanceReportAt = now;
    this.stalled = false;
    this.resetBackCandidate();
    this.wantsPlay = playing;
    this.status = playing ? "playing" : "paused";
    this.anchor(target, now, playing);
  }

  /** New track: snap to its start position. */
  reset(positionMs: number, durationMs: number, playing: boolean, now = monotonicNow()) {
    this.durationMs = Math.max(0, durationMs);
    this.seek(positionMs, playing, now);
  }
}
