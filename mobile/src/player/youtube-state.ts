/**
 * Pure YouTube IFrame error classification, playback-state mapping, end-guard,
 * external URL routing, authoritative seek state machine, and stall recovery ladder.
 */

export const YOUTUBE_EMBED_BLOCKED_ERRORS = new Set([101, 150, 152, 153]);
export const YOUTUBE_SKIP_ERRORS = YOUTUBE_EMBED_BLOCKED_ERRORS;
export const YOUTUBE_FATAL_ERRORS = new Set([2, 100, 101, 150, 152, 153]);
export const DEFAULT_YOUTUBE_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const YOUTUBE_SEEK_GRACE_MS = 7500;
export const YOUTUBE_SEEK_DEBOUNCE_MS = 180;
export const YOUTUBE_SEEK_BUFFERING_DELTA_SEC = 3;

export const STALL_NUDGE_MS = 5500;
export const STALL_LOAD_IN_PLACE_MS = 6500;
export const STALL_RELOAD_WEBVIEW_MS = 7500;
export const STALL_GIVE_UP_MS = 9000;

export function classifyYoutubeError(code: number): "embed_blocked" | "not_found" | "transient" {
  if (YOUTUBE_EMBED_BLOCKED_ERRORS.has(code)) return "embed_blocked";
  if (code === 100) return "not_found";
  return "transient";
}

/**
 * Only 2 (invalid param), 100 (not found/private), and 101/150/152/153 (embed blocked)
 * are fatal. Code 5 (HTML5 player error) and any other code are recoverable.
 */
export function isFatalYoutubeError(code: number): boolean {
  return YOUTUBE_FATAL_ERRORS.has(code);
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

export type YoutubeSeekState = {
  inFlightTargetSec: number | null;
  inFlightSinceMs: number;
  lastSeekSentAtMs: number;
  graceUntilMs: number;
};

export function createYoutubeSeekState(): YoutubeSeekState {
  return {
    inFlightTargetSec: null,
    inFlightSinceMs: 0,
    lastSeekSentAtMs: 0,
    graceUntilMs: 0,
  };
}

export type YoutubeSeekPlan = {
  action: "seek" | "debounce" | "ignore";
  targetSec: number;
  nextState: YoutubeSeekState;
};

/**
 * Authoritative seek planner:
 * - Never fires a duplicate seek to the same region while a seek is already in flight.
 * - Never lets a non-explicit (sync/drift) seek interrupt BUFFERING (3).
 * - Allows explicit user seeks to redirect buffering when the target differs significantly (>3s).
 * - Debounces rapid consecutive seeks within `debounceMs` to prevent seek storms.
 */
export function planYoutubeSeek(
  state: YoutubeSeekState,
  input: {
    targetSec: number;
    playerState: number | null;
    nowMs: number;
    explicitUserSeek: boolean;
    debounceMs?: number;
    graceMs?: number;
    minDeltaWhileBufferingSec?: number;
  },
): YoutubeSeekPlan {
  const safeTarget = Number.isFinite(input.targetSec) ? Math.max(0, input.targetSec) : 0;
  const debounceMs = input.debounceMs ?? YOUTUBE_SEEK_DEBOUNCE_MS;
  const graceMs = input.graceMs ?? YOUTUBE_SEEK_GRACE_MS;
  const minDelta = input.minDeltaWhileBufferingSec ?? YOUTUBE_SEEK_BUFFERING_DELTA_SEC;
  const isBuffering = input.playerState === 3;

  // Never let a background sync correction interrupt an active buffer or in-flight seek.
  if (!input.explicitUserSeek && (isBuffering || state.inFlightTargetSec !== null)) {
    return { action: "ignore", targetSec: safeTarget, nextState: state };
  }

  // Already seeking to virtually the same timestamp: let the current buffer land.
  if (
    state.inFlightTargetSec !== null &&
    Math.abs(safeTarget - state.inFlightTargetSec) <= minDelta &&
    input.nowMs < state.graceUntilMs
  ) {
    return { action: "ignore", targetSec: safeTarget, nextState: state };
  }

  // Coalesce rapid seeks within the debounce window.
  if (state.lastSeekSentAtMs > 0 && input.nowMs - state.lastSeekSentAtMs < debounceMs) {
    return {
      action: "debounce",
      targetSec: safeTarget,
      nextState: {
        ...state,
        inFlightTargetSec: safeTarget,
        graceUntilMs: Math.max(state.graceUntilMs, input.nowMs + graceMs),
      },
    };
  }

  return {
    action: "seek",
    targetSec: safeTarget,
    nextState: {
      inFlightTargetSec: safeTarget,
      inFlightSinceMs: input.nowMs,
      lastSeekSentAtMs: input.nowMs,
      graceUntilMs: input.nowMs + graceMs,
    },
  };
}

/**
 * Updates seek-in-flight state when a tick or state event arrives from YouTube.
 * Keeps `inFlightTargetSec` alive while BUFFERING (3) so stall recovery knows the target,
 * and clears it once PLAYING (1) lands near the target (or grace expires while playing).
 */
export function settleYoutubeSeek(
  state: YoutubeSeekState,
  input: { tickSec: number; playerState: number | null; nowMs: number },
): YoutubeSeekState {
  if (state.inFlightTargetSec === null) return state;
  if (input.playerState === 1) {
    if (Number.isFinite(input.tickSec) && Math.abs(input.tickSec - state.inFlightTargetSec) <= 3) {
      return { ...state, inFlightTargetSec: null, inFlightSinceMs: 0, graceUntilMs: 0 };
    }
    if (input.nowMs >= state.graceUntilMs) {
      return { ...state, inFlightTargetSec: null, inFlightSinceMs: 0, graceUntilMs: 0 };
    }
  }
  return state;
}

export type StallRecoveryAction = "none" | "nudge" | "load_in_place" | "reload_webview" | "give_up";

export type StallRecoveryPlan = {
  action: StallRecoveryAction;
  nextStage: number;
  targetSec: number;
  resetProgress: boolean;
};

/**
 * Escalating recovery ladder for YouTube playback stalls (including stuck long-offset seeks):
 *   Stage 0 -> wait (5.5s) -> Stage 1: nudge seekTo at current/target time
 *   Stage 1 -> wait (6.5s) -> Stage 2: in-place loadVideoById at current/target time
 *   Stage 2 -> wait (7.5s) -> Stage 3: reload WebView with ?start=<sec>
 *   Stage 3 -> wait (9.0s) -> Stage 4: surface recoverable error (Try again / Open in YouTube)
 * Never declares fatal on buffering alone; resets to Stage 0 as soon as playback advances.
 */
export function planStallRecovery(input: {
  desiredPlaying: boolean;
  playerState: number | null;
  currentTimeSec: number;
  seekTargetSec: number | null;
  lastProgressAtMs: number;
  lastProgressTimeSec: number;
  recoveryStage: number;
  lastRecoveryAtMs: number;
  nowMs: number;
}): StallRecoveryPlan {
  const safeCurrent = Number.isFinite(input.currentTimeSec) ? Math.max(0, input.currentTimeSec) : 0;
  const targetSec = Math.max(0, input.seekTargetSec !== null && Number.isFinite(input.seekTargetSec) ? input.seekTargetSec : safeCurrent);

  if (!input.desiredPlaying || input.playerState === 2 || input.playerState === 0) {
    return { action: "none", nextStage: 0, targetSec, resetProgress: false };
  }

  // Actively playing and time is advancing: healthy playback, reset recovery ladder.
  if (input.playerState === 1 && Math.abs(safeCurrent - input.lastProgressTimeSec) >= 0.25) {
    return { action: "none", nextStage: 0, targetSec: safeCurrent, resetProgress: true };
  }

  const stalledForMs = Math.max(0, input.nowMs - input.lastProgressAtMs);
  const sinceLastRecoveryMs = Math.max(0, input.nowMs - input.lastRecoveryAtMs);

  if (input.recoveryStage <= 0) {
    if (stalledForMs >= STALL_NUDGE_MS) {
      return { action: "nudge", nextStage: 1, targetSec, resetProgress: false };
    }
    return { action: "none", nextStage: 0, targetSec, resetProgress: false };
  }

  if (input.recoveryStage === 1) {
    if (sinceLastRecoveryMs >= STALL_LOAD_IN_PLACE_MS) {
      return { action: "load_in_place", nextStage: 2, targetSec, resetProgress: false };
    }
    return { action: "none", nextStage: 1, targetSec, resetProgress: false };
  }

  if (input.recoveryStage === 2) {
    if (sinceLastRecoveryMs >= STALL_RELOAD_WEBVIEW_MS) {
      return { action: "reload_webview", nextStage: 3, targetSec, resetProgress: false };
    }
    return { action: "none", nextStage: 2, targetSec, resetProgress: false };
  }

  if (input.recoveryStage === 3) {
    if (sinceLastRecoveryMs >= STALL_GIVE_UP_MS) {
      return { action: "give_up", nextStage: 4, targetSec, resetProgress: false };
    }
    return { action: "none", nextStage: 3, targetSec, resetProgress: false };
  }

  return { action: "none", nextStage: input.recoveryStage, targetSec, resetProgress: false };
}
