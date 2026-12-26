/** Pure helpers for the fullscreen chat video controls. */

/**
 * Seeking should keep the video playing when it was playing, and start it again when it had
 * finished (seeking back from the end used to only move the clock and leave the video stopped).
 * A video the user paused on purpose stays paused.
 */
export function shouldResumeAfterSeek({
  wasPlaying,
  ended,
  target,
  duration,
}: {
  wasPlaying: boolean;
  ended: boolean;
  target: number;
  duration: number;
}): boolean {
  if (!wasPlaying && !ended) return false;
  // Landing on the very end would just finish again; leave it stopped there.
  if (Number.isFinite(duration) && duration > 0 && target >= duration - 0.15) return false;
  return true;
}

/**
 * Distance from the bottom of the viewer to the video controls: just above the measured bottom
 * action bar when it is shown, otherwise above the system navigation inset.
 */
export function videoControlsBottom({
  bottomBarVisible,
  bottomBarHeight,
  bottomInset,
  gap = 12,
}: {
  bottomBarVisible: boolean;
  bottomBarHeight: number;
  bottomInset: number;
  gap?: number;
}): number {
  const inset = Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0;
  if (bottomBarVisible && bottomBarHeight > 0) return bottomBarHeight + gap;
  return inset + gap + 8;
}
