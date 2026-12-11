import { describe, expect, it } from "vitest";
import { clamp01, formatClock, fractionOf, isAtEnd, nextSpeed, PLAYBACK_SPEEDS, seekFraction, speedLabel, stepSeek, timeAtFraction } from "./media-time";
import { CAPTION_MAX_SCALE, CAPTION_MIN_SCALE, CAPTION_START, captionTransformStyle, clampCaptionCenter, initialCaption, panCaption, pinchCaption, rotateCaption } from "./caption-transform";
import { viewerChrome } from "./viewer-layout";

describe("media time math", () => {
  it("formats clocks", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(5.9)).toBe("0:05");
    expect(formatClock(75)).toBe("1:15");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatClock(-3)).toBe("0:00");
    expect(formatClock(Number.NaN)).toBe("0:00");
  });
  it("cycles speeds 0.5x to 2x and wraps", () => {
    expect(PLAYBACK_SPEEDS[0]).toBe(0.5);
    expect(nextSpeed(1)).toBe(1.25);
    expect(nextSpeed(2)).toBe(0.5);
    expect(nextSpeed(0.5)).toBe(0.75);
    expect(nextSpeed(3)).toBe(0.5);
    expect(speedLabel(0.5)).toBe("0.5×");
    expect(speedLabel(2)).toBe("2×");
  });
  it("maps finger x to an exact second", () => {
    expect(seekFraction(50, 200)).toBe(0.25);
    expect(seekFraction(-10, 200)).toBe(0);
    expect(seekFraction(500, 200)).toBe(1);
    expect(seekFraction(10, 0)).toBe(0);
    expect(timeAtFraction(0.25, 61)).toBe(15.3);
    expect(timeAtFraction(1.5, 30)).toBe(30);
    expect(timeAtFraction(0.5, 0)).toBe(0);
    expect(fractionOf(15, 60)).toBe(0.25);
    expect(fractionOf(90, 60)).toBe(1);
    expect(fractionOf(5, Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0);
  });
  it("skips without leaving the clip and detects the end", () => {
    expect(stepSeek(5, -10, 60)).toBe(0);
    expect(stepSeek(55, 10, 60)).toBe(60);
    expect(stepSeek(20, 10, 60)).toBe(30);
    expect(isAtEnd(59.9, 60)).toBe(true);
    expect(isAtEnd(30, 60)).toBe(false);
    expect(isAtEnd(0, 0)).toBe(false);
  });
});

describe("caption transforms", () => {
  const frame = { width: 300, height: 400 };
  it("drags but never off the photo", () => {
    expect(panCaption(CAPTION_START, 40, -20, frame)).toMatchObject({ x: 40, y: -20 });
    expect(panCaption(CAPTION_START, 1000, 1000, frame)).toMatchObject({ x: 138, y: 188 });
    expect(clampCaptionCenter(-999, 0, frame).x).toBe(-138);
  });
  it("pinches within limits and keeps position", () => {
    const start = { ...CAPTION_START, x: 10, scale: 2 };
    expect(pinchCaption(start, 1.5)).toMatchObject({ scale: 3, x: 10 });
    expect(pinchCaption(start, 100).scale).toBe(CAPTION_MAX_SCALE);
    expect(pinchCaption(start, 0.01).scale).toBe(CAPTION_MIN_SCALE);
    expect(pinchCaption(start, Number.NaN).scale).toBe(2);
  });
  it("rotates and normalises to -pi..pi", () => {
    expect(rotateCaption(CAPTION_START, 0.5).rotation).toBeCloseTo(0.5);
    expect(rotateCaption({ ...CAPTION_START, rotation: 3 }, 1).rotation).toBeCloseTo(4 - 2 * Math.PI);
    expect(rotateCaption(CAPTION_START, -7).rotation).toBeCloseTo(-7 + 2 * Math.PI);
  });
  it("starts in the lower third and builds an RN transform", () => {
    expect(initialCaption(frame)).toEqual({ x: 0, y: 152, scale: 1, rotation: 0 });
    expect(initialCaption({ width: 10, height: 10 }).y).toBe(0);
    expect(captionTransformStyle({ x: 1, y: 2, scale: 3, rotation: 0.5 })).toEqual([{ translateX: 1 }, { translateY: 2 }, { rotate: "0.5rad" }, { scale: 3 }]);
  });
});

describe("full-screen viewer safe area", () => {
  it("clears the notch and status bar", () => {
    expect(viewerChrome({ top: 47, bottom: 34, left: 0, right: 0 }, 0)).toEqual({ paddingTop: 53, paddingBottom: 40, paddingLeft: 8, paddingRight: 8 });
  });
  it("uses the Android status bar height when modal insets are zero", () => {
    expect(viewerChrome({ top: 0, bottom: 0 }, 32).paddingTop).toBe(38);
  });
  it("has sane minimums without any insets", () => {
    expect(viewerChrome(null, null)).toEqual({ paddingTop: 26, paddingBottom: 18, paddingLeft: 8, paddingRight: 8 });
    expect(viewerChrome({ left: 44, right: 44 }).paddingLeft).toBe(44);
  });
});
