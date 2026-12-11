/** Lets a chat card or the attach menu open Living Studio (optionally on one app) without prop drilling. */
let pending: { appId: string | null } | null = null;
const listeners = new Set<(appId: string | null) => void>();

export function requestOpenStudio(appId: string | null = null) {
  pending = { appId };
  listeners.forEach((listener) => listener(appId));
}

export function takePendingStudioApp(): string | null {
  const next = pending?.appId ?? null;
  pending = null;
  return next;
}

export function subscribeOpenStudio(listener: (appId: string | null) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
