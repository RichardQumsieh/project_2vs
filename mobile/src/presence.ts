/**
 * Sophia mobile — presence client.
 *
 * Maintains a live map of user presence (`idle` / `talking` / `speaking` /
 * `listening` + online/away). Presence is published by the backend over the
 * authenticated WebSocket (`presence:changed` broadcast) and can also be read
 * on demand via REST (`GET /presence/:userId`). The local user publishes their
 * own presence with `PATCH /me/presence`.
 *
 * The WebSocket connection is best-effort: React Native WebSocket does not
 * reliably support custom headers, so presence is kept fresh with a short REST
 * poll for the users you have open conversations with. The WS listener path is
 * wired up for when a cookie-bearing WebSocket is available.
 */

import { API_URL } from "./api";
import { request } from "./api";

export type Presence = {
  status?: "online" | "away" | "offline";
  avatarState?: "idle" | "talking" | "speaking" | "listening";
  speaking?: boolean;
  updatedAt?: string;
};

type PresenceListener = (userId: string, presence: Presence) => void;

let cookie: string | null = null;
let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<PresenceListener>();
const presenceMap = new Map<string, Presence>();
let connecting = false;
const subscribedUserIds = new Set<string>();

const WS_URL = (() => {
  const base = API_URL.replace(/^http/, "ws");
  return `${base.replace(/\/$/, "")}/ws`;
})();

export async function fetchPresence(
  userId: string,
): Promise<Presence | null> {
  try {
    const data = await request<{ presence?: Presence }>(
      `/presence/${encodeURIComponent(userId)}`,
    );
    return data.presence ?? null;
  } catch {
    return null;
  }
}

export function getPresence(userId: string): Presence | undefined {
  return presenceMap.get(userId);
}

export function subscribeToPresence(userId: string) {
  subscribedUserIds.add(userId);
}

export function unsubscribeFromPresence(userId: string) {
  subscribedUserIds.delete(userId);
}

export function onPresenceChange(listener: PresenceListener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(userId: string, presence: Presence) {
  presenceMap.set(userId, presence);
  for (const listener of listeners) {
    try {
      listener(userId, presence);
    } catch {
      // listener errors must not break presence delivery
    }
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connecting = false;
    if (cookie) openSocket();
  }, 3000);
}

function openSocket() {
  if (connecting || socket || !cookie) return;
  connecting = true;
  try {
    // Note: RN WebSocket cannot attach the session cookie via headers here.
    // The connection is opened unauthenticated and will be rejected by the
    // backend unless cookie-bearing WS is supported; failures are swallowed so
    // presence stays available via REST polling.
    socket = new WebSocket(WS_URL);
    socket.onopen = () => {
      connecting = false;
      reconnectTimer = null;
    };
    socket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          userId?: string;
          presence?: Presence;
        };
        if (data.type === "presence" && data.userId && data.presence) {
          emit(data.userId, data.presence);
        }
      } catch {
        // ignore malformed presence frames
      }
    };
    socket.onclose = () => {
      socket = null;
      connecting = false;
      scheduleReconnect();
    };
    socket.onerror = () => {
      socket = null;
      connecting = false;
      scheduleReconnect();
    };
  } catch {
    socket = null;
    connecting = false;
    scheduleReconnect();
  }
}

export function connectPresence() {
  if (cookie && !socket) openSocket();
  return socket;
}

export function disconnectPresence() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket) {
    socket.close();
    socket = null;
  }
  connecting = false;
}

/** Start REST polling for the subscribed users' presence. */
export function startPresencePoll(intervalMs = 4000) {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    if (!cookie) return;
    for (const userId of subscribedUserIds) {
      try {
        const res = await fetch(
          `${API_URL}/presence/${encodeURIComponent(userId)}`,
          {
            headers: { Cookie: `messenger_session=${cookie}` },
          },
        );
        if (res.ok) {
          const data = (await res.json()) as { presence?: Presence };
          if (data.presence) emit(userId, data.presence);
        }
      } catch {
        // best-effort
      }
    }
  }, intervalMs);
}

export async function setOwnPresence(presence: Partial<Presence>): Promise<void> {
  if (!cookie) return;
  try {
    await fetch(`${API_URL}/me/presence`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: `messenger_session=${cookie}`,
      },
      body: JSON.stringify(presence),
    });
  } catch {
    // best-effort
  }
}
