/** Unified studio player types. One queue covers every playable source. */

export type PlayerSource = "neural" | "device" | "import" | "youtube" | "itunes";

export type RepeatMode = "off" | "all" | "one";

export type PlayerTrack = {
  id: string;
  source: PlayerSource;
  title: string;
  artist: string;
  artworkUrl?: string;
  uri?: string;
  videoId?: string;
  durationMs?: number;
  songId?: string;
  previewUrl?: string;
};

export type QueueState = {
  items: PlayerTrack[];
  index: number;
  order: number[];
  orderPos: number;
  shuffle: boolean;
  repeat: RepeatMode;
  playing: boolean;
  positionMs: number;
  durationMs: number;
};

export type HistoryEntry = {
  track: PlayerTrack;
  positionMs: number;
  playedAt: string;
};

export type PlayerSnapshot = {
  version: 1;
  queue: QueueState;
  history: HistoryEntry[];
  liked: PlayerTrack[];
};

export type PlayerError = {
  message: string;
  retryable: boolean;
};

export const PREVIOUS_RESTART_MS = 3000;
export const HISTORY_LIMIT = 80;
export const LIKED_LIMIT = 120;
export const POSITION_SAVE_MS = 5000;
