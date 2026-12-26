/**
 * Pure layout and classification helpers for the chat message UI (CAS-104 work):
 * the long-press focus overlay (reaction bar + action menu around the lifted message),
 * the inline timestamp in text bubbles, and the composer length limit.
 */

export type Rect = { x: number; y: number; width: number; height: number };

export type FocusLayoutInput = {
  screenWidth: number;
  screenHeight: number;
  /** Window position of the pressed bubble, or null when it could not be measured. */
  anchor: Rect | null;
  mine: boolean;
  reactionHeight: number;
  reactionWidth: number;
  menuHeight: number;
  menuWidth: number;
  topInset: number;
  bottomInset: number;
  gap?: number;
  margin?: number;
};

export type FocusLayout = {
  previewTop: number;
  previewLeft: number;
  previewWidth: number;
  previewMaxHeight: number;
  reactionTop: number;
  reactionLeft: number;
  menuTop: number;
  menuLeft: number;
  menuWidth: number;
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));

/**
 * Places the reaction bar above the lifted message and the action menu below it, like WhatsApp.
 * When the stack does not fit, the message is nudged up or down; when the message itself is tall,
 * it is capped so both bars stay on screen.
 */
export function layoutMessageFocus(input: FocusLayoutInput): FocusLayout {
  const gap = input.gap ?? 10;
  const margin = input.margin ?? 12;
  const top = input.topInset + 8;
  const bottom = input.screenHeight - input.bottomInset - 8;
  const available = Math.max(120, bottom - top);
  const bars = input.reactionHeight + input.menuHeight + gap * 2;
  const previewMaxHeight = Math.max(56, Math.min(available - bars, input.screenHeight * 0.42));

  const anchor = input.anchor;
  const previewWidth = anchor ? Math.min(anchor.width, input.screenWidth - margin * 2) : Math.min(300, input.screenWidth - margin * 2);
  const previewHeight = Math.min(anchor ? anchor.height : 56, previewMaxHeight);

  let previewTop: number;
  if (anchor) previewTop = anchor.y;
  else previewTop = top + input.reactionHeight + gap + Math.max(0, (available - bars - previewHeight) / 2);

  // Keep the menu below the message on screen.
  if (previewTop + previewHeight + gap + input.menuHeight > bottom) previewTop = bottom - input.menuHeight - gap - previewHeight;
  // Keep the reaction bar above the message on screen.
  if (previewTop - gap - input.reactionHeight < top) previewTop = top + input.reactionHeight + gap;

  let previewLeft = anchor ? anchor.x : (input.screenWidth - previewWidth) / 2;
  previewLeft = clamp(previewLeft, margin, input.screenWidth - margin - previewWidth);

  const menuWidth = Math.min(input.menuWidth, input.screenWidth - margin * 2);
  const reactionWidth = Math.min(input.reactionWidth, input.screenWidth - margin * 2);
  const align = (width: number) => {
    const raw = input.mine ? previewLeft + previewWidth - width : previewLeft;
    return clamp(raw, margin, input.screenWidth - margin - width);
  };

  return {
    previewTop,
    previewLeft,
    previewWidth,
    previewMaxHeight,
    reactionTop: previewTop - gap - input.reactionHeight,
    reactionLeft: align(reactionWidth),
    menuTop: previewTop + previewHeight + gap,
    menuLeft: align(menuWidth),
    menuWidth,
  };
}

export type InlineMetaMode = "beside" | "overlay" | "below";

/**
 * Where the timestamp goes in a text bubble, WhatsApp style:
 * - "beside": a single-line message with the time on the same line, to the right of the text;
 * - "overlay": a multi-line message whose last line leaves room for the time at the bottom-right;
 * - "below": the last line is full, so the time drops to a slim line under the text.
 */
export function inlineMetaMode(input: {
  lineCount: number;
  lastLineWidth: number;
  widestLineWidth: number;
  metaWidth: number;
  maxContentWidth: number;
  gap?: number;
}): InlineMetaMode {
  const gap = input.gap ?? 8;
  if (input.lineCount <= 0 || input.metaWidth <= 0) return "below";
  if (input.lineCount === 1) {
    return input.lastLineWidth + gap + input.metaWidth <= input.maxContentWidth ? "beside" : "below";
  }
  return input.lastLineWidth + gap + input.metaWidth <= input.widestLineWidth + 0.5 ? "overlay" : "below";
}

/** Chat messages are capped at 8000 characters; the composer only warns past this. */
export const MESSAGE_CHAR_LIMIT = 8000;

export function overLimitBy(length: number, limit = MESSAGE_CHAR_LIMIT): number {
  return Math.max(0, length - limit);
}
