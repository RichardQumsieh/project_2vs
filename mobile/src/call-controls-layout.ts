/**
 * Fit call controls to the screen. Hang-up always stays on the bar; secondary controls fill
 * the remaining slots in priority order and the rest move into a "More" sheet.
 */
export type ControlLayout<T> = { visible: T[]; overflow: T[]; size: number; gap: number };

export const CONTROL_MAX = 60;
export const CONTROL_MIN = 48;
export const CONTROL_GAP = 12;

export function layoutControls<T>(secondary: T[], width: number, sidePadding = 24): ControlLayout<T> {
  const available = Math.max(0, width - sidePadding * 2);
  const slotsFor = (size: number, gap: number) => Math.floor((available + gap) / (size + gap));
  // Everything plus hang-up at the largest size that fits, never below the touch minimum.
  for (let size = CONTROL_MAX; size >= CONTROL_MIN; size -= 2) {
    const gap = size >= 56 ? CONTROL_GAP : 8;
    if (slotsFor(size, gap) >= secondary.length + 1) return { visible: secondary, overflow: [], size, gap };
  }
  const gap = 8;
  const slots = Math.max(2, slotsFor(CONTROL_MIN, gap));
  // One slot for hang-up and one for "More".
  const room = Math.max(0, slots - 2);
  return { visible: secondary.slice(0, room), overflow: secondary.slice(room), size: CONTROL_MIN, gap };
}

export function formatCallDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}
