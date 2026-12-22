import { describe, expect, it } from "vitest";
import {
  addToQueue,
  advanceOnEnd,
  clearQueue,
  currentTrack,
  cycleRepeat,
  emptyQueue,
  emptySnapshot,
  goNext,
  goPrevious,
  historyPosition,
  parseSnapshot,
  playNextInQueue,
  playNow,
  recordHistory,
  removeFromQueue,
  reorderQueue,
  restorePaused,
  serializeSnapshot,
  setQueuePosition,
  toggleShuffle,
} from "./queue-store";
import type { PlayerTrack } from "./types";

const track = (id: string, source: PlayerTrack["source"] = "neural"): PlayerTrack => ({
  id,
  source,
  title: id,
  artist: "Studio",
  uri: `file://${id}.mp3`,
});

describe("unified player queue", () => {
  it("plays now, queues next, appends, reorders, removes, and clears", () => {
    let state = playNow(emptyQueue(), [track("a"), track("b"), track("c")], 0);
    expect(currentTrack(state)?.id).toBe("a");
    state = playNextInQueue(state, track("n"));
    expect(state.items.map((row) => row.id)).toEqual(["a", "n", "b", "c"]);
    state = addToQueue(state, track("z"));
    expect(state.items.at(-1)?.id).toBe("z");
    state = reorderQueue(state, 4, 1);
    expect(state.items.map((row) => row.id)).toEqual(["a", "z", "n", "b", "c"]);
    expect(currentTrack(state)?.id).toBe("a");
    state = removeFromQueue(state, 1);
    expect(state.items.map((row) => row.id)).toEqual(["a", "n", "b", "c"]);
    state = clearQueue(state);
    expect(state.items).toEqual([]);
    expect(state.index).toBe(-1);
  });

  it("advances, wraps with repeat all, and restarts the same track with repeat one", () => {
    let state = playNow(emptyQueue(), [track("a"), track("b")], 1);
    state = goNext(state);
    expect(state.playing).toBe(false);
    state = cycleRepeat(playNow(emptyQueue(), [track("a"), track("b")], 1));
    expect(state.repeat).toBe("all");
    state = goNext(state);
    expect(currentTrack(state)?.id).toBe("a");
    state = cycleRepeat(state);
    expect(state.repeat).toBe("one");
    state = advanceOnEnd({ ...state, positionMs: 12000, durationMs: 12000 });
    expect(currentTrack(state)?.id).toBe("a");
    expect(state.positionMs).toBe(0);
    expect(state.playing).toBe(true);
  });

  it("restarts previous after three seconds and otherwise walks back", () => {
    let state = playNow(emptyQueue(), [track("a"), track("b")], 1);
    state = setQueuePosition(state, 4200, 20000);
    const restarted = goPrevious(state);
    expect(restarted.restart).toBe(true);
    expect(restarted.state.positionMs).toBe(0);
    expect(currentTrack(restarted.state)?.id).toBe("b");
    const back = goPrevious(setQueuePosition(restarted.state, 800, 20000));
    expect(back.restart).toBe(false);
    expect(currentTrack(back.state)?.id).toBe("a");
  });

  it("shuffles without losing the current item and restores a paused snapshot", () => {
    let state = playNow(emptyQueue(), [track("a"), track("b"), track("c")], 1);
    state = toggleShuffle(state, () => 0);
    expect(state.shuffle).toBe(true);
    expect(currentTrack(state)?.id).toBe("b");
    expect(state.order[0]).toBe(1);
    state = setQueuePosition(state, 15000, 40000);
    const history = recordHistory([], currentTrack(state)!, 15000, "2026-12-22T10:00:00.000Z");
    expect(historyPosition(history, "b")).toBe(15000);
    const restored = restorePaused({
      ...emptySnapshot(),
      queue: { ...state, playing: true },
      history,
    });
    expect(restored.queue.playing).toBe(false);
    expect(restored.queue.positionMs).toBe(15000);
    expect(currentTrack(restored.queue)?.id).toBe("b");
    const parsed = parseSnapshot(JSON.parse(serializeSnapshot(restored)));
    expect(parsed.queue.playing).toBe(false);
    expect(parsed.history[0]?.positionMs).toBe(15000);
  });
});
