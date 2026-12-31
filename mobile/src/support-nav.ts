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
