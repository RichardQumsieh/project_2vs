import { describe, expect, it } from "vitest";
import {
  CAMERA_LIMITS,
  CAMERA_MOVES,
  CameraDirector,
  clampOffset,
  envelope,
  HOME,
  planShots,
  shotOffset,
  smoother,
  springSettle,
  type CameraMove,
} from "./camera-director";

const DEG = Math.PI / 180;
const moves = CAMERA_MOVES.filter((move) => move !== "hold") as CameraMove[];

describe("camera director easing", () => {
  it("eases with zero velocity at the ends", () => {
    expect(smoother(0)).toBe(0);
    expect(smoother(1)).toBe(1);
    expect(smoother(0.5)).toBeCloseTo(0.5, 6);
    const eps = 1e-4;
    expect((smoother(eps) - smoother(0)) / eps).toBeLessThan(0.01);
    expect((smoother(1) - smoother(1 - eps)) / eps).toBeLessThan(0.01);
    expect(springSettle(0)).toBe(0);
    expect(springSettle(1)).toBeCloseTo(1, 9);
  });

  it("envelopes rise, hold and return to zero", () => {
    expect(envelope(0, 0.3, 0.3)).toBe(0);
    expect(envelope(0.5, 0.3, 0.3)).toBe(1);
    expect(envelope(1, 0.3, 0.3)).toBe(0);
    expect(envelope(0.15, 0.3, 0.3)).toBeCloseTo(0.5, 5);
  });

  it("every move starts and ends exactly at home and stays continuous", () => {
    for (const move of moves) {
      for (const direction of [1, -1] as const) {
        const shot = { move, intensity: 1, direction };
        expect(shotOffset(shot, 0)).toEqual(HOME);
        expect(shotOffset(shot, 1)).toEqual(HOME);
        const near = shotOffset(shot, 0.999);
        expect(Math.abs(near.yaw) + Math.abs(near.roll) + Math.abs(near.orbit) + Math.abs(near.truckX) + Math.abs(near.zoom - 1)).toBeLessThan(0.02);
        // No frame-to-frame jump bigger than a smooth 60 fps step.
        let previous = shotOffset(shot, 0);
        for (let step = 1; step <= 200; step += 1) {
          const next = shotOffset(shot, step / 200);
          expect(Math.abs(next.yaw - previous.yaw)).toBeLessThan(2.5 * DEG);
          expect(Math.abs(next.roll - previous.roll)).toBeLessThan(1 * DEG);
          expect(Math.abs(next.zoom - previous.zoom)).toBeLessThan(0.03);
          previous = next;
        }
      }
    }
  });

  it("clamps roll to 8° and the other axes to their limits", () => {
    const wild = clampOffset({ zoom: 0.1, truckX: 5, yaw: -3, orbit: 3, roll: 1, blur: 7 });
    expect(wild.roll).toBeCloseTo(8 * DEG, 9);
    expect(wild.zoom).toBe(CAMERA_LIMITS.minZoom);
    expect(wild.truckX).toBe(CAMERA_LIMITS.truck);
    expect(wild.yaw).toBe(-CAMERA_LIMITS.yaw);
    expect(wild.orbit).toBe(CAMERA_LIMITS.orbit);
    expect(wild.blur).toBe(1);
    expect(clampOffset({ ...HOME, roll: Number.NaN }).roll).toBe(0);
    for (let t = 0; t <= 1; t += 0.01) {
      expect(Math.abs(shotOffset({ move: "dutch", intensity: 1, direction: -1 }, t).roll)).toBeLessThanOrEqual(8 * DEG + 1e-9);
    }
  });

  it("push-in zooms in, pull-out zooms out, whip pans blur mid-move", () => {
    expect(shotOffset({ move: "push-in", intensity: 1, direction: 1 }, 0.5).zoom).toBeLessThan(0.8);
    expect(shotOffset({ move: "pull-out", intensity: 1, direction: 1 }, 0.5).zoom).toBeGreaterThan(1.1);
    const whip = shotOffset({ move: "whip-pan", intensity: 1, direction: -1 }, 0.36);
    expect(whip.yaw).toBeLessThan(-10 * DEG);
    expect(whip.blur).toBeGreaterThan(0.9);
    expect(shotOffset({ move: "whip-pan", intensity: 1, direction: 1 }, 0.95).blur).toBeLessThan(0.05);
  });
});

describe("camera director schedule", () => {
  it("drops unknown moves, sorts, de-overlaps and caps at six", () => {
    const planned = planShots([
      { move: "orbit", atMs: 500 },
      { move: "push-in", atMs: 0, durationMs: 2000 },
      { move: "barrel-roll", atMs: 10 },
      { move: "hold", atMs: 10 },
    ]);
    expect(planned.map((shot) => shot.move)).toEqual(["push-in", "orbit"]);
    expect(planned[1].atMs).toBeGreaterThanOrEqual(2000);
    const many = planShots(Array.from({ length: 12 }, (_, index) => ({ move: "swipe", atMs: index })));
    expect(many).toHaveLength(6);
    expect(planShots([{ move: "whip-pan", durationMs: 1 }])[0].durationMs).toBeGreaterThanOrEqual(500);
  });

  it("samples shots in time and always returns home", () => {
    const director = new CameraDirector();
    director.play(planShots([{ move: "push-in", atMs: 100, intensity: 1 }]), 1000);
    expect(director.sample(1050)).toEqual(HOME);
    expect(director.sample(1000 + 100 + 1400).zoom).toBeLessThan(0.9);
    expect(director.sample(1000 + 100 + 2800 + 1)).toEqual(HOME);
    expect(director.pending).toBe(false);
  });

  it("stays home with reduce-motion on", () => {
    const director = new CameraDirector({ reduceMotion: true });
    director.play(planShots([{ move: "whip-pan", atMs: 0, intensity: 1 }]), 0);
    for (let t = 0; t < 800; t += 50) expect(director.sample(t)).toEqual(HOME);
  });
});
