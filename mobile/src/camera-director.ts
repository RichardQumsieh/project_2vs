/**
 * Cinematic camera moves for the Avatar Room. Every shot is an envelope that
 * starts and ends at the home framing from avatar-framing.ts, so whatever the
 * model asks for, she always settles back with her face above the panel.
 *
 * Pure maths (no three.js), cheap enough to sample every frame at 60 fps.
 */

export const CAMERA_MOVES = ["hold", "push-in", "pull-out", "dolly", "dutch", "orbit", "whip-pan", "swipe"] as const;
export type CameraMove = (typeof CAMERA_MOVES)[number];

export type CameraShot = {
  move: CameraMove;
  /** ms after the reply starts. */
  atMs: number;
  intensity: number;
  durationMs: number;
  /** +1 right / clockwise, -1 left / counter-clockwise. */
  direction: 1 | -1;
};

/** Offset from the home framing. All zero (zoom 1) is exactly home. */
export type CameraOffset = {
  /** Distance multiplier: < 1 pushes in, > 1 pulls out. */
  zoom: number;
  /** Sideways camera travel in metres (dolly / swipe). */
  truckX: number;
  /** Camera pan in radians (whip pan). */
  yaw: number;
  /** Orbit around her in radians. */
  orbit: number;
  /** Dutch tilt in radians. */
  roll: number;
  /** 0..1 motion-blur feel for the overlay during fast moves. */
  blur: number;
};

export const HOME: Readonly<CameraOffset> = Object.freeze({ zoom: 1, truckX: 0, yaw: 0, orbit: 0, roll: 0, blur: 0 });

const DEG = Math.PI / 180;
/** Hard limits: restrained, never nauseating. */
export const CAMERA_LIMITS = {
  minZoom: 0.74,
  maxZoom: 1.18,
  truck: 0.22,
  yaw: 16 * DEG,
  orbit: 14 * DEG,
  roll: 8 * DEG,
} as const;

export const DEFAULT_DURATION: Record<CameraMove, number> = {
  hold: 1200,
  "push-in": 2800,
  "pull-out": 2400,
  dolly: 3000,
  dutch: 2600,
  orbit: 3400,
  "whip-pan": 720,
  swipe: 640,
};

const MIN_DURATION: Record<CameraMove, number> = {
  hold: 300,
  "push-in": 1400,
  "pull-out": 1400,
  dolly: 1600,
  dutch: 1400,
  orbit: 1800,
  "whip-pan": 520,
  swipe: 480,
};

export function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min <= 0 && max >= 0 ? 0 : min;
  return Math.min(max, Math.max(min, value));
}

/** Smootherstep: zero velocity and acceleration at both ends. */
export function smoother(t: number) {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

export function easeInCubic(t: number) {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

/** Critically damped settle, like a spring that does not bounce. */
export function springSettle(t: number) {
  const x = clamp(t, 0, 1);
  const w = 7;
  const raw = (v: number) => 1 - (1 + w * v) * Math.exp(-w * v);
  return raw(x) / raw(1);
}

/** Rise over `attack`, hold, fall over `release` (fractions of the shot). */
export function envelope(t: number, attack: number, release: number) {
  if (t <= 0 || t >= 1) return 0;
  if (t < attack) return smoother(t / attack);
  if (t > 1 - release) return smoother((1 - t) / release);
  return 1;
}

export function clampOffset(offset: CameraOffset): CameraOffset {
  return {
    zoom: clamp(offset.zoom, CAMERA_LIMITS.minZoom, CAMERA_LIMITS.maxZoom),
    truckX: clamp(offset.truckX, -CAMERA_LIMITS.truck, CAMERA_LIMITS.truck),
    yaw: clamp(offset.yaw, -CAMERA_LIMITS.yaw, CAMERA_LIMITS.yaw),
    orbit: clamp(offset.orbit, -CAMERA_LIMITS.orbit, CAMERA_LIMITS.orbit),
    roll: clamp(offset.roll, -CAMERA_LIMITS.roll, CAMERA_LIMITS.roll),
    blur: clamp(offset.blur, 0, 1),
  };
}

/** A fast out-and-back: quick ease-in away, sprung settle home. Peak at `peak`. */
function outAndBack(t: number, peak: number) {
  if (t <= 0 || t >= 1) return 0;
  if (t < peak) return easeInCubic(t / peak) * 0.35 + smoother(t / peak) * 0.65;
  return 1 - springSettle((t - peak) / (1 - peak));
}

function bell(t: number, centre: number, width: number) {
  const x = (t - centre) / width;
  return Math.exp(-x * x);
}

/** The offset a single shot contributes at progress t (0..1). */
export function shotOffset(shot: Pick<CameraShot, "move" | "intensity" | "direction">, t: number): CameraOffset {
  const i = clamp(shot.intensity, 0, 1);
  const dir = shot.direction;
  if (t <= 0 || t >= 1) return { ...HOME };
  switch (shot.move) {
    case "push-in":
      return { ...HOME, zoom: 1 - 0.24 * i * envelope(t, 0.38, 0.3) };
    case "pull-out":
      return { ...HOME, zoom: 1 + 0.16 * i * envelope(t, 0.34, 0.32) };
    case "dolly": {
      const e = envelope(t, 0.42, 0.36);
      return { ...HOME, truckX: dir * 0.18 * i * e, zoom: 1 - 0.05 * i * e };
    }
    case "dutch":
      return { ...HOME, roll: dir * CAMERA_LIMITS.roll * i * envelope(t, 0.3, 0.34) };
    case "orbit": {
      // A slow arc out to one side and back through home, never a full spin.
      const swing = Math.sin(t * Math.PI) * smoother(t * 2) * smoother((1 - t) * 2);
      return { ...HOME, orbit: dir * CAMERA_LIMITS.orbit * i * swing };
    }
    case "whip-pan": {
      const a = outAndBack(t, 0.36);
      return { ...HOME, yaw: dir * CAMERA_LIMITS.yaw * (0.55 + 0.45 * i) * a, blur: (0.5 + 0.5 * i) * bell(t, 0.36, 0.16) };
    }
    case "swipe": {
      const a = outAndBack(t, 0.4);
      return { ...HOME, truckX: dir * CAMERA_LIMITS.truck * (0.6 + 0.4 * i) * a, blur: (0.4 + 0.5 * i) * bell(t, 0.4, 0.18) };
    }
    default:
      return { ...HOME };
  }
}

export type ShotRequest = { move: string; atMs?: number; intensity?: number; durationMs?: number; direction?: number };

/** Validates, sorts and de-overlaps shots: one move at a time, at most six. */
export function planShots(requests: readonly ShotRequest[], horizonMs = 60_000): CameraShot[] {
  const shots = requests
    .filter((request) => (CAMERA_MOVES as readonly string[]).includes(request.move) && request.move !== "hold")
    .map((request) => {
      const move = request.move as CameraMove;
      return {
        move,
        atMs: clamp(request.atMs ?? 0, 0, horizonMs),
        intensity: clamp(request.intensity ?? 0.6, 0, 1),
        durationMs: clamp(request.durationMs ?? DEFAULT_DURATION[move], MIN_DURATION[move], 6000),
        direction: (request.direction ?? 1) < 0 ? -1 as const : 1 as const,
      };
    })
    .sort((a, b) => a.atMs - b.atMs);
  const planned: CameraShot[] = [];
  let free = 0;
  for (const shot of shots) {
    const atMs = Math.max(shot.atMs, free);
    if (atMs > horizonMs) break;
    planned.push({ ...shot, atMs });
    // Let her settle on the home framing for a beat between moves.
    free = atMs + shot.durationMs + 350;
    if (planned.length >= 6) break;
  }
  return planned;
}

/** Plays planned shots against a wall clock. Reduce-motion keeps the camera home. */
export class CameraDirector {
  private shots: CameraShot[] = [];
  private startMs = 0;
  reduceMotion: boolean;

  constructor(options: { reduceMotion?: boolean } = {}) {
    this.reduceMotion = Boolean(options.reduceMotion);
  }

  play(shots: readonly CameraShot[], startMs: number) {
    this.shots = [...shots];
    this.startMs = startMs;
  }

  clear() {
    this.shots = [];
  }

  /** Re-anchors the schedule when the speech clock shifts. */
  shift(startMs: number) {
    this.startMs = startMs;
  }

  get pending() {
    return this.shots.length > 0;
  }

  sample(nowMs: number): CameraOffset {
    if (this.reduceMotion || this.shots.length === 0) return { ...HOME };
    const local = nowMs - this.startMs;
    for (const shot of this.shots) {
      if (local < shot.atMs) break;
      const t = (local - shot.atMs) / shot.durationMs;
      if (t < 1) return clampOffset(shotOffset(shot, t));
    }
    const last = this.shots[this.shots.length - 1];
    if (local > last.atMs + last.durationMs) this.shots = [];
    return { ...HOME };
  }
}
