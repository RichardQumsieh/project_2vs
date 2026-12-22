/** Center-room tap always toggles the current queue item, whatever its source. */

import type { PlayerSource, PlayerTrack } from "./types";

export type CenterTapRoute = {
  command: "toggle" | "none";
  source: PlayerSource | "none";
  trackId: string | null;
};

export function routeCenterTap(current: PlayerTrack | null | undefined): CenterTapRoute {
  if (!current?.id) return { command: "none", source: "none", trackId: null };
  return { command: "toggle", source: current.source, trackId: current.id };
}

export function isYoutubeSource(source: PlayerSource | "none"): boolean {
  return source === "youtube";
}

export function isLocalAudioSource(source: PlayerSource | "none"): boolean {
  return source === "neural" || source === "device" || source === "import" || source === "itunes";
}
