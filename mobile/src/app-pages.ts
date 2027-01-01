/**
 * The app shell's pages and bottom tabs. Pure, so routing rules are unit-tested.
 *
 * The Plan tab was removed; the Daily brief it held now lives at the top of Inbox.
 * "Ask Sophia" and "Connected tools" were removed from You (Connected apps covers them).
 *
 * The bar is Inbox · Glows (Moments) · Studio · Horizon · Pulse · You.
 * You (profile, settings, themes, connected apps) is the last tab, with the person's avatar as its icon;
 * the top-right avatar stays as a shortcut to it. The old Living canvas page is merged into Living Studio.
 */

export type Tab = "inbox" | "moments" | "studio" | "horizon" | "pulse" | "you";
export type Page =
  | Tab
  | "chat"
  | "you"
  | "themes"
  | "notifications"
  | "avatar"
  | "sophia-memory"
  | "connected-apps"
  | "agent"
  | "negotiations"
  | "knowledge"
  | "quests"
  | "usage"
  | "capsules"
  | "saved"
  | "my-files"
  | "daily-you"
  | "privacy-data"
  | "billing"
  | "help";

export const TABS: readonly Tab[] = ["inbox", "moments", "studio", "horizon", "pulse", "you"];

export function tabIndex(tab: Tab): number {
  return TABS.indexOf(tab);
}

export function isTab(page: string): page is Tab {
  return (TABS as readonly string[]).includes(page);
}

/** Pages opened from You (or from another sub-page) that show a back button instead of the tab bar. */
const SUBPAGES: ReadonlySet<string> = new Set<Page>([
  "themes", "notifications", "sophia-memory", "connected-apps",
  "agent", "negotiations", "knowledge", "quests", "usage", "capsules", "saved", "my-files", "daily-you", "privacy-data", "billing", "help",
]);

export function isSubpage(page: string): boolean {
  return SUBPAGES.has(page);
}

/** Where the back button (or Android back) goes from a sub-page. */
export function subpageParent(page: string): Page {
  if (page === "knowledge") return "agent";
  return "you";
}

export const SUBPAGE_TITLES: Partial<Record<Page, string>> = {
  you: "You",
  themes: "Themes",
  notifications: "Notifications",
  "sophia-memory": "What Sophia knows",
  "connected-apps": "Connected apps",
  studio: "Living Studio",
  agent: "Your agent",
  negotiations: "Negotiations",
  knowledge: "Agent knowledge",
  quests: "Quests",
  usage: "Usage",
  capsules: "Time capsules",
  saved: "Saved",
  "my-files": "My files",
  "daily-you": "Daily You",
  "privacy-data": "Privacy & data",
  billing: "Plans & Credits",
  help: "Help & support",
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
  if (to === "studio" || to === "living-studio") return "studio";
  if (to === "horizon" || to === "places" || to === "explore" || to === "activities") return "horizon";
  if (to === "pulse" || to === "magazine") return "pulse";
  if (to === "you" || to === "themes" || to === "notifications" || to === "agent" || to === "negotiations") return to;
  if (to === "settings" || to === "profile") return "you";
  if (to === "memory" || to === "sophia-memory") return "sophia-memory";
  if (to === "capsules") return "capsules";
  if (to === "daily-you" || to === "daily") return "daily-you";
  if (to === "billing" || to === "plans" || to === "upgrade") return "billing";
  // "library", "living", "living-canvas" and anything unknown opened the Living canvas before.
  // It now lives inside Living Studio, and saved mini-apps and screens are kept there.
  return "studio";
}
