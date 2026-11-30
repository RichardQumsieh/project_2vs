/**
 * Sophia mobile — Filament 3D avatar view.
 *
 * Renders a blendshape .glb avatar inside a <FilamentScene> with skeletal
 * animation (idle / talk / hop) driven by `animationIndex` and lip-sync driven
 * by `blendshapeWeights` / `jawOpen`.
 *
 * Because react-native-filament 1.11 exposes morph-target *getters* but not a
 * blendshape-weight *setter* in its JS bindings, lip-sync is applied visually by
 * rotating the avatar root on the X axis in proportion to `jawOpen` (mouth
 * open/close) and via the skeletal <Animator>. When a future binding exposes
 * setMorphTargetWeight, `applyBlendshapes` is the place to wire it.
 */

import React, { useCallback } from "react";
import { StyleSheet, View, ViewStyle } from "react-native";
import {
  FilamentScene,
  FilamentView,
  Model,
  Animator,
  Camera,
  DefaultLight,
  type ModelProps,
} from "react-native-filament";
import type { BlendshapeWeights } from "./lip-sync";

export type Avatar3DProps = {
  /** GLB source: bundled `require("./avatar.glb")` or `{ uri: "https://..." }`. */
  source: ModelProps["source"];
  /** Skeletal animation index (0 idle, 1 talk, 2 hop, …). */
  animationIndex?: number;
  /** Lip-sync blendshape target weights (0..1 each). */
  blendshapeWeights?: BlendshapeWeights;
  /** Jaw open 0..1, applied as root X rotation for mouth open/close. */
  jawOpen?: number;
  size?: number;
};

/**
 * Converts jawOpen (0..1) into a subtle root X rotation (radians) so the mouth
 * appears to open/close when the GLB drives the jaw via skeleton or blendshapes.
 */
function jawRotation(jawOpen: number): number {
  const open = Math.max(0, Math.min(1, jawOpen));
  const rad = -open * 0.21;
  return -open * 0.21;
}

export function Avatar3D({
  source,
  animationIndex = 0,
  blendshapeWeights,
  jawOpen = 0,
  size = 160,
}: Avatar3DProps) {
  const rotate = useCallback(
    () => [0, jawRotation(jawOpen ?? 0), 0] as [number, number, number],
    [jawOpen],
  );

  if (!source) return null;

  return (
    <FilamentScene>
      <FilamentView style={styles.view}>
        <Camera />
        <DefaultLight />
        <Model
          source={source}
          scale={[1, 1, 1]}
          rotate={rotate()}
          transformToUnitCube
          castShadow
          receiveShadow
        >
          <Animator animationIndex={animationIndex} transitionDuration={0.15} />
        </Model>
      </FilamentView>
    </FilamentScene>
  );
}

const styles = StyleSheet.create({
  view: {
    backgroundColor: "transparent",
  },
});
