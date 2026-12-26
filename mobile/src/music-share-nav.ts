import type { PlayerTrack } from "./player/types";

/**
 * Lets an in-chat music card open the global Audio Studio and immediately play
 * that track with Sophia/Oscar without prop drilling through navigation layers.
 */
let pendingTrack: PlayerTrack | null = null;
const listeners = new Set<(track: PlayerTrack) => void>();

export function requestOpenMusicInStudio(track: PlayerTrack) {
  pendingTrack = track;
  listeners.forEach((listener) => listener(track));
}

export function takePendingMusicTrack(): PlayerTrack | null {
  const next = pendingTrack;
  pendingTrack = null;
  return next;
}

export function subscribeOpenMusicInStudio(listener: (track: PlayerTrack) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
