/** Pure YouTube IFrame error classification, playback-state mapping, end-guard, and external URL routing. */

export const YOUTUBE_EMBED_BLOCKED_ERRORS = new Set([101, 150, 152, 153]);
export const YOUTUBE_SKIP_ERRORS = YOUTUBE_EMBED_BLOCKED_ERRORS;
export const DEFAULT_YOUTUBE_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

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

/**
 * Only accept a YouTube ENDED (0) event when the video actually reached the end.
 * Prevents spurious mid-song state=0 glitches from cutting off or repeating a track early.
 */
export function shouldAcceptYoutubeEnded(timeSec: number, durationSec: number): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return true;
  if (durationSec <= 10) return true;
  if (!Number.isFinite(timeSec) || timeSec <= 0) return true;
  return timeSec >= Math.max(0, durationSec - 5);
}

/**
 * Compute the resume timestamp (in seconds) when reloading a YouTube player
 * after a transient error so it never restarts from 0:00 mid-song.
 */
export function resumeSecondsOnReload(lastTimeSec: number, durationSec: number): number | null {
  if (!Number.isFinite(lastTimeSec) || lastTimeSec <= 1.5) return null;
  if (Number.isFinite(durationSec) && durationSec > 5 && lastTimeSec >= durationSec - 2) return null;
  return Math.floor(lastTimeSec);
}

/**
 * Decide whether a WebView navigation should stay inside the embedded player
 * or open externally in the YouTube app / system browser.
 */
export function classifyYoutubeNavigation(url: string, apiOrigin: string): "allow" | "external" {
  const raw = (url || "").trim();
  if (!raw) return "allow";
  const lower = raw.toLowerCase();
  if (lower.startsWith("about:") || lower.startsWith("data:") || lower.startsWith("blob:") || lower.startsWith("javascript:")) {
    return "allow";
  }
  if (lower.startsWith("vnd.youtube:") || lower.startsWith("youtube:")) {
    return "external";
  }
  const cleanOrigin = (apiOrigin || "").trim().replace(/\/$/, "").toLowerCase();
  if (cleanOrigin && lower.startsWith(`${cleanOrigin}/yt-player`)) {
    return "allow";
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return "external";
    if (host === "accounts.google.com") return "external";
    if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com" || host.endsWith(".youtube-nocookie.com")) {
      if (path.startsWith("/embed/") || path.startsWith("/iframe_api") || path.startsWith("/s/player/") || path.startsWith("/generate_204") || path.startsWith("/api/")) {
        return "allow";
      }
      return "external";
    }
    if (host === "s.ytimg.com" || host === "i.ytimg.com" || host === "i9.ytimg.com" || host.endsWith(".googlevideo.com")) {
      return "allow";
    }
  } catch {
    return "allow";
  }
  return "allow";
}

export function externalYoutubeUrl(url: string, videoId: string): string {
  const raw = (url || "").trim();
  if (/^https?:\/\//i.test(raw) || /^vnd\.youtube:/i.test(raw)) return raw;
  const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `https://www.youtube.com/watch?v=${encodeURIComponent(safeId)}`;
}

/**
 * After a user seeks to `targetSec`, YouTube can emit 1-2 stale ticks at the
 * pre-seek timestamp before the new buffer lands. Ignore those stale ticks during
 * the grace window so the scrubber never snaps back.
 */
export function shouldIgnoreStaleTickAfterSeek(
  tickSec: number,
  targetSec: number | null,
  nowMs: number,
  graceUntilMs: number,
): boolean {
  if (targetSec === null || nowMs >= graceUntilMs) return false;
  if (!Number.isFinite(tickSec)) return true;
  return Math.abs(tickSec - targetSec) > 3;
}
