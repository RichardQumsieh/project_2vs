/**
 * Lets any screen (chat result cards, the studio rail) ask the app shell to open "My files",
 * optionally focused on one file (a doc id, media id or music artifact id).
 */
export type LibraryOpenRequest = { focusId: string | null };

const listeners = new Set<(request: LibraryOpenRequest) => void>();
let pending: LibraryOpenRequest | null = null;

export function requestOpenMyFiles(focusId?: string | null) {
  const request = { focusId: focusId ?? null };
  if (listeners.size === 0) {
    pending = request;
    return;
  }
  for (const listener of listeners) listener(request);
}

export function onOpenMyFilesRequest(listener: (request: LibraryOpenRequest) => void) {
  listeners.add(listener);
  if (pending) {
    const request = pending;
    pending = null;
    listener(request);
  }
  return () => { listeners.delete(listener); };
}
