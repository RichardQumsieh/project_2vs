import { z } from "zod";
import { YOUTUBE_VIDEO_ID_RE } from "./listen-together.js";

export const MAX_PLAYLISTS_PER_CONVERSATION = 25;
export const MAX_ITEMS_PER_PLAYLIST = 200;

const uuidSchema = z.string().uuid();

const safeHttpUrlSchema = z
  .string()
  .trim()
  .url()
  .max(500)
  .refine(
    (value) => value.startsWith("https://") || value.startsWith("http://"),
    "Artwork URL must use http or https.",
  );

export const playlistItemInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("youtube"),
    videoId: z.string().trim().regex(YOUTUBE_VIDEO_ID_RE, "Invalid YouTube video ID."),
    title: z.string().trim().min(1).max(160),
    artist: z.string().trim().min(1).max(120).optional().default("YouTube"),
    artworkUrl: safeHttpUrlSchema.optional(),
    durationMs: z.number().int().min(0).max(86_400_000).optional(),
  }),
  z.object({
    kind: z.literal("generated"),
    trackId: uuidSchema,
    title: z.string().trim().min(1).max(160),
    artist: z.string().trim().min(1).max(120).optional().default("Sophia Studio"),
    artworkUrl: safeHttpUrlSchema.optional(),
    durationMs: z.number().int().min(0).max(86_400_000).optional(),
  }),
]);

export type PlaylistItemInput = z.infer<typeof playlistItemInputSchema>;

export const createPlaylistSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  sortByVotes: z.boolean().optional().default(false),
  initialItem: playlistItemInputSchema.optional(),
});

export const updatePlaylistSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(240).nullable().optional(),
  sortByVotes: z.boolean().optional(),
});

export const reorderPlaylistSchema = z.object({
  itemIds: z.array(uuidSchema).min(1).max(MAX_ITEMS_PER_PLAYLIST),
});

export type PlaylistMemberRole = "ADMIN" | "MEMBER";

export type PlaylistUserSummary = {
  userId: string;
  displayName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
};

export type PlaylistItemRecord = {
  id: string;
  playlistId: string;
  kind: "youtube" | "generated";
  videoId: string | null;
  trackId: string | null;
  title: string;
  artist: string;
  artworkUrl: string | null;
  durationMs: number | null;
  position: number;
  addedByUserId: string;
  addedBy?: PlaylistUserSummary;
  createdAt: Date | string;
  voterIds: string[];
};

export type SerializedPlaylistItem = {
  id: string;
  playlistId: string;
  kind: "youtube" | "generated";
  videoId?: string;
  trackId?: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  durationMs?: number;
  position: number;
  addedByUserId: string;
  addedByName: string;
  addedByAvatarUrl?: string | null;
  createdAt: string;
  voteCount: number;
  votedByMe: boolean;
  canRemove: boolean;
};

export type SerializedPlaylist = {
  id: string;
  conversationId: string;
  name: string;
  description?: string;
  createdByUserId: string;
  createdByName: string;
  sortByVotes: boolean;
  trackCount: number;
  totalDurationMs: number;
  coverArtworks: string[];
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
  items: SerializedPlaylistItem[];
};

export class ChatPlaylistError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function resolveUserLabel(user?: PlaylistUserSummary | null): string {
  const display = user?.displayName?.trim();
  if (display) return display;
  const handle = user?.username?.trim();
  if (handle) return handle;
  return "Member";
}

export function resolveItemArtwork(item: {
  kind: string;
  videoId?: string | null;
  artworkUrl?: string | null;
}): string | undefined {
  const explicit = item.artworkUrl?.trim();
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
  if (item.kind === "youtube" && item.videoId && YOUTUBE_VIDEO_ID_RE.test(item.videoId)) {
    return `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
  }
  return undefined;
}

/**
 * Computes up to 4 artwork URLs for the playlist's 2x2 mosaic cover.
 * Uses items in their active display order, deduplicating identical URLs first
 * and falling back to remaining artworks if fewer than 4 distinct ones exist.
 */
export function buildMosaicCoverArtworks(
  items: ReadonlyArray<{ kind: string; videoId?: string | null; artworkUrl?: string | null }>,
): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of items) {
    const url = resolveItemArtwork(item);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    unique.push(url);
    if (unique.length >= 4) break;
  }
  return unique;
}

/**
 * Orders playlist items either manually (position ASC) or by upvotes (voteCount DESC, position ASC).
 */
export function sortPlaylistItems<
  T extends { position: number; createdAt: Date | string; voterIds?: string[]; voteCount?: number },
>(items: ReadonlyArray<T>, sortByVotes: boolean): T[] {
  const copy = [...items];
  copy.sort((a, b) => {
    if (sortByVotes) {
      const va = typeof a.voteCount === "number" ? a.voteCount : (a.voterIds?.length ?? 0);
      const vb = typeof b.voteCount === "number" ? b.voteCount : (b.voterIds?.length ?? 0);
      if (vb !== va) return vb - va;
    }
    if (a.position !== b.position) return a.position - b.position;
    const ta = typeof a.createdAt === "string" ? Date.parse(a.createdAt) : a.createdAt.getTime();
    const tb = typeof b.createdAt === "string" ? Date.parse(b.createdAt) : b.createdAt.getTime();
    return ta - tb;
  });
  return copy;
}

/**
 * Checks whether a conversation member can remove a specific playlist item.
 * Allowed: the user who added the item, the playlist creator, or a group ADMIN.
 */
export function canRemovePlaylistItem(params: {
  userId: string;
  itemAddedByUserId: string;
  playlistCreatedByUserId: string;
  conversationType: "DIRECT" | "GROUP";
  memberRole: PlaylistMemberRole;
}): boolean {
  if (params.userId === params.itemAddedByUserId) return true;
  if (params.userId === params.playlistCreatedByUserId) return true;
  if (params.conversationType === "GROUP" && params.memberRole === "ADMIN") return true;
  return false;
}

/**
 * Checks whether a conversation member can rename/delete a playlist.
 * Allowed: playlist creator, group ADMIN, or either participant in a DIRECT chat.
 */
export function canManagePlaylist(params: {
  userId: string;
  playlistCreatedByUserId: string;
  conversationType: "DIRECT" | "GROUP";
  memberRole: PlaylistMemberRole;
}): boolean {
  if (params.userId === params.playlistCreatedByUserId) return true;
  if (params.conversationType === "DIRECT") return true;
  if (params.conversationType === "GROUP" && params.memberRole === "ADMIN") return true;
  return false;
}

/**
 * Validates that a reorder request contains an exact permutation of the playlist's current item IDs.
 */
export function validateReorderIds(existingIds: ReadonlyArray<string>, requestedIds: ReadonlyArray<string>): boolean {
  if (existingIds.length !== requestedIds.length) return false;
  const existingSet = new Set(existingIds);
  const seen = new Set<string>();
  for (const id of requestedIds) {
    if (!existingSet.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return seen.size === existingSet.size;
}

export function serializePlaylistForUser(params: {
  playlist: {
    id: string;
    conversationId: string;
    name: string;
    description: string | null;
    createdByUserId: string;
    createdBy?: PlaylistUserSummary | null;
    sortByVotes: boolean;
    createdAt: Date | string;
    updatedAt: Date | string;
    items: PlaylistItemRecord[];
  };
  viewerUserId: string;
  conversationType: "DIRECT" | "GROUP";
  viewerRole: PlaylistMemberRole;
}): SerializedPlaylist {
  const { playlist, viewerUserId, conversationType, viewerRole } = params;
  const ordered = sortPlaylistItems(playlist.items, playlist.sortByVotes);

  let totalDurationMs = 0;
  const items: SerializedPlaylistItem[] = ordered.map((item) => {
    if (item.durationMs && item.durationMs > 0) totalDurationMs += item.durationMs;
    const artworkUrl = resolveItemArtwork(item);
    return {
      id: item.id,
      playlistId: item.playlistId,
      kind: item.kind,
      ...(item.videoId ? { videoId: item.videoId } : {}),
      ...(item.trackId ? { trackId: item.trackId } : {}),
      title: item.title,
      artist: item.artist,
      ...(artworkUrl ? { artworkUrl } : {}),
      ...(typeof item.durationMs === "number" ? { durationMs: item.durationMs } : {}),
      position: item.position,
      addedByUserId: item.addedByUserId,
      addedByName: resolveUserLabel(item.addedBy),
      addedByAvatarUrl: item.addedBy?.avatarUrl ?? null,
      createdAt:
        typeof item.createdAt === "string" ? item.createdAt : item.createdAt.toISOString(),
      voteCount: item.voterIds.length,
      votedByMe: item.voterIds.includes(viewerUserId),
      canRemove: canRemovePlaylistItem({
        userId: viewerUserId,
        itemAddedByUserId: item.addedByUserId,
        playlistCreatedByUserId: playlist.createdByUserId,
        conversationType,
        memberRole: viewerRole,
      }),
    };
  });

  return {
    id: playlist.id,
    conversationId: playlist.conversationId,
    name: playlist.name,
    ...(playlist.description ? { description: playlist.description } : {}),
    createdByUserId: playlist.createdByUserId,
    createdByName: resolveUserLabel(playlist.createdBy),
    sortByVotes: playlist.sortByVotes,
    trackCount: items.length,
    totalDurationMs,
    coverArtworks: buildMosaicCoverArtworks(ordered),
    canManage: canManagePlaylist({
      userId: viewerUserId,
      playlistCreatedByUserId: playlist.createdByUserId,
      conversationType,
      memberRole: viewerRole,
    }),
    createdAt:
      typeof playlist.createdAt === "string"
        ? playlist.createdAt
        : playlist.createdAt.toISOString(),
    updatedAt:
      typeof playlist.updatedAt === "string"
        ? playlist.updatedAt
        : playlist.updatedAt.toISOString(),
    items,
  };
}
