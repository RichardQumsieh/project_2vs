import { describe, expect, it } from "vitest";
import { isLocalAudioSource, isYoutubeSource, routeCenterTap } from "./center-tap";
import type { PlayerTrack } from "./types";

const sample = (source: PlayerTrack["source"]): PlayerTrack => ({
  id: `${source}-1`,
  source,
  title: source,
  artist: "Studio",
});

describe("center tap routes to the current source", () => {
  it("toggles YouTube, neural, device, import, and iTunes from the same center tap", () => {
    expect(routeCenterTap(null)).toEqual({ command: "none", source: "none", trackId: null });
    expect(routeCenterTap(sample("youtube"))).toEqual({ command: "toggle", source: "youtube", trackId: "youtube-1" });
    expect(routeCenterTap(sample("neural")).source).toBe("neural");
    expect(routeCenterTap(sample("device")).source).toBe("device");
    expect(routeCenterTap(sample("import")).source).toBe("import");
    expect(routeCenterTap(sample("itunes")).source).toBe("itunes");
    expect(isYoutubeSource("youtube")).toBe(true);
    expect(isLocalAudioSource("youtube")).toBe(false);
    expect(isLocalAudioSource("neural")).toBe(true);
  });
});
