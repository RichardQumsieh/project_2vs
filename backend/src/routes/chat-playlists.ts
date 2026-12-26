import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { redis } from "../redis.js";
import {
  ChatPlaylistError,
  MAX_ITEMS_PER_PLAYLIST,
  MAX_PLAYLISTS_PER_CONVERSATION,
  canManagePlaylist,
  canRemovePlaylistItem,
  createPlaylistSchema,
  playlistItemInputSchema,
  reorderPlaylistSchema,
  resolveItemArtwork,
  serializePlaylistForUser,
  updatePlaylistSchema,
  validateReorderIds,
  type PlaylistItemInput,
  type PlaylistItemRecord,
  type PlaylistMemberRole,
} from "../chat-playlists.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type MembershipContext = {
  conversationId: string;
  conversationType: "DIRECT" | "GROUP";
  role: PlaylistMemberRole;
};

async function requireConversationMembership(
  conversationId: string,
  userId: string,
): Promise<MembershipContext> {
  if (!UUID_RE.test(conversationId)) {
    throw new ChatPlaylistError(400, "Invalid conversation id.");
  }
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    include: { conversation: { select: { type: true } } },
  });
  if (!member) {
    throw new ChatPlaylistError(403, "Not a member of this conversation.");
  }
  return {
    conversationId,
    conversationType: member.conversation.type === "GROUP" ? "GROUP" : "DIRECT",
    role: member.role === "ADMIN" ? "ADMIN" : "MEMBER",
  };
}

async function ensureGeneratedTrackAccess(
  item: PlaylistItemInput,
  userId: string,
  conversationId: string,
): Promise<void> {
  if (item.kind !== "generated") return;
  const track = await prisma.sharedMusicTrack.findUnique({
    where: { id: item.trackId },
    select: { id: true, ownerUserId: true },
  });
  if (!track) {
    throw new ChatPlaylistError(404, "Studio track not found.");
  }
  if (track.ownerUserId !== userId) {
    // Allow adding if user is a member of any conversation that already has access to this track
    const existingAccess = await prisma.sharedMusicAccess.findFirst({
      where: {
        trackId: track.id,
        conversation: {
          members: { some: { userId } },
        },
      },
      select: { trackId: true },
    });
    if (!existingAccess) {
      throw new ChatPlaylistError(403, "You do not have access to share this Studio track.");
    }
  }
  // Ensure this conversation has streaming access so every member can play the track
  await prisma.sharedMusicAccess.upsert({
    where: { trackId_conversationId: { trackId: track.id, conversationId } },
    create: { trackId: track.id, conversationId, sharedByUserId: userId },
    update: {},
  });
}

async function loadPlaylistRecord(playlistId: string) {
  return prisma.chatPlaylist.findUnique({
    where: { id: playlistId },
    include: {
      conversation: { select: { id: true, type: true } },
      createdBy: { select: { id: true, displayName: true, username: true, avatarUrl: true } },
      items: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: {
          addedBy: { select: { id: true, displayName: true, username: true, avatarUrl: true } },
          votes: { select: { userId: true } },
        },
      },
    },
  });
}

function toPlaylistInput(raw: NonNullable<Awaited<ReturnType<typeof loadPlaylistRecord>>>) {
  const items: PlaylistItemRecord[] = raw.items.map((it) => ({
    id: it.id,
    playlistId: it.playlistId,
    kind: it.kind === "generated" ? "generated" : "youtube",
    videoId: it.videoId,
    trackId: it.trackId,
    title: it.title,
    artist: it.artist,
    artworkUrl: it.artworkUrl,
    durationMs: it.durationMs,
    position: it.position,
    addedByUserId: it.addedByUserId,
    addedBy: {
      userId: it.addedBy.id,
      displayName: it.addedBy.displayName,
      username: it.addedBy.username,
      avatarUrl: it.addedBy.avatarUrl,
    },
    createdAt: it.createdAt,
    voterIds: it.votes.map((v) => v.userId),
  }));
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    name: raw.name,
    description: raw.description,
    createdByUserId: raw.createdByUserId,
    createdBy: {
      userId: raw.createdBy.id,
      displayName: raw.createdBy.displayName,
      username: raw.createdBy.username,
      avatarUrl: raw.createdBy.avatarUrl,
    },
    sortByVotes: raw.sortByVotes,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    items,
  };
}

async function broadcastPlaylistUpdated(
  playlistId: string,
  actorUserId: string,
  reason: string,
): Promise<void> {
  const raw = await loadPlaylistRecord(playlistId);
  if (!raw) return;
  const members = await prisma.conversationMember.findMany({
    where: { conversationId: raw.conversationId },
    select: { userId: true, role: true },
  });
  const conversationType = raw.conversation.type === "GROUP" ? "GROUP" : "DIRECT";
  const mapped = toPlaylistInput(raw);
  await Promise.all(
    members.map((m) => {
      const playlist = serializePlaylistForUser({
        playlist: mapped,
        viewerUserId: m.userId,
        conversationType,
        viewerRole: m.role === "ADMIN" ? "ADMIN" : "MEMBER",
      });
      const frame = JSON.stringify({
        type: "playlist:updated",
        conversationId: raw.conversationId,
        playlistId: raw.id,
        playlist,
        actorUserId,
        reason,
      });
      return redis.publish(`user:${m.userId}`, frame).catch(() => undefined);
    }),
  );
}

async function broadcastPlaylistDeleted(
  conversationId: string,
  playlistId: string,
  actorUserId: string,
): Promise<void> {
  const members = await prisma.conversationMember.findMany({
    where: { conversationId },
    select: { userId: true },
  });
  const frame = JSON.stringify({
    type: "playlist:deleted",
    conversationId,
    playlistId,
    actorUserId,
  });
  await Promise.all(
    members.map((m) => redis.publish(`user:${m.userId}`, frame).catch(() => undefined)),
  );
}

export async function chatPlaylistRoutes(app: FastifyInstance) {
  // List all playlists in a conversation
  app.get<{ Params: { conversationId: string } }>(
    "/conversations/:conversationId/playlists",
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      try {
        const mem = await requireConversationMembership(request.params.conversationId, session.sub);
        const rows = await prisma.chatPlaylist.findMany({
          where: { conversationId: mem.conversationId },
          orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
          include: {
            conversation: { select: { id: true, type: true } },
            createdBy: { select: { id: true, displayName: true, username: true, avatarUrl: true } },
            items: {
              orderBy: [{ position: "asc" }, { createdAt: "asc" }],
              include: {
                addedBy: { select: { id: true, displayName: true, username: true, avatarUrl: true } },
                votes: { select: { userId: true } },
              },
            },
          },
        });
        const playlists = rows.map((raw) =>
          serializePlaylistForUser({
            playlist: toPlaylistInput(raw),
            viewerUserId: session.sub,
            conversationType: mem.conversationType,
            viewerRole: mem.role,
          }),
        );
        return { playlists };
      } catch (err) {
        if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );

  // Create a playlist in a conversation (with optional initial item)
  app.post<{ Params: { conversationId: string } }>(
    "/conversations/:conversationId/playlists",
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      const parsed = createPlaylistSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid playlist payload." });
      }
      try {
        const mem = await requireConversationMembership(request.params.conversationId, session.sub);
        const count = await prisma.chatPlaylist.count({
          where: { conversationId: mem.conversationId },
        });
        if (count >= MAX_PLAYLISTS_PER_CONVERSATION) {
          throw new ChatPlaylistError(400, `A chat can have up to ${MAX_PLAYLISTS_PER_CONVERSATION} playlists.`);
        }

        const initial = parsed.data.initialItem;
        if (initial) {
          await ensureGeneratedTrackAccess(initial, session.sub, mem.conversationId);
        }

        const created = await prisma.chatPlaylist.create({
          data: {
            conversationId: mem.conversationId,
            name: parsed.data.name,
            description: parsed.data.description || null,
            createdByUserId: session.sub,
            sortByVotes: parsed.data.sortByVotes,
            ...(initial
              ? {
                  items: {
                    create: {
                      kind: initial.kind,
                      videoId: initial.kind === "youtube" ? initial.videoId : null,
                      trackId: initial.kind === "generated" ? initial.trackId : null,
                      title: initial.title,
                      artist: initial.artist,
                      artworkUrl: resolveItemArtwork(initial) ?? null,
                      durationMs: initial.durationMs ?? null,
                      position: 0,
                      addedByUserId: session.sub,
                    },
                  },
                }
              : {}),
          },
          select: { id: true },
        });

        const raw = await loadPlaylistRecord(created.id);
        if (!raw) throw new ChatPlaylistError(500, "Failed to load created playlist.");
        void broadcastPlaylistUpdated(created.id, session.sub, "created");

        return reply.code(201).send({
          playlist: serializePlaylistForUser({
            playlist: toPlaylistInput(raw),
            viewerUserId: session.sub,
            conversationType: mem.conversationType,
            viewerRole: mem.role,
          }),
        });
      } catch (err) {
        if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );

  // Get single playlist
  app.get<{ Params: { playlistId: string } }>("/playlists/:playlistId", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    if (!UUID_RE.test(request.params.playlistId)) {
      return reply.code(400).send({ error: "Invalid playlist id." });
    }
    try {
      const raw = await loadPlaylistRecord(request.params.playlistId);
      if (!raw) return reply.code(404).send({ error: "Playlist not found." });
      const mem = await requireConversationMembership(raw.conversationId, session.sub);
      return {
        playlist: serializePlaylistForUser({
          playlist: toPlaylistInput(raw),
          viewerUserId: session.sub,
          conversationType: mem.conversationType,
          viewerRole: mem.role,
        }),
      };
    } catch (err) {
      if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // Update playlist (rename, description, sortByVotes)
  app.patch<{ Params: { playlistId: string } }>("/playlists/:playlistId", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    if (!UUID_RE.test(request.params.playlistId)) {
      return reply.code(400).send({ error: "Invalid playlist id." });
    }
    const parsed = updatePlaylistSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid update payload." });
    }
    try {
      const existing = await prisma.chatPlaylist.findUnique({
        where: { id: request.params.playlistId },
        select: { id: true, conversationId: true, createdByUserId: true },
      });
      if (!existing) return reply.code(404).send({ error: "Playlist not found." });
      const mem = await requireConversationMembership(existing.conversationId, session.sub);

      const wantsRenameOrDesc =
        parsed.data.name !== undefined || parsed.data.description !== undefined;
      if (
        wantsRenameOrDesc &&
        !canManagePlaylist({
          userId: session.sub,
          playlistCreatedByUserId: existing.createdByUserId,
          conversationType: mem.conversationType,
          memberRole: mem.role,
        })
      ) {
        throw new ChatPlaylistError(403, "Only the playlist creator or a group admin can edit playlist details.");
      }

      await prisma.chatPlaylist.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description || null } : {}),
          ...(parsed.data.sortByVotes !== undefined ? { sortByVotes: parsed.data.sortByVotes } : {}),
        },
      });

      const raw = await loadPlaylistRecord(existing.id);
      if (!raw) throw new ChatPlaylistError(404, "Playlist not found.");
      void broadcastPlaylistUpdated(existing.id, session.sub, "updated");

      return {
        playlist: serializePlaylistForUser({
          playlist: toPlaylistInput(raw),
          viewerUserId: session.sub,
          conversationType: mem.conversationType,
          viewerRole: mem.role,
        }),
      };
    } catch (err) {
      if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // Delete playlist
  app.delete<{ Params: { playlistId: string } }>("/playlists/:playlistId", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    if (!UUID_RE.test(request.params.playlistId)) {
      return reply.code(400).send({ error: "Invalid playlist id." });
    }
    try {
      const existing = await prisma.chatPlaylist.findUnique({
        where: { id: request.params.playlistId },
        select: { id: true, conversationId: true, createdByUserId: true },
      });
      if (!existing) return reply.code(404).send({ error: "Playlist not found." });
      const mem = await requireConversationMembership(existing.conversationId, session.sub);
      if (
        !canManagePlaylist({
          userId: session.sub,
          playlistCreatedByUserId: existing.createdByUserId,
          conversationType: mem.conversationType,
          memberRole: mem.role,
        })
      ) {
        throw new ChatPlaylistError(403, "Only the playlist creator or a group admin can delete this playlist.");
      }

      await prisma.chatPlaylist.delete({ where: { id: existing.id } });
      void broadcastPlaylistDeleted(existing.conversationId, existing.id, session.sub);
      return { deleted: true };
    } catch (err) {
      if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // Add item to playlist
  app.post<{ Params: { playlistId: string } }>(
    "/playlists/:playlistId/items",
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      if (!UUID_RE.test(request.params.playlistId)) {
        return reply.code(400).send({ error: "Invalid playlist id." });
      }
      const parsed = playlistItemInputSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid track payload." });
      }
      try {
        const playlist = await prisma.chatPlaylist.findUnique({
          where: { id: request.params.playlistId },
          select: { id: true, conversationId: true },
        });
        if (!playlist) return reply.code(404).send({ error: "Playlist not found." });
        const mem = await requireConversationMembership(playlist.conversationId, session.sub);

        const itemCount = await prisma.chatPlaylistItem.count({
          where: { playlistId: playlist.id },
        });
        if (itemCount >= MAX_ITEMS_PER_PLAYLIST) {
          throw new ChatPlaylistError(400, `Playlists can hold up to ${MAX_ITEMS_PER_PLAYLIST} songs.`);
        }

        const input = parsed.data;
        await ensureGeneratedTrackAccess(input, session.sub, playlist.conversationId);

        const maxPos = await prisma.chatPlaylistItem.aggregate({
          where: { playlistId: playlist.id },
          _max: { position: true },
        });
        const nextPos = (maxPos._max.position ?? -1) + 1;

        const createdItem = await prisma.$transaction(async (tx) => {
          const it = await tx.chatPlaylistItem.create({
            data: {
              playlistId: playlist.id,
              kind: input.kind,
              videoId: input.kind === "youtube" ? input.videoId : null,
              trackId: input.kind === "generated" ? input.trackId : null,
              title: input.title,
              artist: input.artist,
              artworkUrl: resolveItemArtwork(input) ?? null,
              durationMs: input.durationMs ?? null,
              position: nextPos,
              addedByUserId: session.sub,
            },
            select: { id: true },
          });
          await tx.chatPlaylist.update({
            where: { id: playlist.id },
            data: { updatedAt: new Date() },
          });
          return it;
        });

        const raw = await loadPlaylistRecord(playlist.id);
        if (!raw) throw new ChatPlaylistError(404, "Playlist not found.");
        void broadcastPlaylistUpdated(playlist.id, session.sub, "item_added");

        return reply.code(201).send({
          itemId: createdItem.id,
          playlist: serializePlaylistForUser({
            playlist: toPlaylistInput(raw),
            viewerUserId: session.sub,
            conversationType: mem.conversationType,
            viewerRole: mem.role,
          }),
        });
      } catch (err) {
        if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );

  // Remove item from playlist
  app.delete<{ Params: { playlistId: string; itemId: string } }>(
    "/playlists/:playlistId/items/:itemId",
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      if (!UUID_RE.test(request.params.playlistId) || !UUID_RE.test(request.params.itemId)) {
        return reply.code(400).send({ error: "Invalid playlist or item id." });
      }
      try {
        const item = await prisma.chatPlaylistItem.findUnique({
          where: { id: request.params.itemId },
          include: {
            playlist: { select: { id: true, conversationId: true, createdByUserId: true } },
          },
        });
        if (!item || item.playlistId !== request.params.playlistId) {
          return reply.code(404).send({ error: "Song not found in this playlist." });
        }
        const mem = await requireConversationMembership(item.playlist.conversationId, session.sub);

        if (
          !canRemovePlaylistItem({
            userId: session.sub,
            itemAddedByUserId: item.addedByUserId,
            playlistCreatedByUserId: item.playlist.createdByUserId,
            conversationType: mem.conversationType,
            memberRole: mem.role,
          })
        ) {
          throw new ChatPlaylistError(403, "You can only remove songs you added, unless you are the playlist owner or group admin.");
        }

        await prisma.$transaction(async (tx) => {
          await tx.chatPlaylistItem.delete({ where: { id: item.id } });
          const remaining = await tx.chatPlaylistItem.findMany({
            where: { playlistId: item.playlistId },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
            select: { id: true },
          });
          await Promise.all(
            remaining.map((row, idx) =>
              tx.chatPlaylistItem.update({
                where: { id: row.id },
                data: { position: idx },
              }),
            ),
          );
          await tx.chatPlaylist.update({
            where: { id: item.playlistId },
            data: { updatedAt: new Date() },
          });
        });

        const raw = await loadPlaylistRecord(item.playlistId);
        if (!raw) throw new ChatPlaylistError(404, "Playlist not found.");
        void broadcastPlaylistUpdated(item.playlistId, session.sub, "item_removed");

        return {
          playlist: serializePlaylistForUser({
            playlist: toPlaylistInput(raw),
            viewerUserId: session.sub,
            conversationType: mem.conversationType,
            viewerRole: mem.role,
          }),
        };
      } catch (err) {
        if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );

  // Reorder playlist items
  app.put<{ Params: { playlistId: string } }>(
    "/playlists/:playlistId/reorder",
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      if (!UUID_RE.test(request.params.playlistId)) {
        return reply.code(400).send({ error: "Invalid playlist id." });
      }
      const parsed = reorderPlaylistSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid reorder payload." });
      }
      try {
        const playlist = await prisma.chatPlaylist.findUnique({
          where: { id: request.params.playlistId },
          include: { items: { select: { id: true } } },
        });
        if (!playlist) return reply.code(404).send({ error: "Playlist not found." });
        const mem = await requireConversationMembership(playlist.conversationId, session.sub);

        const existingIds = playlist.items.map((i) => i.id);
        if (!validateReorderIds(existingIds, parsed.data.itemIds)) {
          throw new ChatPlaylistError(400, "Reorder list must match every song currently in the playlist.");
        }

        await prisma.$transaction(async (tx) => {
          await Promise.all(
            parsed.data.itemIds.map((id, idx) =>
              tx.chatPlaylistItem.update({
                where: { id },
                data: { position: idx },
              }),
            ),
          );
          await tx.chatPlaylist.update({
            where: { id: playlist.id },
            data: { updatedAt: new Date() },
          });
        });

        const raw = await loadPlaylistRecord(playlist.id);
        if (!raw) throw new ChatPlaylistError(404, "Playlist not found.");
        void broadcastPlaylistUpdated(playlist.id, session.sub, "reordered");

        return {
          playlist: serializePlaylistForUser({
            playlist: toPlaylistInput(raw),
            viewerUserId: session.sub,
            conversationType: mem.conversationType,
            viewerRole: mem.role,
          }),
        };
      } catch (err) {
        if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );

  // Toggle upvote on a playlist item
  app.post<{ Params: { playlistId: string; itemId: string } }>(
    "/playlists/:playlistId/items/:itemId/vote",
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      if (!UUID_RE.test(request.params.playlistId) || !UUID_RE.test(request.params.itemId)) {
        return reply.code(400).send({ error: "Invalid playlist or item id." });
      }
      try {
        const item = await prisma.chatPlaylistItem.findUnique({
          where: { id: request.params.itemId },
          include: { playlist: { select: { id: true, conversationId: true } } },
        });
        if (!item || item.playlistId !== request.params.playlistId) {
          return reply.code(404).send({ error: "Song not found in this playlist." });
        }
        const mem = await requireConversationMembership(item.playlist.conversationId, session.sub);

        const existingVote = await prisma.chatPlaylistVote.findUnique({
          where: { itemId_userId: { itemId: item.id, userId: session.sub } },
        });

        let voted: boolean;
        await prisma.$transaction(async (tx) => {
          if (existingVote) {
            await tx.chatPlaylistVote.delete({
              where: { itemId_userId: { itemId: item.id, userId: session.sub } },
            });
            voted = false;
          } else {
            await tx.chatPlaylistVote.create({
              data: { itemId: item.id, userId: session.sub },
            });
            voted = true;
          }
          await tx.chatPlaylist.update({
            where: { id: item.playlistId },
            data: { updatedAt: new Date() },
          });
        });

        const raw = await loadPlaylistRecord(item.playlistId);
        if (!raw) throw new ChatPlaylistError(404, "Playlist not found.");
        void broadcastPlaylistUpdated(item.playlistId, session.sub, "voted");

        return {
          voted: voted!,
          playlist: serializePlaylistForUser({
            playlist: toPlaylistInput(raw),
            viewerUserId: session.sub,
            conversationType: mem.conversationType,
            viewerRole: mem.role,
          }),
        };
      } catch (err) {
        if (err instanceof ChatPlaylistError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    },
  );
}
