import { describe, expect, it } from "vitest";
import { buildClipAliasMap, pickSpeechMorphNames, resolveClipName } from "./clip-resolve";

describe("resolveClipName", () => {
  const creamKnitLike = [
    "Idle_9",
    "Walking",
    "Walk_Backward",
    "Running",
    "Listening_Gesture",
    "Shake_It_Off_Dance",
    "Regular_Jump",
    "happy_jump_m",
    "Talk_with_Hands_Open",
    "Long_Breathe_and_Look_Around",
    "Stand_to_Sit_Transition_M",
    "Sit_to_Stand_Transition_M",
    "Depressed_Full_Turn_Left",
    "Wave_One_Hand",
    "Hip_Hop_Dancing",
    "Thinking",
  ];

  it("maps logical kinds onto Cream Knit clip names", () => {
    expect(resolveClipName("idle", creamKnitLike)).toBe("Idle_9");
    expect(resolveClipName("talk", creamKnitLike)).toBe("Talk_with_Hands_Open");
    expect(resolveClipName("wave", creamKnitLike)).toBe("Wave_One_Hand");
    expect(resolveClipName("dance", creamKnitLike)).toBe("Shake_It_Off_Dance");
  });

  it("falls back by keyword when preferred names are missing", () => {
    expect(resolveClipName("wave", ["Custom_Wave_Hello", "Idle"])).toBe("Custom_Wave_Hello");
  });

  it("builds aliases for the runtime clip map", () => {
    const aliases = buildClipAliasMap(creamKnitLike);
    expect(aliases.get("Idle_9")).toBe("Idle_9");
    expect(aliases.get("Walking")).toBe("Walking");
  });
});

describe("pickSpeechMorphNames", () => {
  it("prefers viseme and jaw morphs for lip-sync", () => {
    expect(pickSpeechMorphNames(["blink", "viseme_aa", "jawOpen", "browUp"])).toEqual([
      "viseme_aa",
      "jawOpen",
    ]);
  });
});
