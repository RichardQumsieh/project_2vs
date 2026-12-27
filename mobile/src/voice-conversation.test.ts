import { describe, expect, it } from "vitest";
import {
  createVadTracker,
  matchWakeWord,
  parseWakeDeepLink,
  stepVad,
} from "./voice-conversation";

describe("voice conversation VAD, wake words & deep links", () => {
  it("commits utterance after silence following speech", () => {
    const vad = createVadTracker(1000);
    expect(stepVad(vad, 0.05, 1200)).toBe("continue");
    expect(stepVad(vad, 0.45, 1500)).toBe("continue");
    expect(stepVad(vad, 0.04, 2400)).toBe("continue");
    expect(stepVad(vad, 0.04, 2900)).toBe("commit");
  });

  it("restarts silently when no speech is heard within idle timeout", () => {
    const vad = createVadTracker(1000);
    expect(stepVad(vad, 0.04, 6000)).toBe("continue");
    expect(stepVad(vad, 0.04, 11_100)).toBe("restart_silent");
  });

  it("matches Sophia and Oscar wake words in English and Arabic", () => {
    expect(matchWakeWord("Hey Sophia")).toBe("sophia");
    expect(matchWakeWord("sofia what time is it")).toBe("sophia");
    expect(matchWakeWord("يا صوفيا")).toBe("sophia");
    expect(matchWakeWord("Hey Oscar")).toBe("oscar");
    expect(matchWakeWord("oskar check my calendar")).toBe("oscar");
    expect(matchWakeWord("يا أوسكار")).toBe("oscar");
    expect(matchWakeWord("hello world")).toBeNull();
  });

  it("parses sophia://wake deep links for Sophia and Oscar", () => {
    expect(parseWakeDeepLink("sophia://wake?character=oscar&listen=1")).toEqual({
      character: "oscar",
      autoListen: true,
    });
    expect(parseWakeDeepLink("sophia://wake?character=sophia&listen=0")).toEqual({
      character: "sophia",
      autoListen: false,
    });
    expect(parseWakeDeepLink("com.sophia.messenger://wake")).toEqual({
      character: "sophia",
      autoListen: true,
    });
    expect(parseWakeDeepLink("sophia://contact/abc")).toBeNull();
  });
});
