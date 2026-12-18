import type { User } from "./api";

export type Discoverability = "everyone" | "exact" | "nobody";
export type SuggestionKind = "mutual" | "interests" | "sophia";

export type SuggestionItem = {
  user: User;
  kind: SuggestionKind;
  reason: string;
  mutualCount: number;
  sharedInterests: string[];
  sharedTopics: string[];
};

export type NearbyPerson = User & {
  matchKind: "room" | "area";
  conversationId: string | null;
};

export type NearbyStatus = {
  active: boolean;
  expiresAt: string | null;
  hasArea: boolean;
  roomCode: string | null;
  people: NearbyPerson[];
};

export const DISCOVERABILITY_OPTIONS: { id: Discoverability; label: string; detail: string }[] = [
  { id: "everyone", label: "Everyone", detail: "People can search by your name or @username." },
  { id: "exact", label: "Exact @username only", detail: "Only someone who types your exact @username can find you." },
  { id: "nobody", label: "Nobody", detail: "Hidden from search. Only your QR code or invite link works." },
];

export function suggestionKindLabel(kind: SuggestionKind): string {
  if (kind === "mutual") return "Mutual friends";
  if (kind === "interests") return "Shared interests";
  return "Sophia knows";
}

export function formatRemainingMinutes(expiresAt: string | null, nowMs = Date.now()): string {
  if (!expiresAt) return "";
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  if (diffMs <= 0) return "Expired";
  const mins = Math.ceil(diffMs / 60_000);
  return mins === 1 ? "1 min left" : `${mins} min left`;
}

export function normalizeInterestsDraft(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim().toLowerCase().slice(0, 40);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export function generateRoomCode(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}
