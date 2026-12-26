import { describe, expect, it, vi } from "vitest";
vi.mock("expo-file-system", () => ({ File: class { exists = false; }, Paths: { document: "" } }));
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampFloatingY,
  computeFloatingCoords,
  snapFloatingPosition,
  FLOATING_BUTTON_SIZE,
  FLOATING_EDGE_MARGIN,
} from "./floating-player-position";
import {
  TOGETHER_REACTIONS,
  mergeTogetherChatMessage,
  type TogetherChatMessage,
} from "../listen-together-sync";

const root = join(__dirname, "..");
const read = (name: string) => readFileSync(join(root, name), "utf8");

describe("floating draggable global music player position", () => {
  const bounds = {
    screenWidth: 400,
    screenHeight: 860,
    topInset: 44,
    bottomInset: 96,
  };

  it("clamps vertical positions inside the safe band", () => {
    expect(clampFloatingY(-200, bounds)).toBe(bounds.topInset + FLOATING_EDGE_MARGIN);
    expect(clampFloatingY(9999, bounds)).toBe(
      bounds.screenHeight - bounds.bottomInset - FLOATING_BUTTON_SIZE - FLOATING_EDGE_MARGIN,
    );
  });

  it("snaps horizontally to the nearest edge and computes matching coordinates", () => {
    const leftSnap = snapFloatingPosition(40, 300, bounds);
    expect(leftSnap.position.side).toBe("left");
    expect(leftSnap.x).toBe(FLOATING_EDGE_MARGIN);

    const rightSnap = snapFloatingPosition(310, 500, bounds);
    expect(rightSnap.position.side).toBe("right");
    expect(rightSnap.x).toBe(bounds.screenWidth - FLOATING_BUTTON_SIZE - FLOATING_EDGE_MARGIN);

    const recomputed = computeFloatingCoords(rightSnap.position, bounds);
    expect(Math.round(recomputed.x)).toBe(Math.round(rightSnap.x));
    expect(Math.round(recomputed.y)).toBe(Math.round(rightSnap.y));
  });
});

describe("Listen Together reactions and live chat helpers", () => {
  it("provides an expanded, unique, clean set of reactions", () => {
    expect(TOGETHER_REACTIONS.length).toBeGreaterThanOrEqual(15);
    expect(new Set(TOGETHER_REACTIONS).size).toBe(TOGETHER_REACTIONS.length);
  });

  it("deduplicates and appends session chat messages in order", () => {
    const m1: TogetherChatMessage = {
      id: "m1",
      sessionId: "s1",
      conversationId: "c1",
      userId: "u1",
      displayName: "Richard",
      body: "First!",
      createdAt: "2026-12-26T10:00:00.000Z",
    };
    const m2: TogetherChatMessage = { ...m1, id: "m2", body: "Second!" };
    const once = mergeTogetherChatMessage([], m1);
    const dup = mergeTogetherChatMessage(once, m1);
    const both = mergeTogetherChatMessage(dup, m2);
    expect(both.map((m) => m.id)).toEqual(["m1", "m2"]);
  });
});

describe("YouTube, playlists, and Listen Together overhaul contracts", () => {
  it("removes Hide video and custom captions buttons from CozyStudio", () => {
    const studio = read("cozy-studio.tsx");
    expect(studio).not.toContain('t("studio.hideVideo")');
    expect(studio).not.toContain('t("studio.captions")');
  });

  it("uses safe-area insets and GestureHandlerRootView in both playlist and Listen Together modals", () => {
    const playlist = read("chat-playlists-sheet.tsx");
    const together = read("listen-together-modal.tsx");
    expect(playlist).toContain("useSafeAreaInsets");
    expect(playlist).not.toContain("<SafeAreaView");
    expect(playlist).not.toContain("hiddenYt");
    expect(playlist).toContain("playTracks");
    expect(playlist).toContain('t("playlist.musicAdded")');
    expect(playlist).toContain('t("playlist.sharedInChat")');

    expect(together).toContain("useSafeAreaInsets");
    expect(together).toContain("GestureHandlerRootView");
    expect(together).not.toContain("<SafeAreaView");
    expect(together).toContain("TOGETHER_REACTIONS");
    expect(together).toContain("togetherApi.sendMessage");
  });

  it("constrains shared playlist cards to fit inside message bubbles", () => {
    const card = read("playlist-chat-card.tsx");
    expect(card).toContain('width: "100%"');
    expect(card).toContain("maxWidth: 262");
  });
});
