/** Pure helpers for group calls (mesh of up to 8 people). Kept free of React Native so they can be tested. */

export const maxGroupCallParticipants = 8;

export type CallPerson = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl?: string | null;
};

export function personName(person: { displayName?: string | null; username?: string } | undefined | null) {
  return person?.displayName?.trim() || person?.username || "";
}

/** Make a safe absolute URL for a profile photo, or null when there is none. */
export function resolveCallAvatar(url: string | null | undefined, apiUrl: string): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed)) return trimmed;
  if (/^http:\/\//i.test(trimmed)) return null;
  const base = apiUrl.replace(/\/$/, "");
  return trimmed.startsWith("/") ? base + trimmed : base + "/" + trimmed;
}

export function parsePeople(value: unknown): CallPerson[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const people: CallPerson[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    people.push({
      id,
      username: typeof record.username === "string" ? record.username : "",
      displayName: typeof record.displayName === "string" ? record.displayName : null,
      avatarUrl: typeof record.avatarUrl === "string" ? record.avatarUrl : null,
    });
  }
  return people;
}

export function parseIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

/** Merge roster entries, keeping known names and photos when an update leaves them out. */
export function mergePeople(current: readonly CallPerson[], incoming: readonly CallPerson[]): CallPerson[] {
  const byId = new Map(current.map((person) => [person.id, person]));
  for (const person of incoming) {
    const old = byId.get(person.id);
    byId.set(person.id, {
      id: person.id,
      username: person.username || old?.username || "",
      displayName: person.displayName ?? old?.displayName ?? null,
      avatarUrl: person.avatarUrl ?? old?.avatarUrl ?? null,
    });
  }
  return [...byId.values()];
}

export type GridLayout = { columns: number; rows: number };

/** Grid shape for 1 to 8 tiles: 1 full, 2 stacked, 3-4 in 2x2, 5-6 in 2x3, 7-8 in 2x4. */
export function groupGridLayout(tileCount: number): GridLayout {
  const count = Math.max(1, Math.min(maxGroupCallParticipants, Math.floor(tileCount)));
  if (count === 1) return { columns: 1, rows: 1 };
  if (count === 2) return { columns: 1, rows: 2 };
  const rows = Math.ceil(count / 2);
  return { columns: 2, rows };
}

export type VideoCaps = { maxBitrate: number; maxFramerate: number; scaleResolutionDownBy: number };

/**
 * Per-peer upload caps. In a mesh every phone uploads its video once per peer, so the cap shrinks
 * as more people join to keep the total uplink near 1.2-1.5 Mbps.
 */
export function meshVideoCaps(remotePeers: number): VideoCaps {
  const peers = Math.max(1, Math.floor(remotePeers));
  if (peers <= 1) return { maxBitrate: 1_200_000, maxFramerate: 30, scaleResolutionDownBy: 1 };
  if (peers === 2) return { maxBitrate: 600_000, maxFramerate: 24, scaleResolutionDownBy: 1 };
  if (peers <= 4) return { maxBitrate: 350_000, maxFramerate: 20, scaleResolutionDownBy: 1.5 };
  return { maxBitrate: 200_000, maxFramerate: 15, scaleResolutionDownBy: 2 };
}

export type MediaPermissionProblem = "microphone" | "camera" | "both" | "camera-missing" | "microphone-missing" | null;

/** Work out which permission or device problem stopped a call, from the getUserMedia outcome. */
export function mediaPermissionProblem(input: {
  mode: "audio" | "video";
  error?: unknown;
  hasAudio?: boolean;
  hasVideo?: boolean;
}): MediaPermissionProblem {
  if (input.error !== undefined) {
    const error = input.error as { name?: unknown; message?: unknown } | null;
    const name = typeof error?.name === "string" ? error.name : "";
    const message = typeof error?.message === "string" ? error.message : "";
    const text = (name + " " + message).toLowerCase();
    if (/permission|securityerror|notallowed|denied/.test(text)) return input.mode === "video" ? "both" : "microphone";
    if (/notfound|not found|notreadable|in use|could not start/.test(text)) return input.mode === "video" ? "camera-missing" : "microphone-missing";
    return null;
  }
  if (input.hasAudio === false) return "microphone";
  if (input.mode === "video" && input.hasVideo === false) return "camera";
  return null;
}

export type AudioRoute = "SPEAKER_PHONE" | "EARPIECE" | "BLUETOOTH" | "WIRED_HEADSET";

/** Next audio route when the user taps the audio button: speaker -> Bluetooth/wired if present -> earpiece -> speaker. */
export function nextAudioRoute(current: AudioRoute, available: readonly string[], mode: "audio" | "video"): AudioRoute {
  const headset: AudioRoute | null = available.includes("BLUETOOTH")
    ? "BLUETOOTH"
    : available.includes("WIRED_HEADSET") ? "WIRED_HEADSET" : null;
  if (current === "SPEAKER_PHONE") return headset ?? (mode === "video" ? "SPEAKER_PHONE" : "EARPIECE");
  if (current === "BLUETOOTH" || current === "WIRED_HEADSET") return mode === "video" ? "SPEAKER_PHONE" : "EARPIECE";
  return "SPEAKER_PHONE";
}

/** Read the routes returned by InCallManager.chooseAudioRoute (a JSON string or object). */
export function parseAudioRoutes(value: unknown): string[] {
  let decoded: unknown = value;
  if (typeof value === "string") {
    try { decoded = JSON.parse(value); } catch { return []; }
  }
  if (!decoded || typeof decoded !== "object") return [];
  const record = decoded as Record<string, unknown>;
  if (typeof record.availableAudioDeviceList === "string") {
    try { record.availableAudioDeviceList = JSON.parse(record.availableAudioDeviceList); } catch { return []; }
  }
  const list = Array.isArray(record.availableAudioDeviceList) ? record.availableAudioDeviceList : Array.isArray(decoded) ? decoded : [];
  return list.filter((item): item is string => typeof item === "string");
}

/** Who should restart ICE for a pair: the same side that created the original offer. */
export function shouldRestartIce(localUserId: string, remoteUserId: string) {
  return localUserId < remoteUserId;
}

/** Speaking if the audio level (0..1) is above a small threshold. */
export function isSpeaking(level: unknown, threshold = 0.04) {
  return typeof level === "number" && Number.isFinite(level) && level > threshold;
}

/** Pull audio levels per track id out of a getStats report (array, Map or object). */
export function audioLevelsFromStats(report: unknown): { inbound: number | null; outbound: number | null } {
  const entries: Record<string, unknown>[] = [];
  const push = (value: unknown) => { if (value && typeof value === "object") entries.push(value as Record<string, unknown>); };
  if (Array.isArray(report)) report.forEach(push);
  else if (report && typeof (report as Map<string, unknown>).forEach === "function") (report as Map<string, unknown>).forEach((value) => push(value));
  else if (report && typeof report === "object") Object.values(report as Record<string, unknown>).forEach(push);
  let inbound: number | null = null;
  let outbound: number | null = null;
  for (const entry of entries) {
    const kind = entry.kind ?? entry.mediaType;
    if (kind !== "audio") continue;
    const level = typeof entry.audioLevel === "number" ? entry.audioLevel : null;
    if (level === null) continue;
    if (entry.type === "inbound-rtp") inbound = Math.max(inbound ?? 0, level);
    if (entry.type === "media-source" || entry.type === "outbound-rtp") outbound = Math.max(outbound ?? 0, level);
  }
  return { inbound, outbound };
}

export type GroupTileModel = {
  id: string;
  person: { displayName: string | null; username: string; avatarUrl?: string | null } | null;
  url: string | null;
  self?: boolean;
  muted: boolean;
  cameraOff: boolean;
  speaking: boolean;
  ringing?: boolean;
};

/** Tiles for the group grid: yourself first, then people in the call, then people still being rung. */
export function buildGroupTiles(input: {
  selfId: string;
  participants: readonly CallPerson[];
  joinedIds: readonly string[];
  streams: readonly { id: string; url: string }[];
  localUrl: string | null;
  selfMuted: boolean;
  selfCameraOff: boolean;
  peerMedia: Readonly<Record<string, { muted: boolean; cameraOff: boolean }>>;
  speakingIds: readonly string[];
  ringing: boolean;
}): GroupTileModel[] {
  const byId = new Map(input.participants.map((person) => [person.id, person]));
  const joined = new Set(input.joinedIds);
  const streams = new Map(input.streams.map((stream) => [stream.id, stream.url]));
  const speaking = new Set(input.speakingIds);
  const self = byId.get(input.selfId) ?? null;
  const tiles: GroupTileModel[] = [{
    id: input.selfId,
    person: self,
    url: input.localUrl,
    self: true,
    muted: input.selfMuted,
    cameraOff: input.selfCameraOff,
    speaking: speaking.has(input.selfId) && !input.selfMuted,
  }];
  const others = input.participants.filter((person) => person.id !== input.selfId);
  const inCall = others.filter((person) => joined.has(person.id) || streams.has(person.id));
  const waiting = others.filter((person) => !inCall.includes(person));
  for (const person of inCall) {
    const media = input.peerMedia[person.id];
    tiles.push({
      id: person.id,
      person,
      url: streams.get(person.id) ?? null,
      muted: Boolean(media?.muted),
      cameraOff: Boolean(media?.cameraOff),
      speaking: speaking.has(person.id) && !media?.muted,
    });
  }
  // People who were invited but have not answered yet, only while the call is still ringing them.
  if (input.ringing || joined.size < 2) {
    for (const person of waiting) {
      tiles.push({ id: person.id, person, url: null, muted: false, cameraOff: true, speaking: false, ringing: true });
    }
  }
  return tiles.slice(0, maxGroupCallParticipants);
}
