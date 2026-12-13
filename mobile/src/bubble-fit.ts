/**
 * How wide a rich card (Sketch → 3D, Studio apps, mini-apps, deal/room/plan/promise cards) may be
 * inside a chat bubble. Pure and unit-tested.
 *
 * The bubble is at most 78% of the message row, and the row can be narrower than the screen (the
 * floating mini chat window) and loses space to the sender avatar and the multi-select checkbox.
 * Cards used to size themselves from the screen width with a fixed minimum (270–280 px), which made
 * them wider than the bubble on narrow phones.
 */

/** Mirrors swipeable-message styles: bubble maxWidth "78%", paddingHorizontal 12, line gap 8. */
export const BUBBLE_MAX_FRACTION = 0.78;
export const BUBBLE_PAD_H = 12;
export const ROW_GAP = 8;
export const PEER_AVATAR = 28;
export const SELECT_BOX = 22;
/** Chat list horizontal padding on each side (native-thread listContent). */
export const LIST_PAD_H = 12;

export type BubbleFitInput = {
  /** Measured width of the message row (the full-width line that holds avatar + bubble). */
  rowWidth: number;
  fromMe: boolean;
  /** Incoming messages in direct and group chats show a sender avatar (or its spacer). */
  hasPeerAvatar: boolean;
  selecting?: boolean;
  /** Widest border the bubble can draw (selected bubbles use 2). */
  bubbleBorder?: number;
};

/** Width available inside the bubble's padding, in px. */
export function bubbleContentWidth({ rowWidth, fromMe, hasPeerAvatar, selecting = false, bubbleBorder = 1 }: BubbleFitInput): number {
  if (!(rowWidth > 0)) return 0;
  let taken = 0;
  if (!fromMe && hasPeerAvatar) taken += PEER_AVATAR + ROW_GAP;
  if (selecting) taken += SELECT_BOX + ROW_GAP;
  const bubble = Math.min(rowWidth * BUBBLE_MAX_FRACTION, rowWidth - taken);
  return Math.max(0, Math.floor(bubble - BUBBLE_PAD_H * 2 - bubbleBorder * 2));
}

/** Starting guess before the row has been measured: the row is the screen minus the list padding. */
export function estimatedRowWidth(screenWidth: number): number {
  return Math.max(0, screenWidth - LIST_PAD_H * 2);
}

/** The width a card asks for, capped to what the bubble can hold. */
export function fitCardWidth(desired: number, available?: number): number {
  if (available === undefined || !(available > 0)) return desired;
  return Math.min(desired, available);
}

/** Square preview inside a padded card: keeps its aspect ratio and never exceeds the card's inside. */
export function sketchPreviewSize(cardWidth: number, cardPadding = 12, cardBorder = 1, max = 236): number {
  return Math.max(0, Math.min(max, Math.floor(cardWidth - (cardPadding + cardBorder) * 2)));
}

/** Style for cards that size themselves with a minWidth: never wider than the bubble's content. */
export function cardFitStyle(maxWidth?: number): { maxWidth: number; minWidth: number } | null {
  return maxWidth !== undefined && maxWidth > 0 ? { maxWidth, minWidth: 0 } : null;
}
