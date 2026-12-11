import * as SecureStore from "expo-secure-store";
import { createQuestStore, type QuestId } from "./quests";

const KEY = "sophia.quests";

/** Device-local quest progress (a few hundred bytes in SecureStore). */
export const questStore = createQuestStore({
  get: () => SecureStore.getItemAsync(KEY),
  set: (value) => SecureStore.setItemAsync(KEY, value),
});

/** Fire-and-forget: never let the tutorial get in the way of the real action. */
export function markQuest(id: QuestId) {
  void questStore.mark(id).catch(() => undefined);
}
