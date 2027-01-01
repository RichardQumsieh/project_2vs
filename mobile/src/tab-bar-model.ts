/**
 * Pure rules for the bottom tab bar and tab switching, kept free of React Native so they are unit-tested.
 */

/** Horizontal offset of the sliding indicator, measured from the bar's start edge (the right edge in Arabic). */
export function indicatorOffset(index: number, tabWidth: number, rtl: boolean): number {
  const x = Math.max(0, index) * tabWidth;
  return rtl ? -x : x;
}

/**
 * Which way the incoming tab drifts in: +1 when moving to a tab further along the bar (it arrives from the
 * end side), -1 when moving back. In Arabic the bar is mirrored, so the drift is mirrored on screen too.
 * Returns the on-screen x sign for the starting offset.
 */
export function tabEnterSign(fromIndex: number, toIndex: number, rtl: boolean): number {
  if (fromIndex === toIndex || fromIndex < 0) return 0;
  const along = toIndex > fromIndex ? 1 : -1;
  return rtl ? -along : along;
}

/** Tab switch timing: a short cross-fade with a small drift. Reduced motion: fade only, shorter. */
export const TAB_SWITCH_MS = 240;
export const TAB_SWITCH_REDUCED_MS = 120;
export const TAB_DRIFT_PX = 18;
export function tabSwitchSpec(reduceMotion: boolean) {
  return reduceMotion ? { duration: TAB_SWITCH_REDUCED_MS, drift: 0 } : { duration: TAB_SWITCH_MS, drift: TAB_DRIFT_PX };
}

/** Badge text for a tab: a count (99+ at most), a plain dot, or nothing. */
export function badgeText(value: number | "dot" | null | undefined): string | null {
  if (value === "dot") return "";
  if (!value || value <= 0) return null;
  return value > 99 ? "99+" : String(Math.floor(value));
}

/** Unread chats for the Inbox badge: conversations with at least one unread message. */
export function unreadChats(conversations: { unreadCount?: number }[]): number {
  return conversations.reduce((sum, row) => sum + ((row.unreadCount ?? 0) > 0 ? 1 : 0), 0);
}

/** The selection pill stays inside its tab, even with six tabs on a narrow phone. */
export function tabIndicatorWidth(tabWidth: number, count: number): number {
  if (count <= 5 || tabWidth <= 0) return 58;
  return Math.min(54, Math.max(0, tabWidth - 6));
}
