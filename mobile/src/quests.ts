/**
 * First-run quests: a light, skippable tutorial. Progress lives only on this device.
 * Pure state + a tiny store with injectable storage so it can be tested without native modules.
 */

export const QUESTS = [
  { id: "message", emoji: "💬", title: "Send your first message", hint: "Open a chat and say hi. It's end-to-end encrypted." },
  { id: "avatar", emoji: "👋", title: "Meet your avatar", hint: "Open the Avatar Room and wave at Sophia." },
  { id: "miniapp", emoji: "🧩", title: "Try a mini-app", hint: "Start a poll, a bill splitter or a game in any chat." },
  { id: "agent", emoji: "🤖", title: "Set your agent's character", hint: "Give your agent a name, a tone and the hours it may agree to." },
  { id: "dealroom", emoji: "🔎", title: "Open a deal room", hint: "Let agents research and compare options together." },
  { id: "theme", emoji: "🎨", title: "Generate a theme", hint: "Describe a vibe and Sophia paints the app." },
] as const;

export type QuestId = (typeof QUESTS)[number]["id"];
export const QUEST_IDS: readonly QuestId[] = QUESTS.map((q) => q.id);

export type QuestState = {
  v: 1;
  /** Quest id → when it was completed (ms). */
  done: Partial<Record<QuestId, number>>;
  /** The person skipped or hid the tutorial; quests still record quietly. */
  hidden: boolean;
  /** The "all done" badge was already celebrated. */
  celebrated: boolean;
};

export const EMPTY_QUESTS: QuestState = { v: 1, done: {}, hidden: false, celebrated: false };

export function parseQuestState(raw: string | null | undefined): QuestState {
  if (!raw) return { ...EMPTY_QUESTS, done: {} };
  try {
    const value = JSON.parse(raw) as Partial<QuestState>;
    const done: Partial<Record<QuestId, number>> = {};
    if (value && typeof value.done === "object" && value.done) {
      for (const id of QUEST_IDS) {
        const at = (value.done as Record<string, unknown>)[id];
        if (typeof at === "number" && Number.isFinite(at) && at > 0) done[id] = at;
      }
    }
    return { v: 1, done, hidden: value?.hidden === true, celebrated: value?.celebrated === true };
  } catch {
    return { ...EMPTY_QUESTS, done: {} };
  }
}

export function questProgress(state: QuestState) {
  const done = QUEST_IDS.filter((id) => state.done[id] !== undefined).length;
  const total = QUEST_IDS.length;
  const next = QUESTS.find((q) => state.done[q.id] === undefined) ?? null;
  return { done, total, ratio: total ? done / total : 0, complete: done === total, next };
}

export type QuestEvent = { state: QuestState; newlyDone: QuestId | null; justCompletedAll: boolean };

export function completeQuest(state: QuestState, id: QuestId, now: number): QuestEvent {
  if (!QUEST_IDS.includes(id) || state.done[id] !== undefined) return { state, newlyDone: null, justCompletedAll: false };
  const next: QuestState = { ...state, done: { ...state.done, [id]: now } };
  const complete = questProgress(next).complete;
  const justCompletedAll = complete && !state.celebrated;
  return { state: justCompletedAll ? { ...next, celebrated: true } : next, newlyDone: id, justCompletedAll };
}

/** Replay from settings: clears progress and shows the tutorial again. */
export function replayQuests(): QuestState {
  return { ...EMPTY_QUESTS, done: {} };
}

export function badgeFor(state: QuestState): { emoji: string; label: string } | null {
  const { done, complete } = questProgress(state);
  if (complete) return { emoji: "🏅", label: "Sophia explorer" };
  if (done >= 3) return { emoji: "⭐", label: "Halfway there" };
  return null;
}

export type QuestStorage = { get: () => Promise<string | null>; set: (value: string) => Promise<void> };
export type QuestListener = (state: QuestState, event?: QuestEvent) => void;

export function createQuestStore(storage: QuestStorage, clock: () => number = Date.now) {
  let state: QuestState = { ...EMPTY_QUESTS, done: {} };
  let loaded: Promise<void> | null = null;
  const listeners = new Set<QuestListener>();
  const emit = (event?: QuestEvent) => listeners.forEach((listener) => listener(state, event));
  const save = () => storage.set(JSON.stringify(state)).catch(() => undefined);
  const load = () => {
    loaded ??= storage.get().then((raw) => { state = parseQuestState(raw); emit(); }, () => undefined);
    return loaded;
  };
  return {
    load,
    get: () => state,
    subscribe(listener: QuestListener) {
      listeners.add(listener);
      void load();
      return () => { listeners.delete(listener); };
    },
    async mark(id: QuestId) {
      await load();
      const event = completeQuest(state, id, clock());
      if (!event.newlyDone) return event;
      state = event.state;
      await save();
      emit(event);
      return event;
    },
    async setHidden(hidden: boolean) {
      await load();
      state = { ...state, hidden };
      await save();
      emit();
    },
    async replay() {
      await load();
      state = replayQuests();
      await save();
      emit();
    },
  };
}
