/** Pure queue, shuffle, repeat, history, and resume helpers. No native audio. */

import {
  HISTORY_LIMIT,
  LIKED_LIMIT,
  PREVIOUS_RESTART_MS,
  type HistoryEntry,
  type PlayerSnapshot,
  type PlayerTrack,
  type QueueState,
  type RepeatMode,
} from "./types";

export function emptyQueue(): QueueState {
  return {
    items: [],
    index: -1,
    order: [],
    orderPos: -1,
    shuffle: false,
    repeat: "off",
    playing: false,
    positionMs: 0,
    durationMs: 0,
  };
}

export function emptySnapshot(): PlayerSnapshot {
  return { version: 1, queue: emptyQueue(), history: [], liked: [] };
}

export function currentTrack(state: QueueState): PlayerTrack | null {
  if (state.index < 0 || state.index >= state.items.length) return null;
  return state.items[state.index] ?? null;
}

function sequentialOrder(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

export function buildOrder(count: number, currentIndex: number, shuffle: boolean, random: () => number = Math.random): number[] {
  if (count <= 0) return [];
  if (!shuffle) return sequentialOrder(count);
  const rest = sequentialOrder(count).filter((index) => index !== currentIndex);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = rest[i]!;
    rest[i] = rest[j]!;
    rest[j] = swap;
  }
  return currentIndex >= 0 && currentIndex < count ? [currentIndex, ...rest] : rest;
}

function withCurrent(state: QueueState, index: number, patch: Partial<QueueState> = {}): QueueState {
  const item = index >= 0 ? state.items[index] : undefined;
  const order = state.order.length === state.items.length ? state.order : sequentialOrder(state.items.length);
  const orderPos = Math.max(0, order.indexOf(index));
  return {
    ...state,
    ...patch,
    index,
    order,
    orderPos: index < 0 ? -1 : orderPos,
    positionMs: patch.positionMs ?? 0,
    durationMs: patch.durationMs ?? item?.durationMs ?? 0,
  };
}

export function playNow(state: QueueState, tracks: PlayerTrack[], startIndex = 0, random: () => number = Math.random): QueueState {
  const items = tracks.filter((track) => Boolean(track?.id));
  if (!items.length) return emptyQueue();
  const index = Math.max(0, Math.min(items.length - 1, startIndex));
  const order = buildOrder(items.length, index, state.shuffle, random);
  return {
    ...state,
    items,
    index,
    order,
    orderPos: Math.max(0, order.indexOf(index)),
    playing: true,
    positionMs: 0,
    durationMs: items[index]?.durationMs ?? 0,
  };
}

export function playNextInQueue(state: QueueState, track: PlayerTrack): QueueState {
  if (!track?.id) return state;
  if (state.items.length === 0) return playNow(state, [track], 0);
  const insertAt = Math.min(state.items.length, Math.max(0, state.index + 1));
  const items = [...state.items.slice(0, insertAt), track, ...state.items.slice(insertAt)];
  const index = state.index >= insertAt ? state.index + 1 : state.index;
  const order = buildOrder(items.length, index, state.shuffle);
  return { ...state, items, index, order, orderPos: Math.max(0, order.indexOf(index)) };
}

export function addToQueue(state: QueueState, track: PlayerTrack): QueueState {
  if (!track?.id) return state;
  if (state.items.length === 0) return playNow({ ...state, playing: false }, [track], 0);
  const items = [...state.items, track];
  const order = state.shuffle ? [...state.order, items.length - 1] : sequentialOrder(items.length);
  return { ...state, items, order };
}

export function reorderQueue(state: QueueState, from: number, to: number): QueueState {
  if (from === to || from < 0 || to < 0 || from >= state.items.length || to >= state.items.length) return state;
  const items = [...state.items];
  const [moved] = items.splice(from, 1);
  if (!moved) return state;
  items.splice(to, 0, moved);
  let index = state.index;
  if (state.index === from) index = to;
  else if (from < state.index && to >= state.index) index -= 1;
  else if (from > state.index && to <= state.index) index += 1;
  const order = buildOrder(items.length, index, state.shuffle);
  return { ...state, items, index, order, orderPos: Math.max(0, order.indexOf(index)) };
}

export function removeFromQueue(state: QueueState, at: number): QueueState {
  if (at < 0 || at >= state.items.length) return state;
  const items = state.items.filter((_, index) => index !== at);
  if (!items.length) return { ...emptyQueue(), shuffle: state.shuffle, repeat: state.repeat };
  let index = state.index;
  let playing = state.playing;
  let positionMs = state.positionMs;
  if (at < state.index) index -= 1;
  else if (at === state.index) {
    index = Math.min(at, items.length - 1);
    positionMs = 0;
  }
  const order = buildOrder(items.length, index, state.shuffle);
  return {
    ...state,
    items,
    index,
    order,
    orderPos: Math.max(0, order.indexOf(index)),
    playing,
    positionMs,
    durationMs: items[index]?.durationMs ?? 0,
  };
}

export function clearQueue(state: QueueState): QueueState {
  return { ...emptyQueue(), shuffle: state.shuffle, repeat: state.repeat };
}

export function toggleShuffle(state: QueueState, random: () => number = Math.random): QueueState {
  const shuffle = !state.shuffle;
  const order = buildOrder(state.items.length, state.index, shuffle, random);
  return { ...state, shuffle, order, orderPos: state.index < 0 ? -1 : Math.max(0, order.indexOf(state.index)) };
}

export function cycleRepeat(state: QueueState): QueueState {
  const next: RepeatMode = state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
  return { ...state, repeat: next };
}

export function setRepeat(state: QueueState, repeat: RepeatMode): QueueState {
  return { ...state, repeat };
}

export function setQueuePosition(state: QueueState, positionMs: number, durationMs?: number): QueueState {
  const duration = durationMs && durationMs > 0 ? durationMs : state.durationMs;
  const position = Math.max(0, duration > 0 ? Math.min(duration, positionMs) : positionMs);
  return { ...state, positionMs: position, durationMs: duration };
}

export function setQueuePlaying(state: QueueState, playing: boolean): QueueState {
  return { ...state, playing };
}

function indexAtOrder(state: QueueState, orderPos: number): number {
  if (!state.order.length) return -1;
  const wrapped = ((orderPos % state.order.length) + state.order.length) % state.order.length;
  return state.order[wrapped] ?? -1;
}

export function goNext(state: QueueState): QueueState {
  if (!state.items.length) return state;
  if (state.repeat === "one") return withCurrent(state, state.index, { playing: true, positionMs: 0 });
  const nextPos = state.orderPos + 1;
  if (nextPos >= state.order.length) {
    if (state.repeat === "all") return withCurrent(state, indexAtOrder(state, 0), { playing: true, positionMs: 0 });
    return { ...state, playing: false, positionMs: state.durationMs };
  }
  return withCurrent(state, indexAtOrder(state, nextPos), { playing: true, positionMs: 0 });
}

export function goPrevious(state: QueueState): { state: QueueState; restart: boolean } {
  if (!state.items.length) return { state, restart: false };
  if (state.positionMs > PREVIOUS_RESTART_MS) {
    return { state: { ...state, positionMs: 0 }, restart: true };
  }
  const prevPos = state.orderPos - 1;
  if (prevPos < 0) {
    if (state.repeat === "all") {
      return { state: withCurrent(state, indexAtOrder(state, state.order.length - 1), { playing: true, positionMs: 0 }), restart: false };
    }
    return { state: { ...state, positionMs: 0 }, restart: true };
  }
  return { state: withCurrent(state, indexAtOrder(state, prevPos), { playing: true, positionMs: 0 }), restart: false };
}

export function advanceOnEnd(state: QueueState): QueueState {
  if (state.repeat === "one") return withCurrent(state, state.index, { playing: true, positionMs: 0 });
  return goNext({ ...state, positionMs: state.durationMs });
}

export function recordHistory(history: HistoryEntry[], track: PlayerTrack, positionMs: number, playedAt = new Date().toISOString()): HistoryEntry[] {
  const next: HistoryEntry = { track, positionMs: Math.max(0, positionMs), playedAt };
  return [next, ...history.filter((row) => row.track.id !== track.id)].slice(0, HISTORY_LIMIT);
}

export function historyPosition(history: HistoryEntry[], trackId: string): number {
  return history.find((row) => row.track.id === trackId)?.positionMs ?? 0;
}

export function toggleLiked(liked: PlayerTrack[], track: PlayerTrack): PlayerTrack[] {
  if (liked.some((row) => row.id === track.id)) return liked.filter((row) => row.id !== track.id);
  return [track, ...liked].slice(0, LIKED_LIMIT);
}

export function isLiked(liked: PlayerTrack[], trackId: string | undefined): boolean {
  return Boolean(trackId && liked.some((row) => row.id === trackId));
}

export function restorePaused(snapshot: PlayerSnapshot): PlayerSnapshot {
  const queue = snapshot.queue ?? emptyQueue();
  const items = Array.isArray(queue.items) ? queue.items.filter((track) => track && typeof track.id === "string") : [];
  const index = items.length ? Math.max(0, Math.min(items.length - 1, queue.index)) : -1;
  const order = Array.isArray(queue.order) && queue.order.length === items.length ? queue.order : sequentialOrder(items.length);
  return {
    version: 1,
    history: Array.isArray(snapshot.history) ? snapshot.history.slice(0, HISTORY_LIMIT) : [],
    liked: Array.isArray(snapshot.liked) ? snapshot.liked.slice(0, LIKED_LIMIT) : [],
    queue: {
      ...emptyQueue(),
      ...queue,
      items,
      index,
      order,
      orderPos: index < 0 ? -1 : Math.max(0, order.indexOf(index)),
      playing: false,
      positionMs: Math.max(0, queue.positionMs || 0),
      durationMs: Math.max(0, queue.durationMs || items[index]?.durationMs || 0),
      shuffle: Boolean(queue.shuffle),
      repeat: queue.repeat === "all" || queue.repeat === "one" ? queue.repeat : "off",
    },
  };
}

export function parseSnapshot(raw: unknown): PlayerSnapshot {
  if (!raw || typeof raw !== "object") return emptySnapshot();
  const row = raw as Partial<PlayerSnapshot>;
  return restorePaused({
    version: 1,
    queue: (row.queue as QueueState) ?? emptyQueue(),
    history: Array.isArray(row.history) ? row.history as HistoryEntry[] : [],
    liked: Array.isArray(row.liked) ? row.liked as PlayerTrack[] : [],
  });
}

export function serializeSnapshot(snapshot: PlayerSnapshot): string {
  return JSON.stringify({
    version: 1,
    queue: { ...snapshot.queue, playing: false },
    history: snapshot.history,
    liked: snapshot.liked,
  });
}
