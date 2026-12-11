import { describe, expect, it } from "vitest";
import { QUESTS, badgeFor, completeQuest, createQuestStore, parseQuestState, questProgress, replayQuests, EMPTY_QUESTS, type QuestEvent } from "./quests";

describe("onboarding quests", () => {
  it("tracks progress, the next quest and badges", () => {
    let state = { ...EMPTY_QUESTS, done: {} };
    expect(questProgress(state)).toMatchObject({ done: 0, total: 6, complete: false });
    expect(questProgress(state).next?.id).toBe("message");
    expect(badgeFor(state)).toBeNull();
    for (const [index, quest] of QUESTS.entries()) {
      const event = completeQuest(state, quest.id, 1000 + index);
      expect(event.newlyDone).toBe(quest.id);
      expect(event.justCompletedAll).toBe(index === QUESTS.length - 1);
      state = event.state;
      if (index === 2) expect(badgeFor(state)?.label).toBe("Halfway there");
    }
    expect(questProgress(state)).toMatchObject({ done: 6, ratio: 1, complete: true, next: null });
    expect(badgeFor(state)?.emoji).toBe("🏅");
    expect(completeQuest(state, "message", 5).newlyDone).toBeNull();
  });

  it("parses stored progress defensively", () => {
    expect(parseQuestState("{bad")).toEqual(EMPTY_QUESTS);
    expect(parseQuestState(JSON.stringify({ done: { message: 5, bogus: 1, theme: "x" }, hidden: true }))).toEqual({ v: 1, done: { message: 5 }, hidden: true, celebrated: false });
    expect(replayQuests()).toEqual(EMPTY_QUESTS);
  });

  it("persists through the store, celebrates once and can be replayed", async () => {
    let saved: string | null = null;
    const storage = { get: async () => saved, set: async (value: string) => { saved = value; } };
    const store = createQuestStore(storage, () => 42);
    const events: QuestEvent[] = [];
    store.subscribe((_state, event) => { if (event) events.push(event); });
    await store.mark("avatar");
    await store.mark("avatar");
    expect(events).toHaveLength(1);
    const reopened = createQuestStore(storage);
    await reopened.load();
    expect(reopened.get().done.avatar).toBe(42);
    await reopened.setHidden(true);
    expect(parseQuestState(saved).hidden).toBe(true);
    for (const quest of QUESTS) await reopened.mark(quest.id);
    expect(reopened.get().celebrated).toBe(true);
    await reopened.replay();
    expect(reopened.get()).toEqual(EMPTY_QUESTS);
  });
});
