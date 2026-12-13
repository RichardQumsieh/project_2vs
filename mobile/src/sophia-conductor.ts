/**
 * One clock for one spoken reply. The conductor owns the speech timeline, the
 * gesture beats and the camera shots, and answers "what is happening right now"
 * for the 3D stage (every frame) and the reply text (every word).
 *
 * Pure TypeScript with injected time, so it is unit tested without React.
 */
import { CameraDirector, HOME, type CameraOffset, type CameraShot } from "./camera-director";
import type { MotionBeat } from "./avatar-motion";
import {
  autoCameraCues,
  autoGestureTrack,
  scheduleCamera,
  scheduleGestures,
  type CameraCue,
  type GestureBeat,
  type GestureCue,
} from "./sophia-performance";
import { estimateTimeline, SpeechClock, type SpeechTimeline } from "./speech-timing";

export type PerformanceInput = {
  text: string;
  emotion?: string;
  gestures?: readonly GestureCue[];
  camera?: readonly CameraCue[];
  rate?: number;
};

export type PerformancePlan = {
  id: number;
  timeline: SpeechTimeline;
  beats: GestureBeat[];
  shots: CameraShot[];
  /** True when the gesture track / camera came from the model rather than the automatic picks. */
  authored: { gestures: boolean; camera: boolean };
};

export type LiveSample = {
  speaking: boolean;
  amplitude: number;
  emphasis: number;
  beats: MotionBeat[];
  camera: CameraOffset;
  wordIndex: number;
};

const IDLE: LiveSample = Object.freeze({ speaking: false, amplitude: 0, emphasis: 0, beats: [], camera: HOME, wordIndex: -1 }) as LiveSample;

export class SophiaConductor {
  private clock: SpeechClock | null = null;
  private plan: PerformancePlan | null = null;
  private nextId = 1;
  private listeners = new Set<() => void>();
  private liveLevel = 0;
  private liveLevelAt = -Infinity;
  readonly camera = new CameraDirector();

  get reduceMotion() {
    return this.camera.reduceMotion;
  }

  set reduceMotion(value: boolean) {
    this.camera.reduceMotion = value;
  }

  /** The reply currently being performed, if any. */
  get current(): PerformancePlan | null {
    return this.plan;
  }

  begin(input: PerformanceInput, nowMs: number): PerformancePlan {
    const timeline = estimateTimeline(input.text, input.rate ?? 1);
    const emotion = input.emotion ?? "neutral";
    const authoredGestures = (input.gestures?.length ?? 0) > 0;
    const gestureCues = authoredGestures ? [...input.gestures!] : autoGestureTrack(timeline, emotion);
    const authoredCamera = (input.camera?.length ?? 0) > 0;
    const cameraCues = authoredCamera ? [...input.camera!] : autoCameraCues(timeline, emotion, gestureCues);
    const plan: PerformancePlan = {
      id: this.nextId++,
      timeline,
      beats: scheduleGestures(gestureCues, timeline),
      shots: scheduleCamera(cameraCues, timeline),
      authored: { gestures: authoredGestures, camera: authoredCamera },
    };
    this.plan = plan;
    this.clock = new SpeechClock(timeline, nowMs);
    this.liveLevelAt = -Infinity;
    this.camera.play(plan.shots, 0);
    this.emit();
    return plan;
  }

  /** Audio really started: line the clock up if no word has been reported yet. */
  audioStarted(nowMs: number) {
    if (this.clock && !this.clock.synced && this.clock.elapsed(nowMs) < 1500) this.clock.restart(nowMs);
  }

  /** Real loudness of the playing audio (0..1). Drives the mouth while fresh. */
  level(value: number, nowMs: number) {
    if (!this.clock || this.clock.finished) return;
    this.liveLevel = Math.max(0, Math.min(1, value));
    this.liveLevelAt = nowMs;
  }

  boundary(charIndex: number, nowMs: number) {
    this.clock?.boundary(charIndex, nowMs);
  }

  /** The words are done (engine finished, or the user interrupted). Shots and beats settle home. */
  finish(nowMs: number) {
    if (!this.clock || this.clock.finished) return;
    this.clock.finish(nowMs);
    this.emit();
  }

  /** Drop everything immediately (leaving the room, a new message). */
  stop() {
    if (!this.plan) return;
    this.plan = null;
    this.clock = null;
    this.camera.clear();
    this.emit();
  }

  isSpeaking(nowMs: number) {
    return Boolean(this.clock?.speaking(nowMs));
  }

  wordIndex(nowMs: number) {
    return this.clock ? this.clock.wordIndex(nowMs) : -1;
  }

  sample(nowMs: number): LiveSample {
    const clock = this.clock;
    const plan = this.plan;
    if (!clock || !plan) return IDLE;
    const elapsed = clock.elapsed(nowMs);
    const speaking = clock.speaking(nowMs);
    const beats: MotionBeat[] = [];
    for (const beat of plan.beats) {
      if (elapsed < beat.startMs) break;
      const phase = (elapsed - beat.startMs) / beat.durationMs;
      if (phase < 1) beats.push({ gesture: beat.gesture, phase, intensity: beat.intensity, count: beat.count });
    }
    const camera = this.camera.sample(elapsed);
    const settled = !speaking && beats.length === 0 && !this.camera.pending;
    if (settled && clock.finished === false && elapsed > plan.timeline.totalMs + 2000) {
      // Silent (muted or boundary-less) performance ran out: mark it done.
      clock.finish(nowMs);
      this.emit();
    }
    return {
      speaking,
      amplitude: speaking && nowMs - this.liveLevelAt < 250 ? this.liveLevel : clock.amplitude(nowMs),
      emphasis: clock.emphasis(nowMs),
      beats,
      camera,
      wordIndex: clock.wordIndex(nowMs),
    };
  }

  /** Called on begin / finish / stop, not every frame. */
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}

/** One conductor per app: the stage and the room share it. */
export const sophiaConductor = new SophiaConductor();
