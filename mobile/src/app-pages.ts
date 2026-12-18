/**
 * The app shell's pages and bottom tabs. Pure, so routing rules are unit-tested.
 *
 * The Plan tab was removed; the Daily brief it held now lives at the top of Inbox.
 * "Ask Sophia" and "Connected tools" were removed from You (Connected apps covers them).
 *
 * The bar is Inbox · Moments · Pulse · You. Moments is the home of Glows and Journeys; Pulse is the
 * daily innovation magazine Sophia curates. You stays last, where people expect their own page.
 */

export type Tab = "inbox" | "moments" | "horizon" | "pulse" | "you";
export type Page =
  | Tab
  | "chat"
  | "themes"
  | "notifications"
  | "avatar"
  | "sophia-memory"
  | "connected-apps"
  | "living"
  | "studio"
  | "agent"
  | "negotiations"
  | "knowledge"
  | "quests"
  | "usage";

export const TABS: readonly Tab[] = ["inbox", "moments", "horizon", "pulse", "you"];

export function tabIndex(tab: Tab): number {
  return TABS.indexOf(tab);
}

export function isTab(page: string): page is Tab {
  return (TABS as readonly string[]).includes(page);
}

/** Pages opened from You (or from another sub-page) that show a back button instead of the tab bar. */
const SUBPAGES: ReadonlySet<string> = new Set<Page>([
  "themes", "notifications", "sophia-memory", "connected-apps", "living", "studio",
  "agent", "negotiations", "knowledge", "quests", "usage",
]);

export function isSubpage(page: string): boolean {
  return SUBPAGES.has(page);
}

/** Where the back button (or Android back) goes from a sub-page. */
export function subpageParent(page: string): Page {
  return page === "knowledge" ? "agent" : "you";
}

export const SUBPAGE_TITLES: Partial<Record<Page, string>> = {
  themes: "Themes",
  notifications: "Notifications",
  "sophia-memory": "What Sophia knows",
  "connected-apps": "Connected apps",
  living: "Living canvas",
  studio: "Living Studio",
  agent: "Your agent",
  negotiations: "Negotiations",
  knowledge: "Agent knowledge",
  quests: "Quests",
  usage: "Usage",
};

/**
 * Where a Sophia-generated screen or saved mini-app lands when it asks to navigate.
 * "today" and "plan" are kept as targets for saved mini-apps; both pages are gone, so they open Inbox,
 * where the Daily brief lives. Returns "avatar" for the Sophia page, otherwise a Page.
 */
export function pageForNavTarget(to: string): Page | "avatar" {
  if (to === "avatar") return "avatar";
  if (to === "today" || to === "plan" || to === "inbox") return "inbox";
  if (to === "moments" || to === "glows" || to === "journeys") return "moments";
  if (to === "horizon" || to === "places" || to === "explore" || to === "activities") return "horizon";
  if (to === "pulse" || to === "magazine") return "pulse";
  if (to === "you" || to === "themes" || to === "notifications" || to === "agent" || to === "negotiations") return to;
  // "library" and anything unknown opened the Living canvas before; keep that.
  return "living";
}
