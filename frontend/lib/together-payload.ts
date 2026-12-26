export const TOGETHER_PAYLOAD_PREFIX = "PM1TOG:";

export type TogetherChatPayload = {
  sessionId: string;
  kind: "youtube" | "generated";
  videoId?: string;
  trackId?: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  durationMs?: number;
  hostName?: string;
};

export function encodeTogetherPayload(payload: TogetherChatPayload): string {
  return TOGETHER_PAYLOAD_PREFIX + JSON.stringify(payload);
}

export function parseTogetherPayload(plaintext: string): TogetherChatPayload | null {
  if (!plaintext.startsWith(TOGETHER_PAYLOAD_PREFIX)) return null;
  try {
    const raw = JSON.parse(plaintext.slice(TOGETHER_PAYLOAD_PREFIX.length)) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.sessionId !== "string" || !raw.sessionId) return null;
    if (raw.kind !== "youtube" && raw.kind !== "generated") return null;
    if (typeof raw.title !== "string" || !raw.title.trim()) return null;
    return {
      sessionId: raw.sessionId,
      kind: raw.kind,
      videoId: typeof raw.videoId === "string" ? raw.videoId : undefined,
      trackId: typeof raw.trackId === "string" ? raw.trackId : undefined,
      title: raw.title.trim().slice(0, 160),
      artist: typeof raw.artist === "string" && raw.artist.trim() ? raw.artist.trim().slice(0, 120) : raw.kind === "youtube" ? "YouTube" : "Sophia Studio",
      artworkUrl: typeof raw.artworkUrl === "string" ? raw.artworkUrl : undefined,
      durationMs: typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) ? raw.durationMs : undefined,
      hostName: typeof raw.hostName === "string" ? raw.hostName.trim().slice(0, 80) : undefined,
    };
  } catch {
    return null;
  }
}

export function togetherPreviewText(payload: TogetherChatPayload): string {
  const prefix = payload.kind === "youtube" ? "🎬" : "🎧";
  const who = payload.hostName ? `${payload.hostName}: ` : "";
  return `${prefix} ${who}${payload.title}`.slice(0, 200);
}
