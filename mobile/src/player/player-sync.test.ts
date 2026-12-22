import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyYoutubeError, youtubeStateToPlaying } from "./youtube-state";

const root = join(__dirname, "..");
const read = (name: string) => readFileSync(join(root, name), "utf8");

describe("YouTube error classification and state mapping", () => {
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
});

describe("Build 68 player sync, persistence, library layout, and queue controls", () => {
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
