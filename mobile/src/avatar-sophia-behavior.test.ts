import { describe, expect, it } from "vitest";
import { AvatarBehavior, SOPHIA_CLIPS_MAP, SOPHIA_EXCLUDED_CLIPS, type BehaviorInput } from "./avatar-behavior";
import { GIRL_PERFORMANCE_CLIP_QUERIES, resolveClipTable } from "./clip-resolve";

function makeInput(overrides: Partial<BehaviorInput> = {}): BehaviorInput {
  return {
    nowMs: 10_000,
    logicalClip: "Idle_9",
    emotion: "neutral",
    gesture: "none",
    speaking: false,
    moving: false,
    musicPlaying: false,
    beatGestures: [],
    legacyAction: "idle",
    ...overrides,
  };
}

describe("Sophia (Girl Performance Rig v7) behavior mapping", () => {
  const clips = [...GIRL_PERFORMANCE_CLIP_QUERIES];
  const fallback = () => SOPHIA_CLIPS_MAP.listening;

  it("resolves Sophia clips in resolveClipTable", () => {
    const table = resolveClipTable(clips);
    expect(table.idle).toBe(SOPHIA_CLIPS_MAP.listening);
    expect(table.talk).toBe(SOPHIA_CLIPS_MAP.conversation);
    expect(table.listen).toBe(SOPHIA_CLIPS_MAP.listening);
    expect(table.dance).toBe(SOPHIA_CLIPS_MAP.jazzTurn);
    expect(table.celebrate).toBe(SOPHIA_CLIPS_MAP.softLaugh);
    expect(table.walk).toBe(SOPHIA_CLIPS_MAP.walkInPlace);
  });

  it("detects Sophia profile and maps greet, idle, talk, listen, laugh, dance, and in-place ambient", () => {
    const behavior = new AvatarBehavior(clips, 42);
    expect(behavior.enabled).toBe(true);
    expect(behavior.profile).toBe("sophia");

    // 1. Appearance greets warmly with 07 Soft laugh
    const greet = behavior.choose(makeInput({ nowMs: 1_000 }), fallback);
    expect(greet.context).toBe("greet");
    expect(greet.name).toBe(SOPHIA_CLIPS_MAP.softLaugh);

    // 2. Calm idle after greet finishes: slowed 05 Listening
    const idle = behavior.choose(makeInput({ nowMs: 6_000 }), fallback);
    expect(idle.context).toBe("idle");
    expect(idle.name).toBe(SOPHIA_CLIPS_MAP.listening);
    expect(idle.speed).toBeCloseTo(0.65, 2);

    // 3. Talking selects 01 Conversation
    const talk = behavior.choose(makeInput({ nowMs: 7_000, speaking: true, directiveClip: "talk" }), fallback);
    expect(talk.context).toBe("talk");
    expect(talk.name).toBe(SOPHIA_CLIPS_MAP.conversation);

    // 4. Listening selects 05 Listening
    const listen = behavior.choose(makeInput({ nowMs: 8_000, directiveClip: "listen", legacyAction: "listening" }), fallback);
    expect(listen.context).toBe("listen");
    expect(listen.name).toBe(SOPHIA_CLIPS_MAP.listening);

    // 5. Music / dance selects 04 Graceful jazz turn
    const dance = behavior.choose(makeInput({ nowMs: 9_000, musicPlaying: true }), fallback);
    expect(dance.context).toBe("dance");
    expect(dance.name).toBe(SOPHIA_CLIPS_MAP.jazzTurn);

    // 6. Happy reaction selects 07 Soft laugh
    const laugh = behavior.choose(makeInput({ nowMs: 10_000, emotion: "happy", beatGestures: ["laugh"] }), fallback);
    expect(laugh.context).toBe("react");
    expect(laugh.name).toBe(SOPHIA_CLIPS_MAP.softLaugh);

    // 7. Moving stays in place using 06 Casual walk | in place (never 02 or 03)
    const move = behavior.choose(makeInput({ nowMs: 15_000, moving: true }), fallback);
    expect(move.context).toBe("move");
    expect(move.name).toBe(SOPHIA_CLIPS_MAP.walkInPlace);
    expect(SOPHIA_EXCLUDED_CLIPS.has(move.name)).toBe(false);
  });

  it("never selects traveling clips 02 or 03 across long idle/ambient runs", () => {
    const behavior = new AvatarBehavior(clips, 12345);
    const chosen = new Set<string>();
    for (let t = 0; t <= 120_000; t += 1_000) {
      const choice = behavior.choose(makeInput({ nowMs: t }), fallback);
      chosen.add(choice.name);
      expect(SOPHIA_EXCLUDED_CLIPS.has(choice.name)).toBe(false);
    }
    expect(chosen.has(SOPHIA_CLIPS_MAP.walkInPlace)).toBe(true);
    expect(chosen.has(SOPHIA_CLIPS_MAP.listening)).toBe(true);
  });
});
