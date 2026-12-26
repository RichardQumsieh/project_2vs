import { describe, expect, it } from "vitest";
import { shouldResumeAfterSeek, videoControlsBottom } from "./video-controls-layout";

describe("shouldResumeAfterSeek", () => {
  it("resumes when the video was playing", () => {
    expect(shouldResumeAfterSeek({ wasPlaying: true, ended: false, target: 12, duration: 60 })).toBe(true);
  });
  it("starts again when seeking back from the end", () => {
    expect(shouldResumeAfterSeek({ wasPlaying: false, ended: true, target: 0, duration: 60 })).toBe(true);
  });
  it("leaves a paused video paused", () => {
    expect(shouldResumeAfterSeek({ wasPlaying: false, ended: false, target: 30, duration: 60 })).toBe(false);
  });
  it("does not restart when the seek lands on the end", () => {
    expect(shouldResumeAfterSeek({ wasPlaying: true, ended: false, target: 60, duration: 60 })).toBe(false);
  });
});

describe("videoControlsBottom", () => {
  it("sits above the measured bottom action bar", () => {
    expect(videoControlsBottom({ bottomBarVisible: true, bottomBarHeight: 84, bottomInset: 24 })).toBe(96);
  });
  it("falls back to the navigation inset when the bar is hidden or not measured yet", () => {
    expect(videoControlsBottom({ bottomBarVisible: false, bottomBarHeight: 84, bottomInset: 24 })).toBe(44);
    expect(videoControlsBottom({ bottomBarVisible: true, bottomBarHeight: 0, bottomInset: 0 })).toBe(20);
  });
});
