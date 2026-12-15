import { API_URL, request } from "./api";
import type { GlowAudience, GlowDesign, GlowFeed, GlowItem, GlowKind, GlowPerson } from "./glows-model";

export type GlowUploadPlan = { mode: "multipart"; partBytes: number; partCount: number } | { mode: "inline" } | null;
export type GlowMediaInfo = { mime: string; byteSize: number; durationSec?: number; width?: number; height?: number };

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const path = (id: string, rest = "") => "/glows/" + encodeURIComponent(id) + rest;

/** Video links are paths on the API (its range-capable stream route); photos are absolute bucket or data: links. */
export function resolveGlowMediaUrl(url: string, base = API_URL) {
  return url.startsWith("/") ? base.replace(/\/$/, "") + url : url;
}

/** Glows API. Kept out of api.ts so the feature stays self-contained. */
export const glowsApi = {
  feed: () => request<GlowFeed>("/glows"),
  audience: () => request<{ contacts: GlowPerson[]; closeFriendIds: string[] }>("/glows/audience"),
  setCloseFriends: (userIds: string[]) => request<{ closeFriendIds: string[] }>("/glows/close-friends", json("PUT", { userIds })),
  create: (body: { kind: GlowKind; audience: GlowAudience; customUserIds: string[]; design: GlowDesign; media?: GlowMediaInfo }) =>
    request<{ glow: GlowItem; upload: GlowUploadPlan }>("/glows", json("POST", body)),
  partUrls: (id: string, partNumbers: number[]) => request<{ parts: { partNumber: number; url: string }[] }>(path(id, "/upload/parts"), json("POST", { partNumbers })),
  uploadedParts: (id: string) => request<{ status: string; parts: { partNumber: number; etag: string; size: number }[] }>(path(id, "/upload")),
  complete: (id: string, parts: { partNumber: number; etag: string }[]) => request<{ glow: GlowItem }>(path(id, "/upload/complete"), json("POST", { parts })),
  uploadInline: (id: string, base64: string) => request<{ glow: GlowItem }>(path(id, "/upload/inline"), json("PUT", { base64 })),
  media: async (id: string) => {
    const result = await request<{ url: string; mime: string; expiresAt: string }>(path(id, "/media"), json("POST", {}));
    return { ...result, url: resolveGlowMediaUrl(result.url) };
  },
  view: (id: string) => request<{ ok: true }>(path(id, "/view"), json("POST", {})),
  react: (id: string, emoji: string | null) => request<{ ok: true; reaction: string | null }>(path(id, "/react"), json("POST", { emoji })),
  viewers: (id: string) => request<{ viewers: { person: GlowPerson; viewedAt: string; reaction: string | null }[] }>(path(id, "/viewers")),
  remove: (id: string) => request<{ ok: true }>(path(id), json("DELETE")),
};
