import * as SecureStore from "expo-secure-store";
import { BRIEF_COLLAPSE_KEY, createBriefCollapseStore } from "./brief-collapse";

/** Device-wide Daily brief collapsed state (Inbox). */
export const briefCollapseStore = createBriefCollapseStore({
  get: () => SecureStore.getItemAsync(BRIEF_COLLAPSE_KEY),
  set: (value) => SecureStore.setItemAsync(BRIEF_COLLAPSE_KEY, value),
});
