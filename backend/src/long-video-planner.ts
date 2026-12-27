/**
 * Plans a long video request (up to 60 minutes) into a coherent sequence of
 * provider-sized clips (2..10 seconds each) with a unified visual style and
 * story progression.
 */

export type PlannedClip = {
  index: number;
  durationSeconds: number;
  beat: string;
  prompt: string;
};

export type VideoPlan = {
  requestedSeconds: number;
  totalSeconds: number;
  clipCount: number;
  styleGuide: string;
  clips: PlannedClip[];
};

export const LONG_VIDEO_LIMITS = {
  minSeconds: 2,
  maxSeconds: 3600, // 60 minutes
  minClipSeconds: 2,
  maxClipSeconds: 10,
} as const;

/**
 * Splits a requested duration into clip lengths in [minClip, maxClip] summing
 * exactly to requestedSeconds, avoiding awkward 1-second trailing stubs.
 */
export function partitionClipDurations(
  requestedSeconds: number,
  maxClipSeconds: number = LONG_VIDEO_LIMITS.maxClipSeconds,
  minClipSeconds: number = LONG_VIDEO_LIMITS.minClipSeconds,
): number[] {
  const total = Math.max(minClipSeconds, Math.min(LONG_VIDEO_LIMITS.maxSeconds, Math.round(requestedSeconds)));
  const maxClip = Math.max(minClipSeconds, Math.min(10, Math.round(maxClipSeconds)));
  if (total <= maxClip) return [total];

  const fullCount = Math.floor(total / maxClip);
  const remainder = total % maxClip;
  if (remainder === 0) {
    return Array.from({ length: fullCount }, () => maxClip);
  }
  if (remainder >= minClipSeconds) {
    return [...Array.from({ length: fullCount }, () => maxClip), remainder];
  }
  // Remainder is smaller than minClipSeconds (e.g. 11s -> 10 + 1): rebalance the last two clips.
  const combined = maxClip + remainder;
  const firstOfPair = Math.ceil(combined / 2);
  const secondOfPair = combined - firstOfPair;
  return [...Array.from({ length: fullCount - 1 }, () => maxClip), firstOfPair, secondOfPair];
}

const STORY_ARCS: readonly { phase: string; camera: string; direction: string }[] = [
  { phase: "Opening establishing shot", camera: "slow sweeping wide shot", direction: "introduce the setting, atmosphere, and golden natural light" },
  { phase: "Gentle approach", camera: "smooth tracking shot moving forward", direction: "draw the viewer deeper into the heart of the scene" },
  { phase: "Intimate textures and details", camera: "cinematic close-up glide", direction: "reveal fine craftsmanship, light play, and living movement" },
  { phase: "Mid-journey reveal", camera: "elevated crane perspective", direction: "unfold new angles and architectural or natural depth" },
  { phase: "Atmospheric transition", camera: "steady lateral dolly", direction: "shift perspective smoothly as light and shadow evolve" },
  { phase: "Signature centerpiece", camera: "dramatic hero framing", direction: "highlight the most iconic visual moment of the subject" },
  { phase: "Human scale and wonder", camera: "eye-level steady glide", direction: "convey awe, warmth, and authentic presence" },
  { phase: "Closing departure", camera: "slow pull-back wide shot", direction: "bring the story to a calm, memorable cinematic finale" },
];

function pickArcBeat(index: number, totalClips: number): { phase: string; camera: string; direction: string } {
  if (totalClips === 1) return STORY_ARCS[0];
  if (index === 0) return STORY_ARCS[0];
  if (index === totalClips - 1) return STORY_ARCS[STORY_ARCS.length - 1];
  const middle = STORY_ARCS.slice(1, -1);
  const ratio = index / Math.max(1, totalClips - 1);
  const bucket = Math.min(middle.length - 1, Math.floor(ratio * middle.length));
  return middle[bucket];
}

export function planLongVideo(input: {
  prompt: string;
  requestedSeconds: number;
  maxClipSeconds?: number;
  aspectRatio?: string;
}): VideoPlan {
  const cleanPrompt = input.prompt.replace(/\s+/g, " ").trim().slice(0, 900);
  const durations = partitionClipDurations(input.requestedSeconds, input.maxClipSeconds);
  const totalSeconds = durations.reduce((sum, d) => sum + d, 0);
  const aspect = input.aspectRatio || "16:9";
  const styleGuide = `Photorealistic 4K cinematic film look, aspect ${aspect}, consistent warm natural color grading, steady camera motion, seamless visual continuity across all scenes.`;

  const clips: PlannedClip[] = durations.map((durationSeconds, index) => {
    const arc = pickArcBeat(index, durations.length);
    const sceneLabel = `Scene ${index + 1} of ${durations.length} (${arc.phase})`;
    const continuity =
      index === 0
        ? "Establish the visual palette and lighting."
        : "Continue seamlessly from the previous shot with identical lighting, palette, and atmosphere.";
    const prompt = `${cleanPrompt}. ${sceneLabel}: ${arc.camera}, ${arc.direction}. ${continuity} ${styleGuide}`.slice(0, 900);
    return {
      index,
      durationSeconds,
      beat: arc.phase,
      prompt,
    };
  });

  return {
    requestedSeconds: Math.round(input.requestedSeconds),
    totalSeconds,
    clipCount: clips.length,
    styleGuide,
    clips,
  };
}
