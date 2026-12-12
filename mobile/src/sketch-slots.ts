/**
 * Which Sketch → 3D cards in a chat get a live WebGL preview. WebGL is heavy, so only cards that are
 * on screen may have one, and at most MAX_LIVE_SKETCHES at a time (the rest show a snapshot).
 * Pure bookkeeping, no React: the chat list reports which messages are visible, each sketch card
 * registers itself, and this decides who is live. A card that is already live keeps its slot while
 * it stays visible, so slots never flap while scrolling.
 */
export const MAX_LIVE_SKETCHES = 3;

/** Picks the live set: current members that are still wanted keep their slot, then free slots go in list order. */
export function assignLiveSlots(wanted: readonly string[], current: ReadonlySet<string>, cap = MAX_LIVE_SKETCHES): Set<string> {
  const wantedSet = new Set(wanted);
  const next = new Set<string>();
  for (const id of current) if (wantedSet.has(id) && next.size < cap) next.add(id);
  for (const id of wanted) { if (next.size >= cap) break; next.add(id); }
  return next;
}

const visibleByList = new Map<string, string[]>();
const eligible = new Set<string>();
const staticOnly = new Set<string>();
let live = new Set<string>();
const listeners = new Set<() => void>();

function recompute() {
  const visible = new Set<string>();
  const order: string[] = [];
  for (const ids of visibleByList.values()) for (const id of ids) if (!visible.has(id)) { visible.add(id); order.push(id); }
  const wanted = order.filter((id) => eligible.has(id) && !staticOnly.has(id));
  const next = assignLiveSlots(wanted, live);
  const same = next.size === live.size && [...next].every((id) => live.has(id));
  if (same) return;
  live = next;
  for (const listener of [...listeners]) listener();
}

/** The chat list calls this with the message ids on screen, nearest the newest message first. */
export function setVisibleMessages(listId: string, ids: readonly string[]) {
  visibleByList.set(listId, [...ids]);
  recompute();
}

export function clearVisibleMessages(listId: string) {
  if (visibleByList.delete(listId)) recompute();
}

/** A sketch card mounts: it may be given a live slot while it is visible. Returns the unregister function. */
export function registerSketchCard(id: string) {
  eligible.add(id);
  recompute();
  return () => { eligible.delete(id); recompute(); };
}

/** A preview that can't be turned by finger (a scene without orbit controls) stays a snapshot and frees its slot. */
export function markSketchStatic(id: string) {
  staticOnly.add(id);
  recompute();
}

export function isSketchLive(id: string) {
  return live.has(id);
}

export function subscribeSketchSlots(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetSketchSlots() {
  visibleByList.clear(); eligible.clear(); staticOnly.clear(); live = new Set(); listeners.clear();
}

/** Last snapshot (transparent PNG data URL) of each preview, so a card that lost its slot still shows its model. */
const SNAPSHOT_LIMIT = 24;
const snapshots = new Map<string, string>();

export function rememberSketchSnapshot(id: string, url: string) {
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url) || url.length > 600_000) return;
  snapshots.delete(id);
  snapshots.set(id, url);
  while (snapshots.size > SNAPSHOT_LIMIT) snapshots.delete(snapshots.keys().next().value as string);
}

export function sketchSnapshot(id: string): string | null {
  const url = snapshots.get(id);
  if (!url) return null;
  snapshots.delete(id);
  snapshots.set(id, url);
  return url;
}

export function clearSketchSnapshots() { snapshots.clear(); }
