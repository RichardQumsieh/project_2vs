/**
 * Call signaling reconnect rules shared by the web and phone apps.
 *
 * The server closes /ws with 4401 when it thinks the session is gone. Older
 * servers also closed every socket with 4401 right after connecting (a timer
 * overflow with 90-day sessions), so a 4401 alone must not be shown as
 * "session expired": the app checks the session over HTTP first and only
 * gives up when the server really rejects it.
 */

export const SIGNALING_WAIT_MS = 8_000;
export const SIGNALING_RETRY_MAX_MS = 15_000;

export type SignalingSocketLike = {
  readyState: number;
  send: (data: string) => void;
  addEventListener: (type: string, listener: () => void, options?: { once?: boolean }) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

const OPEN = 1;
const CONNECTING = 0;

/** Exponential backoff with jitter: 0.5s, 1s, 2s, 4s, 8s, then 15s max. */
export function signalingRetryDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(SIGNALING_RETRY_MAX_MS, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.8 + 0.4 * random()));
}

export type SessionCheck = "valid" | "rejected" | "unknown";

/** Turns the result of an authenticated HTTP check (e.g. GET /me) into a verdict. */
export function sessionVerdict(status: number | null): SessionCheck {
  if (status === null) return "unknown";
  if (status === 401 || status === 403) return "rejected";
  if (status >= 200 && status < 300) return "valid";
  return "unknown";
}

export class SignalingUnavailableError extends Error {
  constructor(message = "Calling is taking a moment to connect. Please try again.") {
    super(message);
    this.name = "SignalingUnavailableError";
  }
}

export class SignalingSessionExpiredError extends Error {
  constructor(message = "Your session expired. Sign in again to continue calling.") {
    super(message);
    this.name = "SignalingSessionExpiredError";
  }
}

function waitForOpen(socket: SignalingSocketLike, timeoutMs: number): Promise<boolean> {
  if (socket.readyState === OPEN) return Promise.resolve(true);
  if (socket.readyState !== CONNECTING) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeEventListener?.("open", onOpen);
      socket.removeEventListener?.("close", onFail);
      socket.removeEventListener?.("error", onFail);
      resolve(ok);
    };
    const onOpen = () => finish(true);
    const onFail = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.addEventListener("open", onOpen, { once: true });
    socket.addEventListener("close", onFail, { once: true });
    socket.addEventListener("error", onFail, { once: true });
  });
}

/**
 * Returns an open signaling socket, waiting (and asking for a reconnect) up to
 * timeoutMs instead of failing on the first try while the socket reconnects.
 */
export async function waitForSignalingSocket(
  current: () => SignalingSocketLike | null,
  options: {
    timeoutMs?: number;
    reconnect?: () => void;
    sessionExpired?: () => boolean;
    pollMs?: number;
    now?: () => number;
  } = {},
): Promise<SignalingSocketLike> {
  const timeoutMs = options.timeoutMs ?? SIGNALING_WAIT_MS;
  const pollMs = options.pollMs ?? 150;
  const now = options.now ?? Date.now;
  const deadline = now() + timeoutMs;
  options.reconnect?.();
  for (;;) {
    if (options.sessionExpired?.()) throw new SignalingSessionExpiredError();
    const socket = current();
    if (socket && socket.readyState === OPEN) return socket;
    if (socket && socket.readyState === CONNECTING) {
      const left = Math.max(0, deadline - now());
      if (await waitForOpen(socket, Math.min(left, pollMs))) {
        if (options.sessionExpired?.()) throw new SignalingSessionExpiredError();
        if (current() === socket && (socket.readyState as number) === OPEN) return socket;
      }
    }
    if (now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - now()))));
  }
  if (options.sessionExpired?.()) throw new SignalingSessionExpiredError();
  throw new SignalingUnavailableError();
}
