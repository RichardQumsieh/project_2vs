import type { Tab } from "./app-pages";

/**
 * Small app-wide channels for the tab bar: badges (unread chats, new Glows) and
 * "tapped the tab you are already on" (scrolls that tab back to the top, like every big app).
 */

type Badges = Partial<Record<Tab, number | "dot" | null>>;
let badges: Badges = {};
const badgeListeners = new Set<() => void>();

export function setTabBadge(tab: Tab, value: number | "dot" | null) {
  if (badges[tab] === value) return;
  badges = { ...badges, [tab]: value };
  for (const listener of badgeListeners) listener();
}
export function tabBadges(): Badges {
  return badges;
}
export function subscribeTabBadges(listener: () => void) {
  badgeListeners.add(listener);
  return () => { badgeListeners.delete(listener); };
}

const reselectListeners = new Map<Tab, Set<() => void>>();
export function emitTabReselect(tab: Tab) {
  for (const listener of reselectListeners.get(tab) ?? []) listener();
}
export function subscribeTabReselect(tab: Tab, listener: () => void) {
  const set = reselectListeners.get(tab) ?? new Set();
  set.add(listener);
  reselectListeners.set(tab, set);
  return () => { set.delete(listener); };
}
