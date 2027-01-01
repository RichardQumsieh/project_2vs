/**
 * Where Back goes. Pure, so the rules are unit-tested.
 *
 * Sub-pages used to go back to a fixed parent (almost always "You"), even when they were opened
 * from somewhere else: Saved, My files, Daily You and Connected apps open from the 3D studio's
 * More menu, and Quests opens from Inbox. Back then landed on You, a screen the person never
 * visited. The shell now remembers where each sub-page was opened from and returns there.
 */

import { isTab, subpageParent, type Page, type Tab } from "./app-pages";

/** A place in the shell: Sophia's 3D studio page, or a page of the chats shell. */
export type NavPlace =
  | { deck: "home" }
  | { deck: "app"; page: Page; tab: Tab };

export type NavHistory = readonly NavPlace[];

export function samePlace(a: NavPlace, b: NavPlace): boolean {
  if (a.deck === "home" || b.deck === "home") return a.deck === b.deck;
  return a.page === b.page && a.tab === b.tab;
}

/**
 * Record where a sub-page was opened from. Re-opening the same sub-page keeps its origin.
 * Opening a sub-page from another sub-page stacks it (You -> Themes -> back to You).
 */
export function recordOpen(history: NavHistory, from: NavPlace, to: Page): NavHistory {
  if (from.deck === "app" && from.page === to) return history;
  // Going back to a sub-page that is already the recorded origin (e.g. Knowledge -> Agent) pops instead.
  const last = history[history.length - 1];
  if (last && last.deck === "app" && last.page === to) return history.slice(0, -1);
  return [...history, from];
}

/** The place Back returns to from `current`, and the history left afterwards. */
export function backFrom(history: NavHistory, current: Page, activeTab: Tab): { place: NavPlace; history: NavHistory } {
  const last = history[history.length - 1];
  if (last) return { place: last, history: history.slice(0, -1) };
  // Nothing recorded (for example after a tab switch cleared it): the fixed parent.
  const parent = subpageParent(current);
  // Settings screens belong to the You tab: with nothing recorded, Back lands on You.
  if (parent === "you") return { place: { deck: "app", page: "you", tab: "you" }, history: [] };
  if (isTab(parent)) return { place: { deck: "app", page: activeTab, tab: activeTab }, history: [] };
  return { place: { deck: "app", page: parent, tab: activeTab }, history: [] };
}
