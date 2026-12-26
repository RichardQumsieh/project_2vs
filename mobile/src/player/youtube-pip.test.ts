import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  DeviceEventEmitter: { addListener: vi.fn(() => ({ remove: vi.fn() })) },
  NativeModules: {},
}));

vi.mock("../call-native", () => ({
  configureMediaPictureInPicture: vi.fn(),
  subscribeCallEvents: vi.fn(() => () => undefined),
}));

vi.mock("./player-runtime", () => ({
  registerExternalPlayerHooks: vi.fn(),
}));

import { shouldEnableYoutubePip, shouldKeepYoutubeOnBackground } from "./youtube-pip";

describe("youtube-pip policy", () => {
  it("enables square PiP only on Android when YouTube is visibly playing and no call is active", () => {
    expect(
      shouldEnableYoutubePip({ platform: "android", youtubePlaying: true, miniVideoHidden: false, callActive: false }),
    ).toBe(true);
    expect(
      shouldEnableYoutubePip({ platform: "ios", youtubePlaying: true, miniVideoHidden: false, callActive: false }),
    ).toBe(false);
    expect(
      shouldEnableYoutubePip({ platform: "android", youtubePlaying: false, miniVideoHidden: false, callActive: false }),
    ).toBe(false);
    expect(
      shouldEnableYoutubePip({ platform: "android", youtubePlaying: true, miniVideoHidden: true, callActive: false }),
    ).toBe(false);
    expect(
      shouldEnableYoutubePip({ platform: "android", youtubePlaying: true, miniVideoHidden: false, callActive: true }),
    ).toBe(false);
  });

  it("never keeps YouTube playing in background on iOS or without Android PiP", () => {
    expect(shouldKeepYoutubeOnBackground({ platform: "ios", mediaPipActive: true, mediaPipArmed: true })).toBe(false);
    expect(shouldKeepYoutubeOnBackground({ platform: "android", mediaPipActive: false, mediaPipArmed: false })).toBe(false);
    expect(shouldKeepYoutubeOnBackground({ platform: "android", mediaPipActive: true, mediaPipArmed: false })).toBe(true);
    expect(shouldKeepYoutubeOnBackground({ platform: "android", mediaPipActive: false, mediaPipArmed: true })).toBe(true);
  });
});
