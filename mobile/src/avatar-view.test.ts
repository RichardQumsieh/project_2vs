import { describe, expect, it } from "vitest";
import { avatarRoomFrame, BODY_TOP, COMPACT_BAND, roomCameraPose, roomShotForFrame, ROOM_SHOT_SPANS, screenYForHeight, FACE_HEIGHT } from "./avatar-framing";
import { createViewStore, easeView, isOffHome, normalizeAngle, rotateView, VIEW_HOME, VIEW_MAX_ZOOM, VIEW_MIN_ZOOM, zoomView } from "./avatar-view-control";

const PHONE = 1080 / 2400;
const open = { top: 0.1, bottom: 0.54 };
// Keyboard up: the room's panel rides on the keyboard and the band shrinks to the top of the screen.
const typing = avatarRoomFrame({ screenHeight: 800, topBarBottom: 70, panelHeight: 520 });

describe("avatar room framing", () => {
  it("is chest-up when the keyboard squeezes the band, mid-thigh up otherwise", () => {
    expect(typing.bottom - typing.top).toBeLessThan(COMPACT_BAND);
    expect(roomShotForFrame(typing)).toBe("bust");
    expect(roomShotForFrame(open)).toBe("three-quarter");
  });

  it("keeps her face inside the band in both states (never a tiny figure)", () => {
    for (const frame of [open, typing]) {
      const pose = roomCameraPose(PHONE, frame);
      const face = screenYForHeight(FACE_HEIGHT, pose);
      const crown = screenYForHeight(BODY_TOP, pose);
      expect(crown).toBeGreaterThanOrEqual(frame.top - 0.001);
      expect(face).toBeGreaterThan(frame.top);
      expect(face).toBeLessThan(frame.bottom);
      const spanBottom = screenYForHeight(ROOM_SHOT_SPANS[pose.shot].bottom, pose);
      expect(spanBottom).toBeLessThanOrEqual(frame.bottom + 0.001);
      // Her head is a real size on screen: at least 7% of the screen height.
      expect(crown - screenYForHeight(1.45, pose)).toBeLessThan(0);
      expect(screenYForHeight(1.45, pose) - crown).toBeGreaterThan(0.07);
    }
  });

  it("the floor never shows inside her band while typing", () => {
    const pose = roomCameraPose(PHONE, typing);
    expect(screenYForHeight(0, pose)).toBeGreaterThan(typing.bottom);
  });

  it("centres the span in the band, so resizing keeps the target on her", () => {
    for (const aspect of [PHONE, 0.5, 0.75]) {
      const pose = roomCameraPose(aspect, typing);
      const span = ROOM_SHOT_SPANS[pose.shot];
      const mid = screenYForHeight((span.top + span.bottom) / 2, pose);
      expect(mid).toBeCloseTo((typing.top + typing.bottom) / 2, 5);
    }
  });

  it("pinch zoom moves the camera but keeps her centred", () => {
    const near = roomCameraPose(PHONE, open, 0.6);
    const home = roomCameraPose(PHONE, open, 1);
    expect(near.distance).toBeLessThan(home.distance);
    const span = ROOM_SHOT_SPANS[home.shot];
    expect(screenYForHeight((span.top + span.bottom) / 2, near)).toBeCloseTo(0.32, 5);
  });

  it("handles a broken aspect", () => {
    expect(Number.isFinite(roomCameraPose(Number.NaN, open).distance)).toBe(true);
  });
});

describe("avatar view control", () => {
  it("one finger turns her around, wrapping at ±180°", () => {
    expect(rotateView(VIEW_HOME, 0, 400).yaw).toBe(0);
    expect(rotateView(VIEW_HOME, 400, 400).yaw).toBeCloseTo(normalizeAngle(-Math.PI * 1.5));
    expect(Math.abs(rotateView(VIEW_HOME, 4000, 400).yaw)).toBeLessThanOrEqual(Math.PI);
    expect(rotateView(VIEW_HOME, 100, 0).yaw).toBeCloseTo(-(100 / 360) * Math.PI * 1.5);
  });

  it("pinch zooms within limits", () => {
    expect(zoomView(VIEW_HOME, 2).zoom).toBe(VIEW_MIN_ZOOM);
    expect(zoomView(VIEW_HOME, 1.25).zoom).toBeCloseTo(0.8);
    expect(zoomView(VIEW_HOME, 0.1).zoom).toBe(VIEW_MAX_ZOOM);
    expect(zoomView(VIEW_HOME, Number.NaN).zoom).toBe(1);
  });

  it("knows when to offer Recenter and eases home the short way round", () => {
    expect(isOffHome(VIEW_HOME)).toBe(false);
    expect(isOffHome({ yaw: 0.5, zoom: 1 })).toBe(true);
    expect(isOffHome({ yaw: 0, zoom: 0.8 })).toBe(true);
    let view = { yaw: 3.0, zoom: 0.6 };
    const across = easeView({ yaw: 3.0, zoom: 1 }, { yaw: -3.0, zoom: 1 }, 0.016);
    expect(across.yaw).toBeGreaterThan(3.0);
    for (let i = 0; i < 200; i += 1) view = easeView(view, VIEW_HOME, 0.016);
    expect(isOffHome(view)).toBe(false);
  });

  it("the shared store clamps, notifies and recenters", () => {
    const store = createViewStore();
    let calls = 0;
    const off = store.subscribe(() => { calls += 1; });
    store.set({ yaw: 7, zoom: 9 });
    expect(store.get().zoom).toBe(VIEW_MAX_ZOOM);
    expect(Math.abs(store.get().yaw)).toBeLessThanOrEqual(Math.PI);
    store.recenter();
    expect(store.get()).toEqual({ yaw: 0, zoom: 1 });
    off();
    store.set({ yaw: 1, zoom: 1 });
    expect(calls).toBe(2);
  });
});
