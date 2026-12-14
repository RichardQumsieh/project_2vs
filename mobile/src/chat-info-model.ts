import { parseChatPayload } from "../../frontend/lib/chat-payload";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import type { ProfileStatus } from "../../frontend/lib/profile-status";

/** Pure logic behind the chat info screen (Board, Members, Media). No React, no network. */

export type InfoMember = {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl?: string | null;
  status?: ProfileStatus | null;
  role: "ADMIN" | "MEMBER";
};

export function adminCount(members: readonly InfoMember[]) {
  return members.filter((member) => member.role === "ADMIN").length;
}

export type MemberPlan = {
  isSelf: boolean;
  canPromote: boolean;
  canDemote: boolean;
  canRemove: boolean;
  /** Why an action the viewer might expect is unavailable (shown instead of a silent no-op). */
  blocked?: string;
};

/**
 * What the viewer may do to one member. Only admins manage members, and the group must always keep
 * at least one admin: the last admin can neither step down nor be removed.
 */
export function memberPlan(input: { members: readonly InfoMember[]; selfUserId: string | null; targetUserId: string; group?: boolean }): MemberPlan {
  const none: MemberPlan = { isSelf: false, canPromote: false, canDemote: false, canRemove: false };
  if (input.group === false) return none;
  const viewer = input.members.find((member) => member.userId === input.selfUserId);
  const target = input.members.find((member) => member.userId === input.targetUserId);
  if (!viewer || !target || viewer.role !== "ADMIN") return none;
  const admins = adminCount(input.members);
  if (target.userId === viewer.userId) {
    return admins > 1
      ? { isSelf: true, canPromote: false, canDemote: true, canRemove: false }
      : { isSelf: true, canPromote: false, canDemote: false, canRemove: false, blocked: "You are the only admin. Make someone else an admin first." };
  }
  if (target.role === "ADMIN") {
    // The viewer is also an admin, so at least one admin always remains.
    return { isSelf: false, canPromote: false, canDemote: true, canRemove: true };
  }
  return { isSelf: false, canPromote: true, canDemote: false, canRemove: true };
}

export type MemberAction = "promote" | "demote" | "remove";

export function confirmCopy(action: MemberAction, label: string) {
  if (action === "promote") return { title: "Make " + label + " an admin?", message: "Admins can rename the group, add and remove people, and change roles.", confirm: "Make admin", destructive: false };
  if (action === "demote") return { title: "Remove " + label + " as admin?", message: "They stay in the group as a regular member.", confirm: "Remove admin", destructive: true };
  return { title: "Remove " + label + " from the group?", message: "They lose access to new messages. The group's encryption keys are rotated so they cannot read what comes next.", confirm: "Remove", destructive: true };
}

/** Members of a 1:1 chat: you and the other person, with no roles to manage. */
export function directMembers(conversation: { peer: { id: string; username: string; displayName?: string | null; avatarUrl?: string | null; status?: ProfileStatus | null } | null }, selfUserId: string | null): InfoMember[] {
  const list: InfoMember[] = [];
  if (selfUserId) list.push({ userId: selfUserId, username: "you", displayName: "You", role: "MEMBER" });
  if (conversation.peer) {
    list.push({ userId: conversation.peer.id, username: conversation.peer.username, displayName: conversation.peer.displayName ?? null, avatarUrl: conversation.peer.avatarUrl ?? null, status: conversation.peer.status ?? null, role: "MEMBER" });
  }
  return list;
}

// ---------- media ----------

export type MediaKind = "image" | "album" | "video" | "voice" | "file";
export type MediaFilter = "all" | "photos" | "videos" | "audio" | "files";
export type MediaItem = { message: LocalMessage; kind: MediaKind; at: number };

export const MEDIA_FILTERS: { id: MediaFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "photos", label: "Photos" },
  { id: "videos", label: "Videos" },
  { id: "audio", label: "Voice" },
  { id: "files", label: "Files" },
];

function kindMatches(kind: MediaKind, filter: MediaFilter) {
  if (filter === "all") return true;
  if (filter === "photos") return kind === "image" || kind === "album";
  if (filter === "videos") return kind === "video";
  if (filter === "audio") return kind === "voice";
  return kind === "file";
}

/** Every media message in a chat, newest first. */
export function mediaItems(messages: readonly LocalMessage[], filter: MediaFilter = "all"): MediaItem[] {
  const out: MediaItem[] = [];
  for (const message of messages) {
    const payload = parseChatPayload(message.plaintext);
    if (payload.type !== "image" && payload.type !== "album" && payload.type !== "video" && payload.type !== "voice" && payload.type !== "file") continue;
    if (!kindMatches(payload.type, filter)) continue;
    const at = Date.parse(message.createdAt);
    out.push({ message, kind: payload.type, at: Number.isFinite(at) ? at : 0 });
  }
  return out.sort((a, b) => b.at - a.at || (a.message.id < b.message.id ? 1 : -1));
}

export function mediaCounts(messages: readonly LocalMessage[]): Record<MediaFilter, number> {
  const all = mediaItems(messages);
  const count = (filter: MediaFilter) => all.filter((item) => kindMatches(item.kind, filter)).length;
  return { all: all.length, photos: count("photos"), videos: count("videos"), audio: count("audio"), files: count("files") };
}

/** The viewer's next item, wrapping nothing: null at either end. */
export function neighbourMedia(items: readonly MediaItem[], messageId: string, step: 1 | -1) {
  const index = items.findIndex((item) => item.message.id === messageId);
  if (index === -1) return null;
  return items[index + step] ?? null;
}

/** Keep the viewer on a sensible item after one is deleted. */
export function indexAfterDelete(length: number, deletedIndex: number) {
  if (length <= 1) return -1;
  return Math.min(deletedIndex, length - 2);
}

// ---------- show in chat ----------

type RowLike = { kind: string; message?: { id: string; logicalMessageId?: string } };

/** The FlatList row that holds a message (by its id or its logical id), or -1 when it is not loaded. */
export function findRowIndex(rows: readonly RowLike[], messageId: string) {
  return rows.findIndex((row) => row.kind === "message" && (row.message?.id === messageId || row.message?.logicalMessageId === messageId));
}

export type JumpPlan = { action: "scroll"; index: number } | { action: "not-loaded" };

export function planJump(rows: readonly RowLike[], messageId: string): JumpPlan {
  const index = findRowIndex(rows, messageId);
  return index === -1 ? { action: "not-loaded" } : { action: "scroll", index };
}

export const HIGHLIGHT_MS = 2200;

// ---------- board ----------

export type BoardStats = {
  messages: number;
  media: Record<MediaFilter, number>;
  firstAt: number | null;
  lastAt: number | null;
  /** Message count per sender (userId, or "me" for you). */
  bySender: { key: string; count: number }[];
};

export function boardStats(messages: readonly LocalMessage[], selfUserId: string | null): BoardStats {
  const real = messages.filter((message) => {
    const payload = parseChatPayload(message.plaintext);
    return payload.type !== "system" && payload.type !== "waiting";
  });
  const times = real.map((message) => Date.parse(message.createdAt)).filter(Number.isFinite);
  const counts = new Map<string, number>();
  for (const message of real) {
    const key = message.fromMe ? selfUserId ?? "me" : message.senderUserId ?? "unknown";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    messages: real.length,
    media: mediaCounts(messages),
    firstAt: times.length ? Math.min(...times) : null,
    lastAt: times.length ? Math.max(...times) : null,
    bySender: [...counts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
  };
}
