import { estimatedPositionMs, type PlayerClockSample } from "./player-clock";
import { BEAT_FIRE_WINDOW_MS, TRANSPORT_JUMP_MS, TRANSPORT_RESUME_GAP_MS } from "./transport-timeline";

type Pending = {
  timer: ReturnType<typeof setTimeout>;
  index: number;
  at: number;
};

/** Schedules only the next visual beat on the media clock. Missed beats are never replayed. */
export class BeatPulseScheduler {
  private sample: PlayerClockSample | null = null;
  private sampleReceivedAt = 0;
  private pending: Pending | null = null;
  private bpm: number;
  private lastFired: number | null = null;

  constructor(
    private readonly fire: () => void,
    private readonly now: () => number,
    bpm: number,
    private readonly onResync: () => void = () => undefined,
  ) {
    this.bpm = bpm;
  }

  private beatMs(): number {
    return 60000 / Math.max(48, this.bpm || 84);
  }

  update(sample: PlayerClockSample, bpm = this.bpm): void {
    const now = this.now();
    const previous = this.sample;
    const position = estimatedPositionMs(sample, now);
    const expected = previous ? estimatedPositionMs(previous, now) : position;
    const discontinuity = previous === null
      || bpm !== this.bpm
      || previous.seekSeq !== sample.seekSeq
      || previous.playing !== sample.playing
      || now - this.sampleReceivedAt >= TRANSPORT_RESUME_GAP_MS
      || position < expected - 250
      || position - expected > TRANSPORT_JUMP_MS;

    this.sample = sample;
    this.sampleReceivedAt = now;
    this.bpm = bpm;

    if (discontinuity) {
      this.clear();
      this.lastFired = null;
      this.onResync();
    }
    if (!sample.playing || sample.started === false) {
      this.clear();
      return;
    }
    this.schedule(now);
  }

  private schedule(now: number): void {
    const sample = this.sample;
    if (!sample || !sample.playing || sample.started === false) return;
    const position = Math.max(0, estimatedPositionMs(sample, now));
    const beatMs = this.beatMs();
    let index = Math.ceil((position - 0.001) / beatMs);
    if (this.lastFired !== null && index <= this.lastFired) index = this.lastFired + 1;
    const beatAt = index * beatMs;
    if (sample.durationMs > 0 && beatAt >= sample.durationMs) {
      this.clear();
      return;
    }
    const rate = sample.rate && sample.rate > 0 ? sample.rate : 1;
    const at = now + Math.max(0, beatAt - position) / rate;
    if (this.pending && this.pending.index === index && Math.abs(this.pending.at - at) <= 80) return;

    this.clear();
    const timer = setTimeout(() => {
      this.pending = null;
      const currentNow = this.now();
      const current = this.sample;
      if (!current || !current.playing) return;
      const currentPosition = estimatedPositionMs(current, currentNow);
      const age = currentPosition - beatAt;
      if (age < -1) {
        // The clock stalled or slowed down. Wait for its next report rather than replaying.
        if (currentNow - this.sampleReceivedAt < TRANSPORT_RESUME_GAP_MS) {
          // Reschedule directly for this beat only if the clock is still advancing.
          this.retry(index, beatAt, currentNow);
        }
        return;
      }
      if (age <= BEAT_FIRE_WINDOW_MS && this.lastFired !== index
          && currentNow - this.sampleReceivedAt < TRANSPORT_RESUME_GAP_MS) {
        this.lastFired = index;
        this.fire();
      } else {
        this.lastFired = Math.max(index, Math.floor(Math.max(0, currentPosition) / this.beatMs()));
      }
      this.schedule(currentNow);
    }, Math.max(0, at - now));
    this.pending = { timer, index, at };
  }

  private retry(index: number, beatAt: number, now: number): void {
    const sample = this.sample;
    if (!sample || !sample.playing) return;
    const position = estimatedPositionMs(sample, now);
    const delay = Math.max(16, beatAt - position);
    const timer = setTimeout(() => {
      this.pending = null;
      const currentNow = this.now();
      const current = this.sample;
      if (!current || !current.playing) return;
      const age = estimatedPositionMs(current, currentNow) - beatAt;
      if (age >= -1 && age <= BEAT_FIRE_WINDOW_MS && this.lastFired !== index
          && currentNow - this.sampleReceivedAt < TRANSPORT_RESUME_GAP_MS) {
        this.lastFired = index;
        this.fire();
      } else {
        this.lastFired = index;
      }
      this.schedule(currentNow);
    }, delay);
    this.pending = { timer, index, at: now + delay };
  }

  private clear(): void {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = null;
  }

  stop(): void {
    this.clear();
    this.sample = null;
    this.lastFired = null;
  }
}
