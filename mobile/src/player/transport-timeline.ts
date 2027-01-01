import { estimatedPositionMs, type PlayerClockSample } from "./player-clock";

/** A difference larger than this is a discontinuity: snap directly to the new position. */
export const TRANSPORT_JUMP_MS = 1500;
/** Routine drift below this keeps the running UI-thread animation untouched. */
export const TRANSPORT_DRIFT_MS = 180;
/** Only beats this close to the current position may trigger a visual pulse. */
export const BEAT_FIRE_WINDOW_MS = 150;
export const SCRUB_PREVIEW_MS = 100;
/** A listener that heard nothing for this long resyncs when playback reports return. */
export const TRANSPORT_RESUME_GAP_MS = 2000;

export function transportRatio(ms: number, durationMs: number): number {
  return durationMs > 0 ? Math.max(0, Math.min(1, ms / durationMs)) : 0;
}

export type TransportDriver = {
  snap: (ratio: number) => void;
  settle: (ratio: number) => void;
  /** Glide from the current bar position to the end. */
  glide: (durationMs: number) => void;
  /** Ease a small drift out, then continue to the end at normal speed. */
  correct: (ratio: number, correctionMs: number, remainingMs: number) => void;
};

type Run = {
  positionMs: number;
  at: number;
  rate: number;
  durationMs: number;
  playing: boolean;
  correction?: { toMs: number; durationMs: number };
};

/**
 * Drives the Studio transport from the playback clock.
 * Seeks and jumps replace the timeline in one step; routine ticks leave a
 * continuous animation running.
 */
export class TransportTimeline {
  private previous: PlayerClockSample | null = null;
  private previousAt = 0;
  private run: Run | null = null;
  private lastLabelMs = 0;
  generation = 0;

  constructor(private readonly driver: TransportDriver, initialLabelMs = 0) {
    this.lastLabelMs = initialLabelMs;
  }

  /** Cancel all work associated with the old timeline (drag start, unmount). */
  invalidate(): void {
    this.generation += 1;
    this.run = null;
    this.previous = null;
  }

  private runningPosition(now: number): number {
    const run = this.run;
    if (!run) return 0;
    if (!run.playing) return run.positionMs;
    const elapsed = Math.max(0, now - run.at);
    const correction = run.correction;
    if (correction) {
      if (elapsed < correction.durationMs) {
        return run.positionMs + (correction.toMs - run.positionMs) * (elapsed / correction.durationMs);
      }
      return Math.min(run.durationMs, correction.toMs + (elapsed - correction.durationMs) * run.rate);
    }
    return Math.min(run.durationMs, run.positionMs + elapsed * run.rate);
  }

  private glideFrom(positionMs: number, durationMs: number, rate: number, now: number): void {
    this.driver.glide(Math.max(1, (durationMs - positionMs) / rate));
    this.run = { positionMs, at: now, rate, durationMs, playing: true };
  }

  update(sample: PlayerClockSample, now: number, fallbackDurationMs = 0): {
    positionMs: number;
    labelMs: number;
    snapped: boolean;
    generation: number;
  } {
    const durationMs = sample.durationMs || fallbackDurationMs;
    const positionMs = Math.max(0, estimatedPositionMs(sample, now));
    const previous = this.previous;
    const elapsed = previous ? Math.max(0, now - this.previousAt) : 0;
    const expected = previous ? estimatedPositionMs(previous, now) : positionMs;
    const rate = sample.rate && sample.rate > 0 ? sample.rate : 1;
    const target = transportRatio(positionMs, durationMs);
    const running = this.run ? this.runningPosition(now) : positionMs;

    const jumped = previous === null
      || sample.seekSeq !== previous.seekSeq
      || Math.abs(durationMs - (previous.durationMs || fallbackDurationMs)) > 500
      || positionMs < expected - 250
      || positionMs - expected > TRANSPORT_JUMP_MS
      || (this.run !== null && sample.playing && Math.abs(positionMs - running) > TRANSPORT_JUMP_MS);

    if (durationMs <= 0) {
      if (jumped || this.run === null) {
        this.generation += 1;
        this.driver.snap(0);
        this.run = { positionMs: 0, at: now, rate: 1, durationMs, playing: false };
      }
    } else if (jumped) {
      this.generation += 1;
      this.driver.snap(target);
      if (sample.playing) this.glideFrom(positionMs, durationMs, rate, now);
      else this.run = { positionMs, at: now, rate: 1, durationMs, playing: false };
    } else if (!sample.playing) {
      if (!this.run || this.run.playing || Math.abs(positionMs - this.run.positionMs) > 40) {
        // Pause or buffering: stop at the current position.
        this.driver.settle(target);
        this.run = { positionMs, at: now, rate: 1, durationMs, playing: false };
      }
    } else if (!this.run || !this.run.playing || elapsed >= TRANSPORT_RESUME_GAP_MS) {
      if (Math.abs(positionMs - running) > 40 || !this.run) this.driver.snap(target);
      const from = !this.run || Math.abs(positionMs - running) > 40 ? positionMs : running;
      this.glideFrom(from, durationMs, rate, now);
    } else if (Math.abs(positionMs - running) > TRANSPORT_DRIFT_MS && !this.correcting(now)) {
      const remainingMs = Math.max(1, (durationMs - positionMs) / rate);
      const ahead = running > positionMs ? running - positionMs : 0;
      const correctionMs = Math.min(remainingMs, Math.max(400, ahead * 2));
      const toMs = Math.min(durationMs, positionMs + correctionMs * rate);
      if (toMs >= durationMs) {
        this.driver.glide(correctionMs);
        this.run = { positionMs: running, at: now, rate, durationMs, playing: true,
          correction: { toMs: durationMs, durationMs: correctionMs } };
      } else {
        this.driver.correct(
          transportRatio(toMs, durationMs),
          correctionMs,
          Math.max(1, (durationMs - toMs) / rate),
        );
        this.run = { positionMs: running, at: now, rate, durationMs, playing: true,
          correction: { toMs, durationMs: correctionMs } };
      }
    }

    const old = this.lastLabelMs;
    const next = Math.round(positionMs);
    if (jumped || !sample.playing || (durationMs > 0 && old >= durationMs - 2500 && next <= 2000)) {
      this.lastLabelMs = next;
    } else {
      this.lastLabelMs = Math.max(old, next);
    }

    this.previous = sample;
    this.previousAt = now;
    return { positionMs, labelMs: this.lastLabelMs, snapped: jumped, generation: this.generation };
  }

  private correcting(now: number): boolean {
    const run = this.run;
    return Boolean(run?.correction && now - run.at < run.correction.durationMs);
  }

  /** Accept a once-per-second UI callback only if it belongs to the current timeline. */
  frame(ms: number, generation: number, sample: PlayerClockSample, now: number): number | null {
    if (generation !== this.generation || !sample.playing) return null;
    const current = estimatedPositionMs(sample, now);
    if (!Number.isFinite(ms) || Math.abs(ms - current) > TRANSPORT_JUMP_MS) return null;
    const durationMs = sample.durationMs;
    const old = this.lastLabelMs;
    if (durationMs > 0 && old >= durationMs - 2500 && ms <= 2000) {
      this.lastLabelMs = ms;
    } else if (ms >= old) {
      this.lastLabelMs = ms;
    }
    return this.lastLabelMs;
  }
}

export function sameTimecode(a: number, b: number): boolean {
  return Math.floor(Math.max(0, a) / 1000) === Math.floor(Math.max(0, b) / 1000);
}

/** Leading and trailing throttle for drag previews. The final seek happens on release. */
export class ScrubThrottle {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastAt = -Infinity;
  private pending: number | null = null;
  private active = false;

  constructor(
    private readonly publish: (ms: number) => void,
    private readonly now: () => number,
    private readonly intervalMs = SCRUB_PREVIEW_MS,
  ) {}

  begin(ms: number): void {
    this.cancel();
    this.active = true;
    this.lastAt = this.now();
    this.publish(ms);
  }

  push(ms: number): void {
    if (!this.active) return;
    const elapsed = this.now() - this.lastAt;
    if (this.timer === null && elapsed >= this.intervalMs) {
      this.lastAt = this.now();
      this.publish(ms);
      return;
    }
    this.pending = ms;
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        const latest = this.pending;
        this.pending = null;
        if (this.active && latest !== null) {
          this.lastAt = this.now();
          this.publish(latest);
        }
      }, Math.max(0, this.intervalMs - elapsed));
    }
  }

  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
    this.active = false;
  }
}
