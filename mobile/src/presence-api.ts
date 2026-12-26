import { request } from "./api";
import type { CoproduceResponse, HumMelodyNote, HumToMusicResponse, MusicArrangement, MusicGenre, MusicResponse, MusicStyle } from "./music-model";

export type AmbientId = "rain" | "cafe" | "fireplace" | "wind";
export type ReliefIntent = "lonely" | "stress" | "overwhelm" | "bored" | "none";
export type StudioWidget = "breathing" | "journal" | "tictactoe" | "checkin";
export type ActivityKind = "place_vote" | "day_plan" | "studio";

export type RealPlace = {
  id: string;
  title: string;
  neighborhood: string;
  costLabel: string;
  photoUrl: string | null;
  lat: number | null;
  lng: number | null;
  mapsUrl: string | null;
  googlePlaceId: string | null;
  category: string;
  indoor: boolean;
};

export type VoiceTurnResponse = {
  crisis: boolean;
  reply: string;
  helplines?: Array<{ id: string; name: string; contact: string; href: string; note: string; region: string }>;
  confidence: "grounded" | "low";
  remainingToday: number;
  dailyLimit: number;
  intent: ReliefIntent;
  musicAction?: { action: string; prompt?: string; ambience?: string; twist?: string; preference?: string } | null;
};

export type CheckInResponse = {
  title: string;
  body: string;
  remembered: string | null;
  knows: boolean;
  cached: boolean;
  remainingToday: number;
  dailyLimit: number;
};

export type ReliefKitResponse = {
  intent: ReliefIntent;
  title: string;
  soundscape: AmbientId | null;
  studioWidget: StudioWidget;
  place: RealPlace | null;
  needsLocation: boolean;
  honestPlaceNote: string | null;
  cached: boolean;
  remainingToday: number;
  dailyLimit: number;
};

export type ChatActivity = {
  id: string;
  conversationId: string;
  createdByUserId: string;
  kind: ActivityKind;
  status: string;
  title: string;
  payload: {
    places?: RealPlace[];
    stops?: Array<{ id: string; title: string; neighborhood?: string; costLabel?: string; mapsUrl?: string | null }>;
    notes?: Array<{ userId: string; text: string; at: string }>;
    widget?: StudioWidget;
    state?: Record<string, unknown>;
  };
  createdAt: string;
  updatedAt: string;
  votes: Array<{ userId: string; choice: string }>;
  tally: { counts: Record<string, number>; leader: string | null; total: number } | null;
  myVote: string | null;
};

export type TimeCapsule = {
  id: string;
  title: string;
  unlockAt: string;
  createdAt: string;
  openedAt: string | null;
  locked: boolean;
  countdownMs: number;
  body: string | null;
};

export type VoiceToSongResponse = {
  ok: boolean;
  code?: string;
  audioBase64: string | null;
  mimeType: string | null;
  polishedTakeBase64: string | null;
  title: string;
  detail: string;
  modelId: string | null;
  analysis: {
    key: string;
    scale: "major" | "minor";
    bpm: number;
    takeDurationMs: number;
    voicedRatio: number;
    avgCorrectionCents: number;
    melodySummary: string;
    transcribedLyrics: string | null;
    usedIsolation: boolean;
    usedVoiceChanger: boolean;
    usedAudioReference: boolean;
  } | null;
  stages: Array<{ id: string; ok: boolean; detail: string }>;
  tokenCost: number;
};

export const presenceApi = {
  ambient: () => request<{ soundscapes: Array<{ id: AmbientId }>; tokenCost: number; spatial?: string[]; musicStyles?: MusicStyle[] }>("/companion/ambient"),
  music: (body: { style?: MusicStyle; prompt?: string; lang: "en" | "ar" }) =>
    request<MusicResponse>("/companion/music", { method: "POST", body: JSON.stringify(body) }),
  coproduce: (body: { message?: string; prompt?: string; lang: "en" | "ar"; genre?: MusicGenre; arrangement?: MusicArrangement; history?: Array<{ role: "user" | "sophia"; text: string }>; preferences?: Record<string, unknown>; durationMs?: 15000 | 30000 | 60000 | 120000; instrumental?: boolean; lyrics?: string; vocalStyle?: string; renderMode?: "auto" | "neural" | "studio" }) =>
    request<CoproduceResponse>("/companion/music/coproduce", { method: "POST", body: JSON.stringify(body) }),
  musicPreferences: () => request<{ preferences: Record<string, unknown>; tokenCost: number }>("/companion/music/preferences"),
  saveMusicPreferences: (body: Record<string, unknown>) =>
    request<{ ok: true; preferences: Record<string, unknown> }>("/companion/music/preferences", { method: "PUT", body: JSON.stringify(body) }),
  musicReference: (q: string) =>
    request<{ query: string; tracks: Array<{ trackId: number; title: string; artist: string; album: string; year: string; artworkUrl: string; previewUrl: string; trackViewUrl: string; genre: string; copyright: string }>; source: string; tokenCost: number }>(`/companion/music/reference?q=${encodeURIComponent(q)}`),
  musicSearch: (q: string, pageToken?: string | null) =>
    request<{ query: string; source: "youtube" | "itunes"; youtubeAvailable: boolean; fallbackNote: string | null; nextPageToken?: string | null; tracks: Array<Record<string, unknown> & { title: string; artist: string; artworkUrl: string; videoId?: string; previewUrl?: string; trackId?: number; album?: string; year?: string; copyright?: string; durationMs?: number; channelTitle?: string }>; tokenCost: number }>(`/companion/music/search?q=${encodeURIComponent(q)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`),
  musicInspire: (body: { title: string; channel?: string; lang: "en" | "ar" }) =>
    request<{ idea: string; genre: MusicGenre; mood: string; era: string; instrumental: boolean; bpm: string; source: string; tokenCost: number }>("/companion/music/inspire", { method: "POST", body: JSON.stringify(body) }),
  voiceToSong: (
    file: { uri: string; name: string; type: string },
    meta: {
      style: string;
      mood: string;
      vocalVoiceId: string;
      autotuneStrength: number;
      keyOverride?: string;
      durationMs: number;
      notes?: string;
      title?: string;
    },
  ) => {
    const form = new FormData();
    form.append("audio", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
    form.append("style", meta.style);
    form.append("mood", meta.mood);
    form.append("vocalVoiceId", meta.vocalVoiceId);
    form.append("autotuneStrength", String(meta.autotuneStrength));
    form.append("durationMs", String(meta.durationMs));
    if (meta.keyOverride) form.append("keyOverride", meta.keyOverride);
    if (meta.notes) form.append("notes", meta.notes);
    if (meta.title) form.append("title", meta.title);
    return request<VoiceToSongResponse>("/companion/music/voice-to-song", { method: "POST", body: form });
  },
  writeLyrics: (body: { idea: string; genre?: string; vocalStyle?: string; lang: "en" | "ar" }) =>
    request<{ lyrics: string; source: string; tokenCost: number }>("/companion/music/lyrics", { method: "POST", body: JSON.stringify(body) }),
  listMusicSongs: () => request<{ songs: unknown[]; tokenCost: number }>("/companion/music/songs"),
  saveMusicSongs: (songs: unknown[]) =>
    request<{ ok: true; songs: unknown[] }>("/companion/music/songs", { method: "PUT", body: JSON.stringify({ songs }) }),
  deleteMusicSong: (id: string) =>
    request<{ ok: true; songs: unknown[] }>(`/companion/music/songs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  humToMusic: (body: { melody: HumMelodyNote[]; key: string; scale: string; bpm: number; genre?: MusicGenre; room?: string; lang: "en" | "ar" }) =>
    request<HumToMusicResponse>("/companion/music/hum-to-music", { method: "POST", body: JSON.stringify(body) }),
  voiceTurn: (body: { message: string; lang: "en" | "ar"; history?: Array<{ role: "user" | "sophia"; text: string }> }) =>
    request<VoiceTurnResponse>("/companion/voice-turn", { method: "POST", body: JSON.stringify(body) }),
  checkIn: (lang: "en" | "ar") => request<CheckInResponse>("/companion/check-in?lang=" + lang),
  reliefKit: (body: { text?: string; intent?: ReliefIntent; lang: "en" | "ar"; city?: string; lat?: number; lng?: number }) =>
    request<ReliefKitResponse>("/companion/relief-kit", { method: "POST", body: JSON.stringify(body) }),
  activityPlaces: (params: { lang: "en" | "ar"; lat?: number; lng?: number; city?: string }) => {
    const qs = new URLSearchParams({ lang: params.lang });
    if (params.city) qs.set("city", params.city);
    if (typeof params.lat === "number" && typeof params.lng === "number") {
      qs.set("lat", String(params.lat));
      qs.set("lng", String(params.lng));
    }
    return request<{ places: RealPlace[]; needsLocation: boolean }>("/horizon/activity-places?" + qs.toString());
  },
  listActivities: (conversationId: string) => request<{ activities: ChatActivity[] }>(`/conversations/${encodeURIComponent(conversationId)}/activities`),
  createActivity: (conversationId: string, body: { kind: ActivityKind; lang: "en" | "ar"; lat?: number; lng?: number; city?: string; widget?: StudioWidget; title?: string }) =>
    request<{ activity: ChatActivity }>(`/conversations/${encodeURIComponent(conversationId)}/activities`, { method: "POST", body: JSON.stringify(body) }),
  getActivity: (conversationId: string, activityId: string) =>
    request<{ activity: ChatActivity }>(`/conversations/${encodeURIComponent(conversationId)}/activities/${encodeURIComponent(activityId)}`),
  voteActivity: (conversationId: string, activityId: string, choice: string) =>
    request<{ activity: ChatActivity }>(`/conversations/${encodeURIComponent(conversationId)}/activities/${encodeURIComponent(activityId)}/vote`, { method: "POST", body: JSON.stringify({ choice }) }),
  patchActivity: (conversationId: string, activityId: string, body: { note?: string; widgetState?: Record<string, unknown>; status?: "open" | "closed" }) =>
    request<{ activity: ChatActivity }>(`/conversations/${encodeURIComponent(conversationId)}/activities/${encodeURIComponent(activityId)}`, { method: "PATCH", body: JSON.stringify(body) }),
  listCapsules: () => request<{ capsules: TimeCapsule[] }>("/capsules"),
  createCapsule: (body: { title: string; body: string; unlockAt: string }) =>
    request<{ capsule: TimeCapsule }>("/capsules", { method: "POST", body: JSON.stringify(body) }),
  openCapsule: (id: string) => request<{ capsule: TimeCapsule }>(`/capsules/${encodeURIComponent(id)}/open`, { method: "POST", body: JSON.stringify({}) }),
  deleteCapsule: (id: string) => request<{ deleted: boolean }>(`/capsules/${encodeURIComponent(id)}`, { method: "DELETE" }),
};
