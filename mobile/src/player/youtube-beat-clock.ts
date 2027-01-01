/**
 * YouTube beat clock: a read-only follower of the YouTube IFrame player.
 *
 * YouTube is the master. This clock only reads the time and state YouTube
 * reports (getCurrentTime on its ~400ms ticks and onStateChange) and turns them
 * into the displayed beat-sync time:
 *
 * - PLAYING: the display is anchored on YouTube's reported time and glides
 *   forward between reports, never past the duration and never further than a
 *   short horizon, so a silent stall cannot run the number ahead.
 * - BUFFERING (3), PAUSED (2), CUED (5), UNSTARTED (-1), ENDED (0): frozen at
 *   YouTube's real reported time.
 * - Coming back to PLAYING re-anchors on YouTube's reported time.
 * - A report that lands behind the last accepted YouTube time is treated as a
 *   stale sample and ignored, unless later reports confirm the new position
 *   (a real scrub inside YouTube) or it is a loop/replay wrap back to the start.
 * - If reports stop arriving while playing, the clock freezes at the last time
 *   YouTube reported.
 *
 * Nothing here talks to the player, so it can never pause, seek or reload it.
 */

export type YoutubeMasterStatus = "playing" | "paused" | "buffering" | "cued";

export type YoutubeClockSnapshot = {
  positionMs: number;
  durationMs: number;
  advancing: boolean;
  at: number;
  seekSeq: number;
  started: boolean;
};

export type YoutubeBeatClockOptions = {
  /** Longest the display may glide past the last report while playing. */
  horizonMs?: number;
  /** No report for this long while playing: freeze at the last reported time. */
  silenceMs?: number;
  /** A backwards report larger than this is a stale sample until confirmed. */
  staleBackMs?: number;
  /** Consecutive reports near the new position that confirm a real backwards move. */
  confirmReports?: number;
  backwardJumpMs?: number;
};

const DEFAULTS: Required<YoutubeBeatClockOptions> = {
  horizonMs: 1500,
  silenceMs: 1600,
  staleBackMs: 1500,
  confirmReports: 3,
  backwardJumpMs: 1500,
};

/** Map a YouTube IFrame state to the clock status. */
export function youtubeClockStatus(state: number | undefined, playing: boolean | null, previousPlaying: boolean): YoutubeMasterStatus {
  if (state === 3) return "buffering";
  if (state === 5 || state === -1) return "cued";
  if (state === 2 || state === 0) return "paused";
  if (state === 1) return "playing";
  const effective = playing === null ? previousPlaying : playing;
  return effective ? "playing" : "paused";
}

export class YoutubeBeatClock {
  private readonly opts: Required<YoutubeBeatClockOptions>;
  private positionMs = 0;
  private durationMs = 0;
  private advancing = false;
  private at = 0;
  private seekSeq = 0;
  private started = false;
  private status: YoutubeMasterStatus = "paused";
  /** Last time YouTube reported that we accepted as real. */
  private lastAcceptedMs: number | null = null;
  private lastReportAt = 0;
  private backCandidate: { lastMs: number; count: number } | null = null;
  private silent = false;

  constructor(options: YoutubeBeatClockOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  get silenceMs() {
    return this.opts.silenceMs;
  }

  snapshot(): YoutubeClockSnapshot {
    return {
      positionMs: this.positionMs,
      durationMs: this.durationMs,
      advancing: this.advancing,
      at: this.at,
      seekSeq: this.seekSeq,
      started: this.started,
    };
  }

  masterStatus() {
    return this.status;
  }

  private clamp(value: number) {
    const v = Math.max(0, value);
    return this.durationMs > 0 ? Math.min(this.durationMs, v) : v;
  }

  /** Displayed position at `now`. */
  position(now: number) {
    if (!this.advancing || !this.started) return this.positionMs;
    const elapsed = Math.min(Math.max(0, now - this.at), this.opts.horizonMs);
    return this.clamp(this.positionMs + elapsed);
  }

  private anchor(positionMs: number, now: number, advancing: boolean) {
    this.positionMs = this.clamp(positionMs);
    this.at = now;
    this.advancing = advancing;
    this.started = true;
  }

  private isWrapToStart(reported: number) {
    const from = this.lastAcceptedMs;
    if (from === null || !(this.durationMs > 0)) return false;
    return from >= this.durationMs - 2500 && reported <= 2000;
  }

  /**
   * Decide whether a backwards report is real. Returns true when it should be followed.
   */
  private acceptBackwards(reported: number): boolean {
    if (this.isWrapToStart(reported)) {
      this.backCandidate = null;
      return true;
    }
    const candidate = this.backCandidate;
    if (candidate && reported >= candidate.lastMs - 350 && reported <= candidate.lastMs + 1500) {
      candidate.lastMs = reported;
      candidate.count += 1;
      if (candidate.count >= this.opts.confirmReports) {
        this.backCandidate = null;
        return true;
      }
      return false;
    }
    this.backCandidate = { lastMs: reported, count: 1 };
    return false;
  }

  report(reportMs: number, durationMs: number, status: YoutubeMasterStatus, now: number) {
    if (durationMs > 0) this.durationMs = durationMs;
    const reported = Number.isFinite(reportMs) ? this.clamp(reportMs) : (this.lastAcceptedMs ?? this.positionMs);
    const shown = this.position(now);
    const previousStatus = this.status;
    this.status = status;
    const gapMs = now - this.lastReportAt;
    this.lastReportAt = now;
    this.silent = false;

    const backwards = this.lastAcceptedMs !== null && reported < this.lastAcceptedMs - this.opts.staleBackMs;
    let accepted = reported;
    let snapped = false;
    let stale = false;
    if (backwards) {
      if (this.acceptBackwards(reported)) {
        snapped = true;
      } else {
        // Stale sample: keep the display exactly where it is now (the glided
        // position), never snapping back to the last accepted report.
        stale = true;
      }
    } else {
      this.backCandidate = null;
    }
    if (!backwards || snapped) this.lastAcceptedMs = reported;

    if (stale) {
      const hold = Math.max(shown, this.positionMs);
      if (status !== "playing") {
        this.anchor(hold, now, false);
      } else {
        // Keep gliding forward from the current display.
        this.anchor(hold, now, true);
      }
      return;
    }

    if (status !== "playing") {
      // Frozen at YouTube's real time.
      if (Math.abs(accepted - shown) > 40 && accepted < shown) snapped = true;
      if (accepted - shown > this.opts.backwardJumpMs) snapped = true;
      if (snapped) this.seekSeq += 1;
      this.anchor(accepted, now, false);
      return;
    }

    const resumed = previousStatus !== "playing" || !this.advancing;
    if (snapped || (resumed && accepted < shown - 40) || accepted > shown + this.opts.backwardJumpMs) {
      this.seekSeq += 1;
    } else if (this.started && gapMs >= 2000 && Math.abs(accepted - shown) > 250) {
      // A long gap between reports (app resume or a delayed bridge) starts a new timeline.
      this.seekSeq += 1;
      snapped = true;
    }

    if (resumed && !snapped && accepted >= shown - 40 && accepted < shown) {
      // Slightly behind the glide: keep the display monotonic, YouTube catches up within a tick.
      this.anchor(shown, now, true);
      return;
    }
    // Re-anchor on YouTube's real time.
    this.anchor(accepted, now, true);
  }

  /**
   * Called periodically. If YouTube stopped sending reports while playing,
   * freeze at the last time it reported. Returns true when the clock changed.
   */
  checkSilence(now: number): boolean {
    if (!this.advancing || this.silent) return false;
    if (now - this.lastReportAt < this.opts.silenceMs) return false;
    this.silent = true;
    const real = this.lastAcceptedMs ?? this.positionMs;
    this.anchor(real, now, false);
    return true;
  }

  /** Explicit user seek from the app scrubber. */
  seek(positionMs: number, playing: boolean, now: number) {
    this.seekSeq += 1;
    const target = Math.max(0, positionMs);
    this.lastAcceptedMs = null;
    this.backCandidate = null;
    this.lastReportAt = now;
    this.silent = false;
    this.status = playing ? "playing" : "paused";
    this.anchor(target, now, playing);
  }

  reset(positionMs: number, durationMs: number, playing: boolean, now: number) {
    this.durationMs = Math.max(0, durationMs);
    this.seek(positionMs, playing, now);
  }
}
