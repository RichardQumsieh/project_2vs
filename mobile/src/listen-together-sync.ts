export type TogetherMedia =
  | {
      kind: "youtube";
      videoId: string;
      title: string;
      artist: string;
      artworkUrl?: string;
      durationMs?: number;
    }
  | {
      kind: "generated";
      trackId: string;
      title: string;
      artist: string;
      artworkUrl?: string;
      durationMs?: number;
    };

export type TogetherControlMode = "host-only" | "everyone";

export type TogetherRepeatMode = "off" | "all" | "one";

export type TogetherQueueState = {
  playlistId?: string;
  playlistName?: string;
  items: TogetherMedia[];
  currentIndex: number;
  shuffle: boolean;
  repeat: TogetherRepeatMode;
  shuffleOrder?: number[];
};

export type TogetherParticipant = {
  userId: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string | null;
  joinedAt: number;
  buffering: boolean;
  lastSeenAt: number;
};

export type TogetherPlaybackState = {
  playing: boolean;
  positionMs: number;
  anchorServerMs: number;
  playbackRate: number;
  seq: number;
  updatedBy: string;
};

export type TogetherSession = {
  id: string;
  conversationId: string;
  hostUserId: string;
  controlMode: TogetherControlMode;
  media: TogetherMedia;
  playback: TogetherPlaybackState;
  queue?: TogetherQueueState;
  participants: TogetherParticipant[];
  createdAt: number;
  updatedAt: number;
};

export type TogetherReactionEvent = {
  id: string;
  sessionId: string;
  conversationId: string;
  userId: string;
  displayName?: string;
  emoji: string;
  serverNow: number;
};

export type ClockSample = {
  rttMs: number;
  offsetMs: number;
};

export type SyncCorrectionPlan = {
  action: "none" | "hold" | "nudge" | "seek" | "play" | "pause";
  driftMs: number;
  playbackRate: number;
  seekToMs?: number;
};

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Extracts an 11-char YouTube video ID from a raw ID or any standard YouTube URL. */
export function extractYoutubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProto);
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
      return YOUTUBE_ID_RE.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
      const v = url.searchParams.get("v");
      if (v && YOUTUBE_ID_RE.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live")) {
        return YOUTUBE_ID_RE.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Computes a clock offset sample from a ping/pong round-trip: serverNow ≈ clientNow + offsetMs. */
export function computeClockSample(
  clientSentAtMs: number,
  clientReceivedAtMs: number,
  serverNowMs: number,
): ClockSample {
  const rttMs = Math.max(0, clientReceivedAtMs - clientSentAtMs);
  const midpoint = clientSentAtMs + rttMs / 2;
  return {
    rttMs,
    offsetMs: serverNowMs - midpoint,
  };
}

/**
 * Estimates serverClockOffsetMs from recent ping samples.
 * Keeps the lowest-RTT half to reject network jitter spikes and returns the median offset.
 */
export function estimateServerClockOffsetMs(samples: readonly ClockSample[]): number {
  if (samples.length === 0) return 0;
  const sortedByRtt = [...samples].sort((a, b) => a.rttMs - b.rttMs);
  const keepCount = Math.max(1, Math.ceil(sortedByRtt.length / 2));
  const best = sortedByRtt.slice(0, keepCount).map((s) => s.offsetMs).sort((a, b) => a - b);
  const mid = Math.floor(best.length / 2);
  if (best.length % 2 === 1) return best[mid];
  return (best[mid - 1] + best[mid]) / 2;
}

/** Computes the host-authoritative target playback position at estimatedServerNowMs. */
export function computeExpectedPositionMs(
  playback: Pick<TogetherPlaybackState, "playing" | "positionMs" | "anchorServerMs" | "playbackRate">,
  estimatedServerNowMs: number,
  durationMs?: number,
): number {
  const base = Number.isFinite(playback.positionMs) ? Math.max(0, playback.positionMs) : 0;
  const elapsed = playback.playing ? Math.max(0, estimatedServerNowMs - playback.anchorServerMs) : 0;
  const rate = Number.isFinite(playback.playbackRate) && playback.playbackRate > 0 ? playback.playbackRate : 1;
  const raw = base + elapsed * rate;
  if (durationMs && durationMs > 0) return Math.min(raw, durationMs);
  return raw;
}

export const SYNC_DEADBAND_MS = 250;
export const SYNC_SEEK_THRESHOLD_MS = 1500;
export const SYNC_SEEK_COOLDOWN_MS = 2500;
export const SYNC_MAX_NUDGE = 0.06;

/**
 * Plans how a follower's local player should converge onto the host clock:
 * - While locally buffering: hold (do not fight the buffer or cause group-wide stutter).
 * - On play/pause mismatch: align play state, seeking only if drift > 1.5s.
 * - Within 250ms: no correction (rate = 1).
 * - Between 250ms and 1.5s: smooth playback-rate nudge (0.94x..1.06x) if supported, else no micro-seek.
 * - Above 1.5s: clean seek (respecting cooldown to prevent seek loops).
 */
export function planSyncCorrection(input: {
  localPositionMs: number;
  localPlaying: boolean;
  localBuffering: boolean;
  expectedPositionMs: number;
  targetPlaying: boolean;
  lastSeekAtMs: number;
  nowMs: number;
  supportsRateNudge: boolean;
  /** Optional raw YouTube IFrame state (1 = PLAYING). When provided, drift correction only runs while PLAYING. */
  playerState?: number | null;
}): SyncCorrectionPlan {
  const driftMs = input.expectedPositionMs - input.localPositionMs;

  if (input.localBuffering) {
    return { action: "hold", driftMs, playbackRate: 1 };
  }

  // Only drift-correct while the player is actually PLAYING (state 1).
  if (
    input.targetPlaying &&
    input.localPlaying &&
    input.playerState !== undefined &&
    input.playerState !== null &&
    input.playerState !== 1
  ) {
    return { action: "hold", driftMs, playbackRate: 1 };
  }

  if (input.localPlaying !== input.targetPlaying) {
    // Respect the seek cooldown here too: a play/pause mismatch that repeats every
    // tick (e.g. a player stuck re-buffering) must not turn into a seek storm.
    const needsSeek =
      Math.abs(driftMs) > SYNC_SEEK_THRESHOLD_MS &&
      input.nowMs - input.lastSeekAtMs >= SYNC_SEEK_COOLDOWN_MS;
    return {
      action: input.targetPlaying ? "play" : "pause",
      driftMs,
      playbackRate: 1,
      ...(needsSeek ? { seekToMs: Math.max(0, input.expectedPositionMs) } : {}),
    };
  }

  if (!input.targetPlaying) {
    if (Math.abs(driftMs) > SYNC_SEEK_THRESHOLD_MS && input.nowMs - input.lastSeekAtMs >= SYNC_SEEK_COOLDOWN_MS) {
      return {
        action: "seek",
        driftMs,
        playbackRate: 1,
        seekToMs: Math.max(0, input.expectedPositionMs),
      };
    }
    return { action: "none", driftMs, playbackRate: 1 };
  }

  const absDrift = Math.abs(driftMs);
  if (absDrift <= SYNC_DEADBAND_MS) {
    return { action: "none", driftMs, playbackRate: 1 };
  }

  if (absDrift > SYNC_SEEK_THRESHOLD_MS) {
    if (input.nowMs - input.lastSeekAtMs >= SYNC_SEEK_COOLDOWN_MS) {
      return {
        action: "seek",
        driftMs,
        playbackRate: 1,
        seekToMs: Math.max(0, input.expectedPositionMs),
      };
    }
    if (input.supportsRateNudge) {
      const nudge = Math.max(-SYNC_MAX_NUDGE, Math.min(SYNC_MAX_NUDGE, driftMs / 4000));
      return { action: "nudge", driftMs, playbackRate: Number((1 + nudge).toFixed(3)) };
    }
    return { action: "hold", driftMs, playbackRate: 1 };
  }

  if (input.supportsRateNudge) {
    const nudge = Math.max(-SYNC_MAX_NUDGE, Math.min(SYNC_MAX_NUDGE, driftMs / 4000));
    return { action: "nudge", driftMs, playbackRate: Number((1 + nudge).toFixed(3)) };
  }

  return { action: "none", driftMs, playbackRate: 1 };
}


export const TOGETHER_ECHO_GRACE_MS = 4000;

/**
 * Returns true when this client should not run follower drift correction:
 * - The host is authoritative for its own updates.
 * - Any participant in "everyone" mode who just sent a control action ignores
 *   the server echo for a short grace window so a seek never fires twice.
 */
export function shouldSkipFollowerSync(input: {
  hostUserId: string;
  selfUserId: string | null | undefined;
  updatedBy: string;
  lastLocalControlAtMs: number;
  nowMs: number;
  echoGraceMs?: number;
}): boolean {
  if (!input.selfUserId) return false;
  if (input.hostUserId === input.selfUserId && input.updatedBy === input.selfUserId) {
    return true;
  }
  if (
    input.updatedBy === input.selfUserId &&
    input.lastLocalControlAtMs > 0 &&
    input.nowMs - input.lastLocalControlAtMs < (input.echoGraceMs ?? TOGETHER_ECHO_GRACE_MS)
  ) {
    return true;
  }
  return false;
}

export function canControlTogetherSession(
  session: Pick<TogetherSession, "hostUserId" | "controlMode" | "participants"> | null | undefined,
  userId: string | null | undefined,
): boolean {
  if (!session || !userId) return false;
  if (session.hostUserId === userId) return true;
  if (session.controlMode !== "everyone") return false;
  return session.participants.some((p) => p.userId === userId);
}

export function isHostBuffering(session: Pick<TogetherSession, "hostUserId" | "participants"> | null | undefined): boolean {
  if (!session) return false;
  return Boolean(session.participants.find((p) => p.userId === session.hostUserId)?.buffering);
}

/** Only the host may swap the session track (e.g. moving through a Blend queue). */
export function canChangeTogetherMedia(
  session: Pick<TogetherSession, "hostUserId"> | null | undefined,
  userId: string | null | undefined,
): boolean {
  return Boolean(session && userId && session.hostUserId === userId);
}

/** Stable identity of the current media, so players reload when the host changes the track. */
export function togetherMediaKey(media: TogetherMedia | null | undefined): string {
  if (!media) return "";
  return media.kind === "youtube" ? "yt:" + media.videoId : "gen:" + media.trackId;
}

export function buildTogetherMediaFrame(sessionId: string, media: TogetherMedia): Record<string, unknown> {
  return { type: "together:media", sessionId, media };
}

export type TogetherChatMessage = {
  id: string;
  sessionId: string;
  conversationId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  body: string;
  createdAt: string;
};

/** Expanded, wholesome reaction set for Listen Together sessions. */
export const TOGETHER_REACTIONS = [
  "❤️",
  "🔥",
  "🎵",
  "🎶",
  "✨",
  "👏",
  "🙌",
  "😍",
  "😂",
  "🤩",
  "🥳",
  "🎧",
  "💃",
  "🕺",
  "🌟",
  "💯",
] as const;

/** Deduplicate and append a session chat message while keeping chronological order. */
export function mergeTogetherChatMessage(
  existing: TogetherChatMessage[],
  incoming: TogetherChatMessage,
): TogetherChatMessage[] {
  if (existing.some((m) => m.id === incoming.id)) return existing;
  return [...existing, incoming];
}

/**
 * Host heartbeat guard for YouTube. While the embedded player is buffering, cued,
 * or freshly reloaded it can report 0 or a stale time. Publishing that would drag
 * every follower back (seek storm). Skip heartbeats that are not trustworthy.
 */
export function shouldSendYoutubeHeartbeat(input: {
  reportedPlaying: boolean;
  playerState: number | null;
  positionMs: number;
  lastHeartbeatPositionMs: number | null;
  expectedPositionMs: number;
}): boolean {
  if (!input.reportedPlaying) return false;
  // 1 = playing. Anything else (buffering 3, paused 2, cued 5, unstarted -1) is not a clock.
  if (input.playerState !== null && input.playerState !== 1) return false;
  if (input.positionMs <= 0 && input.expectedPositionMs > 3000) return false;
  if (
    input.lastHeartbeatPositionMs !== null &&
    input.positionMs + 4000 < input.lastHeartbeatPositionMs &&
    input.expectedPositionMs > input.lastHeartbeatPositionMs - 4000
  ) {
    // Position jumped far backwards without anyone seeking: treat as a glitch.
    return false;
  }
  return true;
}

/** Case- and accent-insensitive match for filtering the Studio library locally. */
export function studioSongMatchesQuery(
  song: { title?: string | null; arrangement?: { title?: string | null; genre?: string | null; mood?: string | null } | null },
  query: string,
): boolean {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const q = normalize(query);
  if (!q) return true;
  const haystack = [song.title, song.arrangement?.title, song.arrangement?.genre, song.arrangement?.mood]
    .filter((v): v is string => typeof v === "string")
    .map(normalize)
    .join(" ");
  return q.split(" ").every((word) => haystack.includes(word));
}

/** Short "3 days ago"-style age label for YouTube search results, so fresh uploads are visible. */
export function formatPublishedAge(publishedAt: string | null | undefined, nowMs: number, lang: "en" | "ar" = "en"): string | null {
  if (!publishedAt) return null;
  const at = Date.parse(publishedAt);
  if (!Number.isFinite(at)) return null;
  const diff = Math.max(0, nowMs - at);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const units: Array<[number, string, string, string, string]> = [
    [365 * day, "year", "years", "سنة", "سنوات"],
    [30 * day, "month", "months", "شهر", "أشهر"],
    [7 * day, "week", "weeks", "أسبوع", "أسابيع"],
    [day, "day", "days", "يوم", "أيام"],
    [hour, "hour", "hours", "ساعة", "ساعات"],
    [minute, "minute", "minutes", "دقيقة", "دقائق"],
  ];
  for (const [size, one, many, arOne, arMany] of units) {
    if (diff >= size) {
      const n = Math.floor(diff / size);
      if (lang === "ar") return "قبل " + n + " " + (n === 1 ? arOne : arMany);
      return n + " " + (n === 1 ? one : many) + " ago";
    }
  }
  return lang === "ar" ? "الآن" : "Just now";
}
