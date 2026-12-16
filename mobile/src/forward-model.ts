import { MAX_FORWARD_TARGETS } from "../../frontend/lib/forwarding";

/** Toggles a chat in the forward selection, keeping at most MAX_FORWARD_TARGETS. */
export function toggleTarget(current: readonly string[], id: string): { next: string[]; limited: boolean } {
  if (current.includes(id)) return { next: current.filter((item) => item !== id), limited: false };
  if (current.length >= MAX_FORWARD_TARGETS) return { next: [...current], limited: true };
  return { next: [...current, id], limited: false };
}
