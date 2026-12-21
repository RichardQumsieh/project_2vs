import { describe, expect, it } from "vitest";
import { coverFrame, photoPoint, photoRect, ROOM_FOCALS } from "./room-cover";

describe("room photo cover mapping", () => {
  it("crops the sides of a 9:16 plate on a taller phone", () => {
    const frame = coverFrame(360, 800);
    expect(frame.drawnH).toBe(800);
    expect(frame.drawnW).toBeCloseTo(450);
    expect(frame.offsetX).toBeCloseTo(-45);
    expect(frame.offsetY).toBe(0);
    expect(photoPoint(frame, 0.5, 0.5)).toEqual({ x: 180, y: 400 });
  });

  it("crops the top and bottom of a 9:16 plate on a wider view", () => {
    const frame = coverFrame(800, 800);
    expect(frame.drawnW).toBe(800);
    expect(frame.drawnH).toBeCloseTo(800 / (720 / 1280));
    expect(frame.offsetX).toBe(0);
    expect(frame.offsetY).toBeLessThan(0);
  });

  it("keeps hearth, loft, lounge, and observatory focals on the plates", () => {
    const frame = coverFrame(390, 844);
    const fire = photoPoint(frame, ROOM_FOCALS.fireplace.fire.x, ROOM_FOCALS.fireplace.fire.y);
    const mug = photoPoint(frame, ROOM_FOCALS.fireplace.mug.x, ROOM_FOCALS.fireplace.mug.y);
    const glass = photoRect(frame, ROOM_FOCALS.loft.glass);
    const cup = photoPoint(frame, ROOM_FOCALS.lounge.cup.x, ROOM_FOCALS.lounge.cup.y);
    const lantern = photoPoint(frame, ROOM_FOCALS.observatory.lantern.x, ROOM_FOCALS.observatory.lantern.y);
    expect(fire.y).toBeGreaterThan(mug.y - 280);
    expect(mug.x).toBeGreaterThan(fire.x);
    expect(glass.width).toBeGreaterThan(frame.drawnW * 0.5);
    expect(cup.y).toBeGreaterThan(frame.drawnH * 0.6);
    expect(lantern.x).toBeGreaterThan(frame.drawnW * 0.8);
  });
});
