/**
 * When a chat bubble is long enough to fold behind "See more".
 * Pure so it can be unit tested; collapsible-text.tsx measures the real lines.
 */

/** A bubble folds when it runs past this many lines... */
export const COLLAPSE_AFTER_LINES = 12;
/** ...or past this many characters while still hiding a few lines. */
export const COLLAPSE_AFTER_CHARS = 600;
/** Lines left showing while folded. */
export const COLLAPSED_LINES = 10;

/** Cheap pre-check before measuring: short messages never pay for the measuring copy. */
export function mightCollapse(text: string): boolean {
  if (text.length > 280) return true;
  let breaks = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10 && ++breaks >= COLLAPSED_LINES) return true;
  }
  return false;
}

export type CollapsePlan = { collapsible: boolean; visibleLines: number };

/** Uses the measured line count. Folding has to hide at least two lines to be worth a tap. */
export function collapsePlan(lineCount: number, charCount: number): CollapsePlan {
  const lines = Math.max(0, Math.floor(lineCount));
  const long = lines > COLLAPSE_AFTER_LINES || (charCount > COLLAPSE_AFTER_CHARS && lines >= COLLAPSED_LINES + 2);
  return long ? { collapsible: true, visibleLines: COLLAPSED_LINES } : { collapsible: false, visibleLines: lines };
}

/** Height that shows exactly the first visibleLines lines. */
export function collapsedHeight(lines: readonly { y: number; height: number }[], visibleLines: number): number {
  if (!lines.length) return 0;
  const last = lines[Math.min(lines.length, Math.max(1, visibleLines)) - 1];
  return Math.ceil(last.y + last.height);
}
