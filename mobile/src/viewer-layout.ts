/**
 * Safe-area layout for the full-screen photo and video viewers: the close button and toolbar sit
 * below the status bar / notch and above the home indicator, even when a Modal reports zero
 * insets (Android modals with a translucent status bar).
 */

export type Insets = { top: number; bottom: number; left: number; right: number };

export function viewerChrome(insets: Partial<Insets> | null | undefined, statusBarHeight?: number | null) {
  const top = Math.max(insets?.top ?? 0, statusBarHeight ?? 0);
  return {
    paddingTop: Math.max(top, 20) + 6,
    paddingBottom: Math.max(insets?.bottom ?? 0, 12) + 6,
    paddingLeft: Math.max(insets?.left ?? 0, 8),
    paddingRight: Math.max(insets?.right ?? 0, 8),
  };
}
