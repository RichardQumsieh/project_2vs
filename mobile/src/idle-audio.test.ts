import { describe, expect, it } from "vitest";
import { shouldReleaseIdleAudio, type IdleAudioInputs } from "./idle-audio";
import { callInProgress, setCallActiveFlag } from "./call-activity";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("expo-audio", () => ({ setAudioModeAsync: vi.fn(), setIsAudioActiveAsync: vi.fn() }));
vi.mock("react-native", () => ({ AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) } }));
vi.mock("./neural-audio-player", () => ({ neuralTransport: () => ({ isPlaying: false }) }));
vi.mock("./player/youtube-pip", () => ({ isYoutubePipActive: () => false }));
vi.mock("./player/player-runtime", () => ({ runtimeState: () => ({ queue: { playing: false } }) }));
vi.mock("./player/shared-local-audio", () => ({ sharedLocalAudioState: () => ({ playing: false }) }));
import { vi } from "vitest";

const idle: IdleAudioInputs = { callActive: false, queuePlaying: false, sharedPlaying: false, neuralPlaying: false, youtubePip: false };

describe("idle audio release in the background", () => {
  it("releases only when nothing is playing and no call is running", () => {
    expect(shouldReleaseIdleAudio(idle)).toBe(true);
    expect(shouldReleaseIdleAudio({ ...idle, queuePlaying: true })).toBe(false);
    expect(shouldReleaseIdleAudio({ ...idle, sharedPlaying: true })).toBe(false);
    expect(shouldReleaseIdleAudio({ ...idle, neuralPlaying: true })).toBe(false);
    expect(shouldReleaseIdleAudio({ ...idle, callActive: true })).toBe(false);
    expect(shouldReleaseIdleAudio({ ...idle, youtubePip: true })).toBe(false);
  });

  it("tracks whether a call is in progress", () => {
    setCallActiveFlag(true);
    expect(callInProgress()).toBe(true);
    setCallActiveFlag(false);
    expect(callInProgress()).toBe(false);
  });

  it("does not mount the retired ambient WebView host", () => {
    const app = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");
    expect(app).not.toContain("AmbientHost");
    expect(app).toContain("bindIdleAudioRelease");
  });
});
