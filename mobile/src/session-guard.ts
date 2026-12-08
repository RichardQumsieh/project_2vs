/**
 * The session lasts until the user signs out or the server revokes it, so the only thing that
 * may end "stay unlocked" is a 401 on a request that actually carried our session.
 * Wrong-password answers from the auth endpoints are never a revoked session.
 */
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

export function isSessionRejection(input: { path: string; status: number; sentSession: boolean }) {
  return input.status === 401 && input.sentSession && !input.path.startsWith("/auth/");
}

type Handler = () => void;
let handler: Handler | null = null;

export function setSessionRejectedHandler(next: Handler | null) {
  handler = next;
}

export function reportSessionRejected() {
  handler?.();
}
