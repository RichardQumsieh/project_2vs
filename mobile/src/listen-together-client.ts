import { request } from "./api";
import type {
  TogetherControlMode,
  TogetherMedia,
  TogetherQueueState,
  TogetherRepeatMode,
  TogetherSession,
} from "./listen-together-sync";

export const togetherApi = {
  getActive: (conversationId: string) =>
    request<{ session: TogetherSession | null; serverNow: number }>(
      `/conversations/${encodeURIComponent(conversationId)}/together`,
    ),

  start: (
    conversationId: string,
    body: {
      media: TogetherMedia;
      controlMode?: TogetherControlMode;
      initialPositionMs?: number;
      playing?: boolean;
      queue?: TogetherQueueState;
    },
  ) =>
    request<{ session: TogetherSession; serverNow: number }>(
      `/conversations/${encodeURIComponent(conversationId)}/together`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  join: (sessionId: string) =>
    request<{ session: TogetherSession; serverNow: number }>(
      `/together/${encodeURIComponent(sessionId)}/join`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  leave: (sessionId: string, body: { endForAll?: boolean; nextHostUserId?: string } = {}) =>
    request<{ ended: boolean; session: TogetherSession | null }>(
      `/together/${encodeURIComponent(sessionId)}/leave`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  end: (sessionId: string) =>
    request<{ ended: true }>(
      `/together/${encodeURIComponent(sessionId)}/end`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  queueNav: (
    sessionId: string,
    body: { direction?: "next" | "prev" | "auto"; index?: number },
  ) =>
    request<{ session: TogetherSession }>(
      `/together/${encodeURIComponent(sessionId)}/queue/nav`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  queueOptions: (
    sessionId: string,
    body: { shuffle?: boolean; repeat?: TogetherRepeatMode },
  ) =>
    request<{ session: TogetherSession }>(
      `/together/${encodeURIComponent(sessionId)}/queue/options`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),
};

export function sendTogetherFrame(socket: WebSocket | null, frame: Record<string, unknown>): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(frame));
    return true;
  } catch {
    return false;
  }
}
