/**
 * When the composer shows a link preview after the x was pressed.
 *
 * Only the URL that was dismissed stays hidden, and only while that same URL is still the one
 * detected in the text. Any change (an edit to the link, a different link, the link removed and
 * added again, or the text sent) clears the dismissal, so the next link previews again.
 */
export function nextDismissed(dismissed: string | null, detected: string | null): string | null {
  return detected !== null && detected === dismissed ? dismissed : null;
}

export function shouldPreview(detected: string | null, dismissed: string | null): boolean {
  return Boolean(detected) && detected !== dismissed;
}
