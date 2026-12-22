import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyYoutubeError,
  classifyYoutubeNavigation,
  resumeSecondsOnReload,
  shouldAcceptYoutubeEnded,
  youtubeStateToPlaying,
} from "./youtube-state";

const root = join(__dirname, "..");
const read = (name: string) => readFileSync(join(root, name), "utf8");

describe("YouTube error classification, state mapping, end guard, and external routing", () => {
  it("classifies only 101/150/152/153 as embed_blocked and treats 5/2 as transient", () => {
    for (const code of [101, 150, 152, 153]) {
      expect(classifyYoutubeError(code)).toBe("embed_blocked");
    }
    expect(classifyYoutubeError(5)).toBe("transient");
    expect(classifyYoutubeError(2)).toBe("transient");
    expect(classifyYoutubeError(100)).toBe("not_found");
  });

  it("never flips playing to false during buffering, unstarted, or cued states", () => {
    expect(youtubeStateToPlaying(1)).toBe(true);
    expect(youtubeStateToPlaying(2)).toBe(false);
    expect(youtubeStateToPlaying(0)).toBe(false);
    expect(youtubeStateToPlaying(3)).toBeNull();
    expect(youtubeStateToPlaying(-1)).toBeNull();
    expect(youtubeStateToPlaying(5)).toBeNull();
    expect(youtubeStateToPlaying(undefined)).toBeNull();
  });

  it("rejects spurious mid-song ended events and accepts genuine end-of-track", () => {
    expect(shouldAcceptYoutubeEnded(35, 210)).toBe(false);
    expect(shouldAcceptYoutubeEnded(48, 180)).toBe(false);
    expect(shouldAcceptYoutubeEnded(206, 210)).toBe(true);
    expect(shouldAcceptYoutubeEnded(210, 210)).toBe(true);
    expect(shouldAcceptYoutubeEnded(8, 8)).toBe(true);
    expect(shouldAcceptYoutubeEnded(0, 0)).toBe(true);
  });

  it("computes resume position on transient reload so playback never restarts from 0 mid-song", () => {
    expect(resumeSecondsOnReload(0.5, 200)).toBeNull();
    expect(resumeSecondsOnReload(42.8, 200)).toBe(42);
    expect(resumeSecondsOnReload(199, 200)).toBeNull();
  });

  it("keeps /yt-player and /embed/ inside WebView while routing YouTube watch/sign-in/logo taps externally", () => {
    const api = "https://api.sophia-build.com";
    expect(classifyYoutubeNavigation("https://api.sophia-build.com/yt-player?v=dQw4w9WgXcQ", api)).toBe("allow");
    expect(classifyYoutubeNavigation("https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1", api)).toBe("allow");
    expect(classifyYoutubeNavigation("https://www.youtube.com/iframe_api", api)).toBe("allow");
    expect(classifyYoutubeNavigation("https://www.youtube.com/watch?v=dQw4w9WgXcQ", api)).toBe("external");
    expect(classifyYoutubeNavigation("https://m.youtube.com/watch?v=dQw4w9WgXcQ", api)).toBe("external");
    expect(classifyYoutubeNavigation("https://youtu.be/dQw4w9WgXcQ", api)).toBe("external");
    expect(classifyYoutubeNavigation("vnd.youtube://dQw4w9WgXcQ", api)).toBe("external");
    expect(classifyYoutubeNavigation("https://accounts.google.com/ServiceLogin?service=youtube", api)).toBe("external");
  });
});

describe("Build 68 & 69 player sync, persistence, controls, and external link guards", () => {
  it("mounts only one global CozyStudio and never stops playback on open", () => {
    const pulsePresence = read("pulse-presence.tsx");
    const studio = read("cozy-studio.tsx");
    const runtime = read("player/player-runtime.ts");
    const quickBar = read("music-quick-bar.tsx");

    expect(pulsePresence).not.toContain("<CozyStudio");
    expect(studio).not.toContain("<Modal");
    expect(studio).toContain("youtubeRef.current?.play()");
    expect(studio).toContain("youtubeRef.current?.pause()");
    expect(studio).toContain('onPress={() => setFlow("now")}');
    expect(studio).not.toContain("restoreStudioSession");
    expect(runtime).toContain("handleYoutubeError");
    expect(runtime).toContain("retryCurrentPlayback");
    expect(quickBar).toContain("onPlayerRuntime");
  });

  it("includes fullscreen, captions, speed controls, memoized source, and external link interception", () => {
    const yt = read("youtube-embed-player.tsx");
    const studio = read("cozy-studio.tsx");

    expect(yt).toContain("useMemo");
    expect(yt).toContain("allowsFullscreenVideo");
    expect(yt).toContain("onShouldStartLoadWithRequest");
    expect(yt).toContain("onOpenWindow");
    expect(yt).toContain("Linking.openURL");
    expect(yt).toContain("shouldAcceptYoutubeEnded");
    expect(yt).toContain("resumeSecondsOnReload");
    expect(yt).toContain("if (!ready.current) scheduleTransientRetry(5)");
    expect(studio).toContain("setRate");
    expect(studio).toContain("setCaptions");
    expect(studio).toContain("ytFullscreen");
    expect(studio).toContain("onExternalOpen");
  });

  it("keeps library category tabs compact and exposes Add to queue / Play next across tabs", () => {
    const library = read("studio-library-flow.tsx");
    const queue = read("studio-queue-sheet.tsx");

    expect(library).toContain("flexGrow: 0");
    expect(library).toContain("onPlayNext");
    expect(library).toContain("onAddToQueue");
    expect(queue).toContain("onAddFromLibrary");
    expect(queue).toContain("onAddFromYoutube");
  });
});
