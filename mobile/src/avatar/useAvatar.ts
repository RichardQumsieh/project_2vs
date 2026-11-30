/**
 * Sophia mobile — 3D avatar animation controller.
 *
 * Loads a blendshape .glb avatar with react-native-filament, drives skeletal
 * animations (idle / talk / hop) based on presence, and computes lip-sync
 * blendshape targets from the viseme engine. Works with or without a real GLB
 * asset (graceful fallback so the UI never crashes).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useModel,
  useAnimator,
  type FilamentModel,
  type BufferSource,
} from "react-native-filament";
import type { VisemeName, BlendshapeWeights } from "./lip-sync";
import {
  visemeFrame,
  lerpBlendshapes,
  charToViseme,
  type LipSyncFrame,
} from "./lip-sync";

export type AvatarPresence = "idle" | "talking" | "speaking" | "listening";

export type AnimationMap = {
  idle: number;
  talk: number;
  hop: number;
};

export interface UseAvatarResult {
  /** Loaded filament model, or null while loading / if no source provided. */
  model: FilamentModel | null;
  isLoaded: boolean;
  /** Skeletal animation index to feed into <Animator animationIndex={...}>. */
  animationIndex: number;
  /** Current blendshape target weights (updated by setViseme / lip-sync). */
  blendshapeWeights: BlendshapeWeights;
  /** Jaw open 0..1 (can drive a jaw bone transform if the GLB has one). */
  jawOpen: number;
  /** Tell the avatar which viseme to shape its mouth to (lip-sync input). */
  setViseme: (viseme: VisemeName, amplitude?: number) => void;
  /** Driven by audio amplitude / speaking state. */
  setSpeaking: (speaking: boolean) => void;
  /** Set overall presence (drives idle vs talk animation). */
  setPresence: (presence: AvatarPresence) => void;
  /** Trigger a one-off hop transition (played once). */
  hop: () => void;
}

/**
 * Default animation indices assume the GLB contains animations in this order:
 * 0 = idle/breathing, 1 = talk/jaw, 2 = hop/jump. Override via `animationMap`.
 */
export function useAvatar({
  modelSource,
  animationMap = { idle: 0, talk: 1, hop: 2 },
}: {
  modelSource?: BufferSource | null;
  animationMap?: AnimationMap;
}): UseAvatarResult {
  const model = useModel(modelSource ?? { uri: "" }, {
    addToScene: true,
  });
  const isLoaded = model.state === "loaded";
  const animator = useAnimator(isLoaded ? model.asset : undefined);

  const [presence, setPresenceState] = useState<AvatarPresence>("idle");
  const [targetWeights, setTargetWeights] = useState<BlendshapeWeights>({});
  const [targetJaw, setTargetJaw] = useState(0);
  const [currentWeights, setCurrentWeights] = useState<BlendshapeWeights>({});
  const [currentJaw, setCurrentJaw] = useState(0);
  const [hopRequested, setHopRequested] = useState(false);

  // Skeletal animation index driven by presence + hop requests.
  const animationIndex = useMemo(() => {
    if (hopRequested) return animationMap.hop;
    switch (presence) {
      case "talking":
      case "speaking":
        return animationMap.talk;
      case "listening":
      case "idle":
      default:
        return animationMap.idle;
    }
  }, [presence, hopRequested, animationMap]);

  // Smoothly lerp current blendshape/jaw toward the lip-sync target every frame.
  const rafRef = useRef<number | null>(null);
  useEffect(() => {
    let stopped = false;
    const step = () => {
      if (stopped) return;
      rafRef.current = requestAnimationFrame(step);
      setCurrentWeights((w) => lerpBlendshapes(w, targetWeights, 0.3));
      setCurrentJaw((j) => j + (targetJaw - j) * 0.4);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      stopped = true;
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [targetWeights, targetJaw]);

  const setViseme = useCallback(
    (nextViseme: VisemeName, nextAmplitude = 1) => {
      const frame = visemeFrame(nextViseme, nextAmplitude);
      setTargetWeights(frame.blendshapes);
      setTargetJaw(frame.jawOpen);
    },
    [],
  );

  const setSpeaking = useCallback((nextSpeaking: boolean) => {
    if (!nextSpeaking) {
      setViseme("silent", 0);
    }
  }, [setViseme]);

  const hop = useCallback(() => {
    setHopRequested(true);
    setTimeout(() => setHopRequested(false), 600);
  }, []);

  return {
    model: isLoaded ? model : null,
    isLoaded,
    animationIndex,
    blendshapeWeights: currentWeights,
    jawOpen: currentJaw,
    setViseme,
    setSpeaking,
    setPresence: setPresenceState,
    hop,
  };
}
