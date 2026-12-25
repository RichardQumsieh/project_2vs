import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildClipIndex,
  findClip,
  GIRL_PERFORMANCE_CLIP_QUERIES,
  pickSpeechMorphNames,
  resolveClipName,
  resolveClipTable,
} from "./clip-resolve";

function clipNames(file: string) {
  const bytes = readFileSync(new URL(`../assets/avatars/${file}`, import.meta.url));
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as { animations: Array<{ name: string }> };
  return json.animations.map((clip) => clip.name);
}

describe("resolveClipName", () => {
  it("keeps the companion rig's clips", () => {
    const table = resolveClipTable(clipNames("companion.glb"));
    expect(table.idle).toBe("Idle_9");
    expect(table.walk).toBe("Walking");
    expect(table.run).toBe("Running");
    expect(table.dance).toBe("Shake_It_Off_Dance");
    expect(table.talkAlt).toBeNull();
  });

  it("maps every state onto the real Cream Knit clips", () => {
    const names = clipNames("cream-knit.glb");
    expect(names.length).toBeGreaterThan(60);
    const table = resolveClipTable(names);
    expect(table).toMatchObject({
      idle: "Idle_9",
      idleAlt: "Idle_15",
      walk: "Casual_Walk",
      walkBack: "Walk_Backward",
      run: "Excited_Walk_M",
      listen: "Listening_Gesture",
      dance: "Hip_Hop_Dance",
      jump: "Regular_Jump",
      hop: "happy_jump_m",
      talk: "Talk_with_Hands_Open",
      talkAlt: "Talk_with_Left_Hand_Raised",
      breathe: "Idle_9",
      sad: "Acting - dejected turn",
      wave: "Wave_One_Hand",
      greet: "Big_Wave_Hello",
      point: "Index point — Ahead",
      shrug: "Shrug",
      celebrate: "Victory_Fist_Pump",
      sit: null,
      stand: null,
    });
  });

  it("never falls back to an unrelated first clip", () => {
    expect(resolveClipName("run", ["Speech - Hello", "Idle"])).toBeNull();
    expect(resolveClipName("wave", ["Custom_Wave_Hello", "Idle"])).toBe("Custom_Wave_Hello");
  });
});

describe("girl performance clips", () => {
  it("resolves every Girl Performance Rig v7 clip name", () => {
    const bytes = readFileSync(new URL("../avatar-source/Girl - Performance Rig-v7.glb", import.meta.url));
    const length = bytes.readUInt32LE(12);
    const json = JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as {
      animations: Array<{ name: string }>;
      meshes: Array<{ extras?: { targetNames?: string[] }; primitives: Array<{ targets?: unknown[] }> }>;
    };
    const names = json.animations.map((clip) => clip.name);
    expect([...names].sort()).toEqual([...GIRL_PERFORMANCE_CLIP_QUERIES]);
    const index = buildClipIndex(names);
    for (const query of GIRL_PERFORMANCE_CLIP_QUERIES) {
      expect(findClip(index, query)).toBe(query);
    }
    expect(json.meshes[0]?.extras?.targetNames).toEqual([
      "blink",
      "jawOpen",
      "smile",
      "cheekRaise",
      "blinkL",
      "blinkR",
      "eyeSquint",
      "browUp",
      "browDown",
    ]);
    expect(json.meshes[0]?.primitives[0]?.targets).toHaveLength(9);
  });
});

describe("pickSpeechMorphNames", () => {
  it("prefers viseme and jaw morphs for lip-sync", () => {
    expect(pickSpeechMorphNames(["blink", "viseme_aa", "jawOpen", "browUp"])).toEqual(["viseme_aa", "jawOpen"]);
  });
});
