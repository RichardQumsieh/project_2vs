import { request } from "./api";
import type { MemoriesReply, Itinerary, JourneyDetail, JourneyMood, JourneyPerson, JourneyStop, JourneySummary, LocationPrecision } from "./journey-model";

type DetailReply = { journey: JourneyDetail; people: Record<string, JourneyPerson> };
const path = (id: string) => "/journeys/" + encodeURIComponent(id);

export type NewJourneyInput = {
  title: string;
  cover?: string | null;
  startsAt: string;
  endsAt?: string | null;
  audience: { kind: "contacts"; userIds: string[] } | { kind: "group"; groupId: string };
  participantIds?: string[];
  plan?: { place: string; note?: string; mood?: JourneyMood | null; at?: string }[];
};
export type StopInput = {
  place?: string;
  note?: string | null;
  mood?: JourneyMood | null;
  at?: string;
  planned?: boolean;
  location?: { lat: number; lng: number; precision: LocationPrecision; keepDays?: 0 | 1 | 7 | 30 } | null;
  photoIds?: string[];
  caption?: string | null;
};

export const journeysApi = {
  list: () => request<{ mine: JourneySummary[]; friends: JourneySummary[]; people: Record<string, JourneyPerson> }>("/journeys"),
  memories: (date: string, tz: number) => request<MemoriesReply>("/journeys/memories?date=" + encodeURIComponent(date) + "&tz=" + tz),
  get: (id: string) => request<DetailReply>(path(id)),
  create: (input: NewJourneyInput) => request<DetailReply>("/journeys", { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, patch: { title?: string; cover?: string | null; end?: true; endsAt?: string | null; participantIds?: string[]; audienceUserIds?: string[] }) =>
    request<DetailReply>(path(id), { method: "PATCH", body: JSON.stringify(patch) }),
  remove: (id: string) => request<{ ok: true }>(path(id), { method: "DELETE" }),
  addStop: (id: string, stop: StopInput & { place: string }) => request<{ stop: JourneyStop }>(path(id) + "/stops", { method: "POST", body: JSON.stringify(stop) }),
  updateStop: (id: string, stopId: string, patch: StopInput) => request<{ stop: JourneyStop }>(path(id) + "/stops/" + encodeURIComponent(stopId), { method: "PATCH", body: JSON.stringify(patch) }),
  removeStop: (id: string, stopId: string) => request<{ ok: true }>(path(id) + "/stops/" + encodeURIComponent(stopId), { method: "DELETE" }),
  uploadPhoto: (id: string, base64: string) => request<{ id: string; width: number; height: number }>(path(id) + "/photos", { method: "POST", body: JSON.stringify({ mime: "image/jpeg", data: base64 }) }),
  photoPath: (id: string, photoId: string) => path(id) + "/photos/" + encodeURIComponent(photoId),
  startLive: (id: string, input: { precision: LocationPrecision; minutes: number; viewerIds?: string[] }) =>
    request<{ live: { precision: LocationPrecision; expiresAt: string; viewerIds: string[] } }>(path(id) + "/live", { method: "PUT", body: JSON.stringify(input) }),
  sendPosition: (id: string, position: { lat: number; lng: number; accuracy?: number }) => request<{ ok: true; expiresAt: string }>(path(id) + "/live/position", { method: "POST", body: JSON.stringify(position) }),
  stopLive: (id: string) => request<{ ok: true }>(path(id) + "/live", { method: "DELETE" }),
  quota: () => request<{ limit: number; remaining: number }>("/journeys/ai/quota"),
  itinerary: (prompt: string, language: "en" | "ar", startsAt?: string) =>
    request<{ itinerary: Itinerary; remaining: number }>("/journeys/ai/itinerary", { method: "POST", body: JSON.stringify({ prompt, language, ...(startsAt ? { startsAt } : {}) }) }),
  suggestNext: (id: string, language: "en" | "ar") =>
    request<{ suggestion: { place: string; note: string | null; why: string | null; mood: JourneyMood | null }; remaining: number }>(path(id) + "/ai/next", { method: "POST", body: JSON.stringify({ language }) }),
  caption: (id: string, stopId: string, language: "en" | "ar") => request<{ stop: JourneyStop; remaining: number }>(path(id) + "/ai/caption", { method: "POST", body: JSON.stringify({ stopId, language }) }),
  recap: (id: string, language: "en" | "ar") => request<{ recap: { title: string; story: string; createdAt: string }; remaining: number }>(path(id) + "/ai/recap", { method: "POST", body: JSON.stringify({ language }) }),
};
