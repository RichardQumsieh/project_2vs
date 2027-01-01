/**
 * Which chat header actions fit on screen. Everything else lives in the "⋯" menu, so the name always
 * keeps a readable width and every button stays a 44dp touch target.
 */

export const HEADER = { touch: 44, padding: 8, gap: 4, avatar: 34, avatarGap: 8, minName: 96 } as const;

export type HeaderAction = "search" | "info" | "audio" | "video" | "more";
export type MenuItem = "search" | "brief" | "info" | "media" | "members" | "video" | "report" | "block" | "delete";

/** Actions shown inline, in order; "more" is always last and always present. */
export function headerActions(width: number): HeaderAction[] {
  const fixed = HEADER.padding * 2 + HEADER.touch + HEADER.gap + HEADER.avatar + HEADER.avatarGap;
  const room = Math.max(0, width - fixed - HEADER.minName);
  const slots = Math.floor(room / HEADER.touch);
  // Priority: more (always), search, audio, video, info.
  const wanted: HeaderAction[] = ["search", "audio", "video", "info"];
  const inline = wanted.slice(0, Math.max(0, Math.min(wanted.length, slots - 1)));
  const order: HeaderAction[] = ["search", "info", "audio", "video"];
  return [...order.filter((a) => inline.includes(a)), "more"];
}

/** The overflow menu: whatever isn't inline, plus less-used actions. Delete is always last. */
export function menuItems(width: number, group: boolean): MenuItem[] {
  const inline = headerActions(width);
  const items: MenuItem[] = [];
  if (!inline.includes("search")) items.push("search");
  items.push("brief");
  if (!inline.includes("video")) items.push("video");
  items.push("info", "media");
  if (group) items.push("members");
  if (!group) items.push("report", "block");
  items.push("delete");
  return items;
}

/** Width left for the name at this screen width. */
export function nameWidth(width: number) {
  const actions = headerActions(width).length;
  return width - (HEADER.padding * 2 + HEADER.touch + HEADER.gap + HEADER.avatar + HEADER.avatarGap + actions * HEADER.touch);
}
