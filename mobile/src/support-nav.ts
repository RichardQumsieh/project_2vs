/** Opens Help & support on a ticket when a support push notification is tapped. */
type Listener = (ticketId: string) => void;
const listeners = new Set<Listener>();
let pending: string | null = null;

export function requestSupportTicket(ticketId: string) {
  if (listeners.size === 0) {
    pending = ticketId;
    return;
  }
  for (const listener of listeners) listener(ticketId);
}

export function subscribeSupportTicket(listener: Listener): () => void {
  listeners.add(listener);
  if (pending) {
    const id = pending;
    pending = null;
    setTimeout(() => listener(id), 0);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Help registers one back handler. The app shell calls it first, independent of Android listener order. */
let backHandler: (() => boolean) | null = null;

export function registerHelpBack(handler: () => boolean): () => void {
  backHandler = handler;
  return () => {
    if (backHandler === handler) backHandler = null;
  };
}

/** True when Help moved to its own previous view. False means the app should leave Help. */
export function goBackWithinHelp(page: string): boolean {
  if (page !== "help" || !backHandler) return false;
  return backHandler();
}

export function helpBackHandler<V extends { name: string }>(getView: () => V, parent: (view: V) => V | null, setView: (view: V) => void): () => boolean {
  return () => {
    const next = parent(getView());
    if (!next) return false;
    setView(next);
    return true;
  };
}
