import { I18nManager } from "react-native";
import { Easing, FadeIn, FadeOut, withTiming, type EntryExitAnimationFunction } from "react-native-reanimated";
import { pageTransition, type PushDirection, type TransitionSpec } from "./page-transition";

/**
 * Turns the pure transition specs in page-transition.ts into Reanimated entering/exiting animations.
 * Timing only (never springs), so nothing overshoots or bounces.
 */
const DIR_CODE: Record<PushDirection, number> = { forward: 1, back: 2, tab: 0 };

type DirReader = { value: number };

function build(spec: TransitionSpec, phase: "enter" | "exit"): EntryExitAnimationFunction {
  if (spec.kind === "fade") {
    return phase === "enter" ? FadeIn.duration(spec.duration).build() : FadeOut.duration(spec.duration).build();
  }
  // Right to left (Arabic) mirrors the push: forward pages arrive from the left.
  const sign = (spec.from === "right" ? 1 : -1) * (I18nManager.isRTL ? -1 : 1);
  const distance = spec.distance;
  const fadeFrom = spec.fadeFrom;
  const duration = spec.duration;
  const easing = Easing.bezier(spec.easing[0], spec.easing[1], spec.easing[2], spec.easing[3]);
  return ((values: { targetOriginX?: number; currentOriginX?: number; windowWidth: number }) => {
    "worklet";
    const offset = sign * (distance === "full" ? values.windowWidth : values.windowWidth * distance);
    const timing = (to: number) => withTiming(to, { duration, easing });
    if (phase === "enter") {
      const target = values.targetOriginX ?? 0;
      return {
        initialValues: { originX: target + offset, opacity: fadeFrom },
        animations: { originX: timing(target), opacity: timing(1) },
      };
    }
    const current = values.currentOriginX ?? 0;
    return {
      initialValues: { originX: current, opacity: 1 },
      animations: { originX: timing(current + offset), opacity: timing(fadeFrom) },
    };
  }) as EntryExitAnimationFunction;
}

const cache = new Map<string, { entering: EntryExitAnimationFunction; exiting: EntryExitAnimationFunction }>();
function animationsFor(direction: PushDirection, reduceMotion: boolean) {
  const key = direction + (reduceMotion ? "-reduced" : "");
  let found = cache.get(key);
  if (!found) {
    const spec = pageTransition(direction, reduceMotion);
    found = {
      entering: build(spec.entering, "enter"),
      exiting: build(spec.exiting ?? { kind: "fade", duration: 140 }, "exit"),
    };
    cache.set(key, found);
  }
  return found;
}

/**
 * Entering animation for the page that is appearing. It is rendered after navigation, so it knows the direction.
 */
export function pageEntering(direction: PushDirection, reduceMotion: boolean): EntryExitAnimationFunction {
  return animationsFor(direction, reduceMotion).entering;
}

/**
 * Exiting animation for the page that is leaving. The leaving page unmounts with the props of its last
 * render, which happened before this navigation, so the direction is read from a shared value when the
 * animation starts instead of from render-time props.
 */
export function pageExiting(direction: DirReader, reduceMotion: boolean): EntryExitAnimationFunction {
  const forward = animationsFor("forward", reduceMotion).exiting as unknown as (v: unknown) => unknown;
  const back = animationsFor("back", reduceMotion).exiting as unknown as (v: unknown) => unknown;
  const tab = animationsFor("tab", reduceMotion).exiting as unknown as (v: unknown) => unknown;
  return ((values: unknown) => {
    "worklet";
    const code = direction.value;
    return code === DIR_CODE.forward ? forward(values) : code === DIR_CODE.back ? back(values) : tab(values);
  }) as EntryExitAnimationFunction;
}

export function directionCode(direction: PushDirection): number {
  return DIR_CODE[direction];
}
