/** Pure YouTube IFrame error classification and playback-state mapping. */

export const YOUTUBE_EMBED_BLOCKED_ERRORS = new Set([101, 150, 152, 153]);
export const YOUTUBE_SKIP_ERRORS = YOUTUBE_EMBED_BLOCKED_ERRORS;

export function classifyYoutubeError(code: number): "embed_blocked" | "not_found" | "transient" {
  if (YOUTUBE_EMBED_BLOCKED_ERRORS.has(code)) return "embed_blocked";
  if (code === 100) return "not_found";
  return "transient";
}

/**
 * Map YouTube IFrame player state to playing boolean.
 * Returns null for buffering (3), unstarted (-1), or cued (5) so we never
 * overwrite playing=true with false while a video is loading.
 */
export function youtubeStateToPlaying(state: number | undefined): boolean | null {
  if (state === 1) return true;
  if (state === 2 || state === 0) return false;
  return null;
}
