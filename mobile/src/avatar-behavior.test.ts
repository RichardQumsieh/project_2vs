import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { CREAM_KNIT_CLIP_QUERIES, buildClipIndex, findClip, normalizeClipKey, resolveClipTable } from "./clip-resolve";
import { AvatarBehavior, EXCLUDED_FROM_ROTATION, GREETING_ROTATION, POINT_CLIPS, RARE_GREETING, SKIPPED_TURNS, clipAllowsRaisedHands, type BehaviorInput } from "./avatar-behavior";
import { normalizeDirective } from "./avatar-motion";
import { loadAvatar, runScenario } from "./avatar-test-harness";

function clipNames(file: string) {
  const bytes = readFileSync(new URL(`../assets/avatars/${file}`, import.meta.url));
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as { animations: Array<{ name: string }> };
  return json.animations.map((clip) => clip.name);
}

const cream = clipNames("cream-knit.glb");
const real = (query: string) => findClip(buildClipIndex(cream), query)!;

describe("clip name resolution", () => {
  it("resolves all 63 Cream Knit clips from Richard's names", () => {
    expect(cream.length).toBe(63);
    expect(CREAM_KNIT_CLIP_QUERIES.length).toBe(63);
    const index = buildClipIndex(cream);
    const resolved = CREAM_KNIT_CLIP_QUERIES.map((query) => findClip(index, query));
    expect(resolved.filter((name) => name === null)).toEqual([]);
    // Each query lands on a different clip: nothing collapses onto a neighbour.
    expect(new Set(resolved).size).toBe(63);
  });

  it("ignores case, spacing, underscores and dash type", () => {
    const index = buildClipIndex(cream);
    expect(normalizeClipKey("Step turn — 180 degrees right")).toBe(normalizeClipKey("step turn-180 degrees right"));
    expect(findClip(index, "STEP_TURN_180_DEGREES_RIGHT")).toBe("Step turn — 180 degrees right");
    expect(findClip(index, "Index point - Ahead")).toBe("Index point — Ahead");
    expect(findClip(index, "blown kiss")).toBe("Greeting - blown kiss");
    expect(findClip(index, "not a clip at all")).toBeNull();
  });

  it("keeps calm idle on Idle_9", () => {
    const table = resolveClipTable(cream);
    expect(table.idle).toBe("Idle_9");
    expect(table.think).toBe("Idle_9");
    expect(table.breathe).not.toBe("Idle_15");
  });
});

function input(partial: Partial<BehaviorInput> & { nowMs: number }): BehaviorInput {
  return {
    logicalClip: "Idle_9",
    emotion: "neutral",
    gesture: "none",
    speaking: false,
    moving: false,
    musicPlaying: false,
    beatGestures: [],
    legacyAction: "idle",
    ...partial,
  };
}

function drive(behavior: AvatarBehavior, seconds: number, at: (tMs: number) => Partial<BehaviorInput>, fps = 30) {
  const seen: Array<{ tMs: number; name: string; loop: boolean; context: string; fade: number }> = [];
  for (let frame = 0; frame < seconds * fps; frame += 1) {
    const tMs = 1000 + (frame * 1000) / fps;
    const choice = behavior.choose(input({ ...at(tMs), nowMs: tMs }), (logical) => logical);
    seen.push({ tMs, name: choice.name, loop: choice.loop, context: choice.context, fade: choice.fade });
  }
  return seen;
}

describe("AvatarBehavior", () => {
  const make = () => {
    const behavior = new AvatarBehavior(cream);
    expect(behavior.enabled).toBe(true);
    return behavior;
  };

  it("stays off on the legacy companion rig", () => {
    expect(new AvatarBehavior(clipNames("companion.glb")).enabled).toBe(false);
  });

  it("greets once on appearing, then settles into the calm Idle_9", () => {
    const seen = drive(make(), 20, () => ({}));
    expect(seen[0]!.context).toBe("greet");
    expect(seen[0]!.loop).toBe(false);
    const after = seen.filter((sample) => sample.tMs > 1000 + 9000);
    expect(after.every((sample) => sample.name === "Idle_9" && sample.loop)).toBe(true);
  });

  it("never loops Idle_15 and never picks study/test clips over five idle minutes", () => {
    const seen = drive(make(), 300, () => ({}), 10);
    for (const sample of seen) {
      expect(EXCLUDED_FROM_ROTATION.test(sample.name)).toBe(false);
      if (sample.name === "Idle_15") expect(sample.loop).toBe(false);
    }
    const idle = seen.filter((sample) => sample.tMs > 12_000);
    const calm = idle.filter((sample) => sample.name === "Idle_9").length;
    expect(calm / idle.length).toBeGreaterThan(0.7);
    expect(idle.some((sample) => sample.name === "Listening_Gesture")).toBe(false);
  });

  it("talks with the talking clips and listens with the listening clips", () => {
    const talk = drive(make(), 40, (t) => (t > 9000 ? { speaking: true, logicalClip: "Talk_with_Hands_Open" } : {}));
    const talkNames = new Set(talk.filter((sample) => sample.tMs > 10_000).map((sample) => sample.name));
    expect(talkNames.has("Talk_with_Hands_Open")).toBe(true);
    expect(talkNames.has("Idle_15")).toBe(false);

    const listen = drive(make(), 40, (t) => (t > 9000 ? { logicalClip: "Listening_Gesture", legacyAction: "listening" } : {}));
    const listenNames = new Set(listen.filter((sample) => sample.tMs > 10_000).map((sample) => sample.name));
    expect(listenNames.has("Listening_Gesture")).toBe(true);
  });

  it("keeps thinking on Idle_9 so the hand-to-chin pose is not fighting a clip", () => {
    const seen = drive(make(), 30, (t) => (t > 9000 ? { logicalClip: "Idle_9", emotion: "thinking", directiveClip: "think" } : {}));
    expect(seen.filter((sample) => sample.tMs > 10_000).every((sample) => sample.name === "Idle_9")).toBe(true);
  });

  it("dances with the dance clips while music plays, and returns to Idle_9 after", () => {
    const seen = drive(make(), 70, (t) => (t > 9000 && t < 50_000 ? { musicPlaying: true } : {}));
    const dancing = seen.filter((sample) => sample.tMs > 10_000 && sample.tMs < 50_000);
    expect(dancing.every((sample) => sample.context === "dance")).toBe(true);
    expect(new Set(dancing.map((sample) => sample.name)).size).toBeGreaterThan(1);
    expect(dancing.every((sample) => /dance|groove|shuffle|swing|jump|hop/i.test(sample.name))).toBe(true);
    const end = seen.filter((sample) => sample.tMs > 62_000);
    expect(end.every((sample) => sample.name === "Idle_9")).toBe(true);
  });

  it("reacts to shrug, wave and point with the matching real clips", () => {
    for (const [gesture, expected] of [["shrug", ["Shrug"]], ["wave", ["Wave_One_Hand"]], ["point", POINT_CLIPS.map(real)]] as const) {
      const seen = drive(make(), 16, (t) => (t > 10_000 ? { gesture } : {}));
      expect(seen.some((sample) => sample.tMs > 10_000 && (expected as readonly string[]).includes(sample.name)), gesture).toBe(true);
    }
  });

  it("uses eased crossfades between 0.45 and 0.6 s", () => {
    const seen = drive(make(), 30, () => ({}));
    for (const sample of seen) {
      expect(sample.fade).toBeGreaterThanOrEqual(0.45);
      expect(sample.fade).toBeLessThanOrEqual(0.6);
    }
  });

  it("varies the greeting per appearance across the greeting clips, with the blown kiss only rarely", () => {
    const counts = new Map<string, number>();
    for (let seed = 1; seed <= 400; seed += 1) {
      const behavior = new AvatarBehavior(cream, seed * 7919);
      const first = behavior.choose(input({ nowMs: 1000 }), (logical) => logical);
      expect(first.context).toBe("greet");
      counts.set(first.name, (counts.get(first.name) ?? 0) + 1);
      // Same seed, same greeting: deterministic for tests.
      expect(new AvatarBehavior(cream, seed * 7919).choose(input({ nowMs: 1000 }), (logical) => logical).name).toBe(first.name);
    }
    for (const greet of GREETING_ROTATION) expect(counts.get(real(greet)) ?? 0, greet).toBeGreaterThan(40);
    const kiss = counts.get(real(RARE_GREETING)) ?? 0;
    expect(kiss).toBeGreaterThan(0);
    expect(kiss / 400).toBeLessThan(0.15);
    expect([...counts.keys()].every((name) => GREETING_ROTATION.map(real).includes(name) || name === real(RARE_GREETING))).toBe(true);
    // Unseeded appearances are seeded per appearance, not fixed.
    const unseeded = new Set(Array.from({ length: 30 }, () => new AvatarBehavior(cream).choose(input({ nowMs: 1000 }), (l) => l).name));
    expect(unseeded.size).toBeGreaterThan(1);
  });

  it("points while talking and on a point gesture, using all four point clips", () => {
    const points = new Set<string>();
    for (let seed = 1; seed <= 60; seed += 1) {
      const talk = drive(new AvatarBehavior(cream, seed), 90, (t) => (t > 9000 ? { speaking: true, logicalClip: "Talk_with_Hands_Open" } : {}), 10);
      for (const sample of talk) if (POINT_CLIPS.map(real).includes(sample.name)) points.add(sample.name);
      const gesture = drive(new AvatarBehavior(cream, seed), 16, (t) => (t > 10_000 ? { gesture: "point" } : {}), 10);
      for (const sample of gesture) if (sample.tMs > 10_000 && POINT_CLIPS.map(real).includes(sample.name)) points.add(sample.name);
    }
    expect([...points].sort()).toEqual(POINT_CLIPS.map(real).sort());
  }, 60_000);

  it("stomps when angry or frustrated", () => {
    for (const partial of [{ emotion: "angry" }, { emotion: "frustrated" }, { beatGestures: ["angry"] }] as Partial<BehaviorInput>[]) {
      const seen = drive(make(), 16, (t) => (t > 10_000 ? partial : {}));
      expect(seen.some((sample) => sample.tMs > 10_000 && sample.name === "Angry_Stomp"), JSON.stringify(partial)).toBe(true);
    }
  });

  it("uses the full circle as a rare ambient one-shot and skips turns that end facing away", () => {
    const names = new Set<string>();
    let circle = 0;
    let total = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const seen = drive(new AvatarBehavior(cream, seed), 600, () => ({}), 5);
      for (const sample of seen) {
        names.add(sample.name);
        total += 1;
        if (/full circle/i.test(sample.name)) {
          circle += 1;
          expect(sample.loop).toBe(false);
        }
        if (sample.name === "Idle_15") expect(sample.loop).toBe(false);
      }
    }
    expect(circle).toBeGreaterThan(0);
    expect(circle / total).toBeLessThan(0.03);
    for (const skipped of SKIPPED_TURNS) expect(names.has(real(skipped)), skipped).toBe(false);
    for (const name of names) {
      expect(/walk|gymnastics|study|test/i.test(name), name).toBe(false);
      expect(/articulation/i.test(name) && !/index point and release/i.test(name), name).toBe(false);
    }
  }, 60_000);

  it("marks greeting waves and dances as raised-hand clips, not Idle_9", () => {
    expect(clipAllowsRaisedHands("Big_Wave_Hello")).toBe(true);
    expect(clipAllowsRaisedHands("Wave_One_Hand")).toBe(true);
    expect(clipAllowsRaisedHands("Hip_Hop_Dance_3")).toBe(true);
    expect(clipAllowsRaisedHands("Dance - overhead arm groove")).toBe(true);
    expect(clipAllowsRaisedHands("Idle_9")).toBe(false);
  });
});

describe("runtime wiring on the shipped GLB", () => {
  it("plays the greeting, then Idle_9, and dances while music plays", async () => {
    const idle: string[] = [];
    await runScenario({ directives: [] }, 14, { onFrame: (rt) => { if (idle.at(-1) !== rt.playing) idle.push(rt.playing); } });
    expect(idle[0]).not.toBe("Idle_15");
    expect(idle.at(-1)).toBe("Idle_9");
    expect(idle).not.toContain("Listening_Gesture");

    const dance = new Set<string>();
    await runScenario({ directives: [], musicPlaying: (t) => t > 8000 }, 30, {
      onFrame: (rt, _camera, sample) => { if (sample.tMs > 9500) dance.add(rt.playing); },
    });
    expect([...dance].some((name) => /dance|groove/i.test(name))).toBe(true);
  }, 60_000);

  it("keeps non-walk clips in place so he stays centred", async () => {
    const { animations } = await loadAvatar();
    const { AvatarRuntime } = await import("./avatar-runtime");
    const loaded = await loadAvatar();
    new AvatarRuntime(loaded.model, loaded.animations);
    for (const clip of animations.length ? loaded.animations : []) {
      for (const track of clip.tracks) {
        if (!track.name.endsWith(".position")) continue;
        const bone = track.name.slice(0, -9);
        if (!/hips$/i.test(bone) && !/^armature$/i.test(bone)) continue;
        const v = track.values;
        for (let i = 0; i < v.length; i += 3) {
          expect(Math.abs(v[i]! - v[0]!), `${clip.name} ${bone} x`).toBeLessThan(1e-6);
          expect(Math.abs(v[i + 2]! - v[2]!), `${clip.name} ${bone} z`).toBeLessThan(1e-6);
        }
      }
    }
  }, 60_000);

  it("does not drift while dancing", async () => {
    let maxDrift = 0;
    await runScenario({ directives: [], musicPlaying: true }, 30, {
      onFrame: (rt) => {
        const hips = rt.rig.get("mixamorigHips")!.getWorldPosition(new Vector3());
        maxDrift = Math.max(maxDrift, Math.hypot(hips.x, hips.z));
      },
    });
    expect(maxDrift).toBeLessThan(0.45);
  }, 60_000);

  it("keeps the think hand-to-chin pose on Idle_9", async () => {
    const playing = new Set<string>();
    let chin = 0;
    await runScenario({ directives: [normalizeDirective({ clip: "think", emotion: "thinking" })] }, 12, {
      onFrame: (rt, _camera, sample) => {
        // After the greeting (which now varies per appearance) has finished.
        if (sample.tMs < 9000) return;
        playing.add(rt.playing);
        const hand = rt.rig.get("mixamorigRightHand")!.getWorldPosition(new Vector3());
        const head = rt.rig.get("mixamorigHead")!.getWorldPosition(new Vector3());
        chin = Math.max(chin, 1 - hand.distanceTo(head));
      },
    });
    expect([...playing]).toEqual(["Idle_9"]);
    expect(chin).toBeGreaterThan(0.6);
  }, 60_000);
});
