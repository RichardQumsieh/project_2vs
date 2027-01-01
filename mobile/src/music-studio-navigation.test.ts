import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mirrorIcon, translate } from "./i18n-core";
import {
  musicSheetOffset, musicStudioBack, queueReturnFlow, type MusicStudioFlow,
} from "./music-studio-navigation";

const read = (name: string) => readFileSync(join(__dirname, name), "utf8");

describe("music queue navigation", () => {
  it("goes from Now playing to the queue and back with Android Back", () => {
    let flow: MusicStudioFlow = "queue";
    const origin: MusicStudioFlow = "now";
    const back = musicStudioBack(flow, false, origin);
    expect(back).toEqual({ flow: "now", returnToQueue: false, closeStudio: false });
    if (!back.closeStudio) flow = back.flow;
    expect(musicStudioBack(flow, false, origin)).toEqual({ flow: "none", returnToQueue: false, closeStudio: false });
    expect(musicStudioBack("none", false, origin)).toEqual({ closeStudio: true });
  });

  it.each(["library", "search", "generations"] as const)("returns from %s to the queue after adding songs", (picker) => {
    expect(musicStudioBack(picker, true, "now")).toEqual({ flow: "queue", returnToQueue: false, closeStudio: false });
    expect(musicStudioBack("queue", false, "now")).toEqual({ flow: "now", returnToQueue: false, closeStudio: false });
    expect(musicStudioBack(picker, false, "now")).toEqual({ flow: "none", returnToQueue: false, closeStudio: false });
  });

  it("returns a queue opened from a notification to the view that opened it", () => {
    expect(queueReturnFlow("library")).toBe("library");
    expect(queueReturnFlow("none")).toBe("none");
    expect(queueReturnFlow("queue")).toBe("now");
  });

  it("mirrors the back arrow and transitions in Arabic", () => {
    expect(mirrorIcon("chevron-back", false)).toBe("chevron-back");
    expect(mirrorIcon("chevron-back", true)).toBe("chevron-forward");
    expect(musicSheetOffset("forward", false)).toBe(24);
    expect(musicSheetOffset("backward", false)).toBe(-24);
    expect(musicSheetOffset("forward", true)).toBe(-24);
    expect(musicSheetOffset("backward", true)).toBe(24);
    expect(translate("en", "studio.backToNowPlaying")).toBe("Back to now playing");
    expect(translate("ar", "studio.backToNowPlaying")).toBe("العودة إلى الأغنية الحالية");
  });

  it("connects the queue header, Android Back and editing controls without changing playback", () => {
    const studio = read("cozy-studio.tsx");
    const queue = read("studio-queue-sheet.tsx");
    const sheet = read("studio-glass-sheet.tsx");
    expect(queue).toContain("onBack={onBack}");
    expect(queue).toContain("backLabel={backLabel}");
    expect(sheet).toContain('name={dirIcon("chevron-back")}');
    expect(studio).toContain("onQueue={openQueue}");
    expect(studio).toContain("onBack={backFromQueue}");
    expect(studio).toContain('if (flow === "queue") {\n        backFromQueue();');
    expect(studio).toContain("musicStudioBack(flow, returnToQueue, queueOrigin)");
    expect(studio).toContain("onMove={moveQueueItem}");
    expect(studio).toContain("onRemove={(index) => { void dropQueueItem(index); }}");
    const back = studio.slice(studio.indexOf("function backFromQueue()"), studio.indexOf("const railPressAt"));
    expect(back).toContain("setFlow(queueReturnFlow(queueOrigin))");
    expect(back).not.toMatch(/playTracks|pausePlayback|toggleCurrent|stopAmbient/);
  });
});
