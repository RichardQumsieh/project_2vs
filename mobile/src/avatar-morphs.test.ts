import { BufferGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import { describe, expect, it } from "vitest";
import { applyMorphValues, AvatarMorphDriver } from "./avatar-morphs";

describe("AvatarMorphDriver", () => {
  it("blinks naturally at a 3-6 s interval with smooth values in [0, 1]", () => {
    const driver = new AvatarMorphDriver(99);
    const blinkPeaks: number[] = [];
    let inBlink = false;
    for (let ms = 0; ms <= 15_000; ms += 16) {
      const v = driver.step({ dt: 0.016, nowMs: ms, jaw: 0, speaking: false, emotion: "neutral" });
      expect(v.blink).toBeGreaterThanOrEqual(0);
      expect(v.blink).toBeLessThanOrEqual(1);
      if (v.blink > 0.5 && !inBlink) {
        inBlink = true;
        blinkPeaks.push(ms);
      } else if (v.blink < 0.1 && inBlink) {
        inBlink = false;
      }
    }
    expect(blinkPeaks.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < blinkPeaks.length; i += 1) {
      const gap = blinkPeaks[i]! - blinkPeaks[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(2800);
      expect(gap).toBeLessThanOrEqual(6400);
    }
  });

  it("opens jaw smoothly while speaking and closes when silent", () => {
    const driver = new AvatarMorphDriver(7);
    let talkingJaw = 0;
    for (let ms = 0; ms < 400; ms += 16) {
      talkingJaw = driver.step({ dt: 0.016, nowMs: ms, jaw: 0.8, speaking: true, emotion: "neutral" }).jawOpen;
    }
    expect(talkingJaw).toBeGreaterThan(0.5);

    let silentJaw = talkingJaw;
    for (let ms = 400; ms < 1200; ms += 16) {
      silentJaw = driver.step({ dt: 0.016, nowMs: ms, jaw: 0, speaking: false, emotion: "neutral" }).jawOpen;
    }
    expect(silentJaw).toBeLessThan(0.05);
  });

  it("raises smile and cheekRaise on happy and laugh states and relaxes on sad", () => {
    const driver = new AvatarMorphDriver(11);
    let v = driver.values;
    for (let ms = 0; ms < 1000; ms += 16) {
      v = driver.step({
        dt: 0.016,
        nowMs: ms,
        jaw: 0,
        speaking: false,
        emotion: "happy",
        clipName: "07 Soft laugh | cheeks and shoulders",
      });
    }
    expect(v.smile).toBeGreaterThan(0.75);
    expect(v.cheekRaise).toBeGreaterThan(0.65);

    for (let ms = 1000; ms < 2500; ms += 16) {
      v = driver.step({ dt: 0.016, nowMs: ms, jaw: 0, speaking: false, emotion: "sad" });
    }
    expect(v.smile).toBeLessThan(0.05);
    expect(v.cheekRaise).toBeLessThan(0.05);
  });

  it("applies morph weights to skinned meshes and returns false when no morphs exist", () => {
    const group = new Group();
    const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    mesh.morphTargetDictionary = { blink: 0, jawOpen: 1, smile: 2, cheekRaise: 3 };
    mesh.morphTargetInfluences = [0, 0, 0, 0];
    group.add(mesh);

    const applied = applyMorphValues(group, { blink: 0.8, jawOpen: 0.4, smile: 0.6, cheekRaise: 0.5 });
    expect(applied).toBe(true);
    expect(mesh.morphTargetInfluences).toEqual([0.8, 0.4, 0.6, 0.5]);

    const plainGroup = new Group();
    plainGroup.add(new Mesh(new BufferGeometry(), new MeshBasicMaterial()));
    expect(applyMorphValues(plainGroup, { blink: 0.5, jawOpen: 0.5, smile: 0.5, cheekRaise: 0.5 })).toBe(false);
  });
});
