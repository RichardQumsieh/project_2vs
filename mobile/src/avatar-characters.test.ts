import { readFileSync } from "node:fs";
import { Mesh } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn().mockResolvedValue(null),
  setItemAsync: vi.fn().mockResolvedValue(undefined),
}));

import {
  avatarCharacterStore,
  CHARACTER_LIST,
  characterCopy,
  DEFAULT_CHARACTER_ID,
  getCharacter,
  normalizeCharacterId,
} from "./avatar-characters";
import { GIRL_PERFORMANCE_CLIP_QUERIES } from "./clip-resolve";
import { prepareAvatarGlb } from "./avatar-textures";
import { normaliseAvatar } from "./avatar-measure";

describe("avatar-characters registry", () => {
  beforeEach(() => {
    avatarCharacterStore.resetForTests();
  });

  it("defaults new and unset users to Sophia", () => {
    expect(DEFAULT_CHARACTER_ID).toBe("sophia");
    expect(normalizeCharacterId(undefined)).toBe("sophia");
    expect(normalizeCharacterId(null)).toBe("sophia");
    expect(normalizeCharacterId("")).toBe("sophia");
    expect(normalizeCharacterId("unknown")).toBe("sophia");
    expect(normalizeCharacterId("oscar")).toBe("oscar");
    expect(avatarCharacterStore.get()).toBe("sophia");
  });

  it("registers both Sophia and Oscar with correct personas and filenames", () => {
    expect(CHARACTER_LIST.map((c) => c.id)).toEqual(["sophia", "oscar"]);
    expect(getCharacter("sophia").name).toBe("Sophia");
    expect(getCharacter("sophia").persona).toBe("feminine");
    expect(getCharacter("sophia").glbFilename).toBe("sophia.glb");
    expect(getCharacter("oscar").name).toBe("Oscar");
    expect(getCharacter("oscar").persona).toBe("masculine");
    expect(getCharacter("oscar").glbFilename).toBe("cream-knit.glb");
  });

  it("generates character-specific names and pronouns", () => {
    const sophia = characterCopy("sophia");
    expect(sophia.name).toBe("Sophia");
    expect(sophia.pronouns).toEqual({ subject: "she", object: "her", possessive: "her", reflexive: "herself" });
    expect(sophia.talkPlaceholder).toBe("Talk to Sophia");
    expect(sophia.movingOnOwn).toBe("Moving on her own");
    expect(sophia.emptyPrompt).toContain("ask her");
    expect(sophia.recenterLabel).toBe("Recenter Sophia");

    const oscar = characterCopy("oscar");
    expect(oscar.name).toBe("Oscar");
    expect(oscar.pronouns).toEqual({ subject: "he", object: "him", possessive: "his", reflexive: "himself" });
    expect(oscar.talkPlaceholder).toBe("Talk to Oscar");
    expect(oscar.movingOnOwn).toBe("Moving on his own");
    expect(oscar.emptyPrompt).toContain("ask him");
    expect(oscar.recenterLabel).toBe("Recenter Oscar");
  });

  it("notifies subscribers when switching characters", () => {
    const seen: string[] = [];
    const unsub = avatarCharacterStore.subscribe((id) => seen.push(id));
    avatarCharacterStore.set("oscar");
    avatarCharacterStore.set("sophia");
    unsub();
    expect(seen).toEqual(["oscar", "sophia"]);
  });

  it("ships sophia.glb with all 7 clips, 9 sparse morphs, hair bones, and clean framing", async () => {
    const raw = new Uint8Array(readFileSync(new URL("../assets/avatars/sophia.glb", import.meta.url)));
    const { glb, plan } = prepareAvatarGlb(raw);
    expect(plan.images.map((img) => img.key)).toEqual([
      "uri:sophia-image0.png",
      "uri:sophia-image1.jpg",
      "uri:sophia-image2.jpg",
      "uri:sophia-image3.png",
    ]);
    const loaded = await new Promise<{ scene: any; animations: Array<{ name: string }> }>((resolve, reject) => {
      new GLTFLoader().parse(glb.buffer as ArrayBuffer, "", resolve as any, reject);
    });
    expect(loaded.animations.map((a) => a.name)).toEqual([...GIRL_PERFORMANCE_CLIP_QUERIES]);

    let morphDict: Record<string, number> | undefined;
    const boneNames: string[] = [];
    loaded.scene.traverse((obj: any) => {
      if (obj.isBone) boneNames.push(obj.name);
      if (obj instanceof Mesh && obj.morphTargetDictionary) morphDict = obj.morphTargetDictionary;
    });
    expect(Object.keys(morphDict ?? {})).toEqual([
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
    expect(boneNames).toEqual(expect.arrayContaining(["Hair_front_lockL", "Hair_front_lockR", "Hair_back_waves"]));

    const measured = normaliseAvatar(loaded.scene);
    expect(measured.height).toBeCloseTo(1.75, 2);
  });
});
