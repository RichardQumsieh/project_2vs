import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STUDIO_LEGACY_CONTROLS, STUDIO_MORE_CONTROLS, STUDIO_RAIL_CONTROLS, studioMoreControls, studioStatusKind } from "./studio-rail-model";

const room = readFileSync(new URL("./avatar-room.tsx", import.meta.url), "utf8");

describe("studio rail grouping", () => {
  it("keeps at most three buttons on the rail", () => {
    expect(STUDIO_RAIL_CONTROLS.length).toBeLessThanOrEqual(3);
    expect(STUDIO_RAIL_CONTROLS).toContain("more");
  });

  it("keeps every earlier control reachable exactly once", () => {
    const reachable = [...STUDIO_RAIL_CONTROLS.filter((id) => id !== "more"), ...STUDIO_MORE_CONTROLS];
    expect([...reachable].sort()).toEqual([...STUDIO_LEGACY_CONTROLS].sort());
    expect(new Set(reachable).size).toBe(reachable.length);
  });

  it("drops only destinations the host did not provide", () => {
    expect(studioMoreControls({ saved: true, dailyYou: true, myFiles: true })).toEqual(["search", "saved", "dailyYou", "myFiles", "auto", "money"]);
    expect(studioMoreControls({ saved: false, dailyYou: false, myFiles: true })).toEqual(["search", "myFiles", "auto", "money"]);
  });

  it("wires every More row to its original action in the studio", () => {
    for (const marker of ["onOpenSaved", "onOpenDailyYou", "onOpenMyFiles", "toggleAuto", "setMoneyOpen(true)", "setAiSearchOpen(true)"]) {
      expect(room).toContain(marker);
    }
    expect(room).toContain("<StudioMoreSheet");
    expect(room).toContain("ellipsis-horizontal");
  });
});

describe("studio status pill", () => {
  it("shows thinking while busy, even if she is still speaking", () => {
    expect(studioStatusKind({ busy: true, speaking: true, waiting: false })).toBe("thinking");
    expect(studioStatusKind({ busy: false, speaking: true, waiting: false })).toBe("speaking");
    expect(studioStatusKind({ busy: false, speaking: false, waiting: true })).toBe("waiting");
    expect(studioStatusKind({ busy: false, speaking: false, waiting: false })).toBe("idle");
  });

  it("renders the status on its own line instead of the squeezed title block", () => {
    expect(room).toContain("<StudioStatusPill");
    expect(room).not.toContain("styles.titleBlock");
  });
});

describe("studio voice controls", () => {
  it("has no mic or push-to-talk button, and keeps attach plus hands-free", () => {
    expect(room).not.toMatch(/name="mic/);
    expect(room).toContain("document-attach-outline");
    expect(room.match(/<AgentVoiceButton/g)?.length).toBe(2);
  });
});
