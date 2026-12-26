import type { TogetherMedia, TogetherQueueState, TogetherRepeatMode } from "./listen-together-sync";

export type ChatPlaylistItemInput =
  | {
      kind: "youtube";
      videoId: string;
      title: string;
      artist?: string;
      artworkUrl?: string;
      durationMs?: number;
    }
  | {
      kind: "generated";
      trackId: string;
      title: string;
      artist?: string;
      artworkUrl?: string;
      durationMs?: number;
    };

export type ChatPlaylistItem = {
  id: string;
  playlistId: string;
  kind: "youtube" | "generated";
  videoId?: string;
  trackId?: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  durationMs?: number;
  position: number;
  addedByUserId: string;
  addedByName: string;
  addedByAvatarUrl?: string | null;
  createdAt: string;
  voteCount: number;
  votedByMe: boolean;
  canRemove: boolean;
};

export type ChatPlaylist = {
  id: string;
  conversationId: string;
  name: string;
  description?: string;
  createdByUserId: string;
  createdByName: string;
  sortByVotes: boolean;
  trackCount: number;
  totalDurationMs: number;
  coverArtworks: string[];
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
  items: ChatPlaylistItem[];
};

export function playlistItemToTogetherMedia(item: ChatPlaylistItem): TogetherMedia | null {
  if (item.kind === "youtube" && item.videoId) {
    return {
      kind: "youtube",
      videoId: item.videoId,
      title: item.title,
      artist: item.artist,
      artworkUrl: item.artworkUrl,
      durationMs: item.durationMs,
    };
  }
  if (item.kind === "generated" && item.trackId) {
    return {
      kind: "generated",
      trackId: item.trackId,
      title: item.title,
      artist: item.artist,
      artworkUrl: item.artworkUrl,
      durationMs: item.durationMs,
    };
  }
  return null;
}

export function playlistToTogetherQueue(
  playlist: ChatPlaylist,
  opts?: { startIndex?: number; shuffle?: boolean; repeat?: TogetherRepeatMode },
): TogetherQueueState | null {
  const items: TogetherMedia[] = [];
  for (const it of playlist.items) {
    const media = playlistItemToTogetherMedia(it);
    if (media) items.push(media);
  }
  if (items.length === 0) return null;
  const startIndex = Math.max(0, Math.min(items.length - 1, opts?.startIndex ?? 0));
  return {
    playlistId: playlist.id,
    playlistName: playlist.name,
    items,
    currentIndex: startIndex,
    shuffle: opts?.shuffle ?? false,
    repeat: opts?.repeat ?? "off",
  };
}

export function reorderItemsLocally(
  items: ReadonlyArray<ChatPlaylistItem>,
  fromIndex: number,
  toIndex: number,
): ChatPlaylistItem[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((it, idx) => ({ ...it, position: idx }));
}

export function formatPlaylistDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const totalSec = Math.round(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs < 10 ? "0" : ""}${secs}s`;
  return `${secs}s`;
}

export function formatTrackDuration(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function computeSoloNextIndex(params: {
  length: number;
  currentIndex: number;
  shuffle: boolean;
  repeat: TogetherRepeatMode;
  direction: "next" | "prev" | "auto";
}): number | null {
  const { length, currentIndex, shuffle, repeat, direction } = params;
  if (length <= 0) return null;
  if (direction === "auto" && repeat === "one") return currentIndex;
  if (shuffle && length > 1 && direction !== "prev") {
    let pick = Math.floor(Math.random() * length);
    if (pick === currentIndex) pick = (currentIndex + 1) % length;
    return pick;
  }
  if (direction === "prev") {
    if (currentIndex > 0) return currentIndex - 1;
    return repeat === "all" ? length - 1 : 0;
  }
  if (currentIndex + 1 < length) return currentIndex + 1;
  return repeat === "all" ? 0 : null;
}
