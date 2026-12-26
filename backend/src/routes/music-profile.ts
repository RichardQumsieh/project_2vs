import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { hasBlocked } from "../blocks-store.js";
import { areContacts } from "./profile.js";
import {
  aggregateTopArtists,
  aggregateTopSongs,
  batchPlaysSchema,
  buildTrackKey,
  buildWeeklyRecap,
  buildYearlyRecap,
  canViewMusicProfile,
  computeListeningStreak,
  computeTasteSummary,
  isDuplicatePlay,
  isNowPlayingLive,
  isYearlyRecapAvailable,
  isoWeekKey,
  normalizeRange,
  normalizeVisibility,
  nowPlayingSchema,
  parseIsoWeekKey,
  pinSongSchema,
  PLAY_DEDUPE_WINDOW_MS,
  previousCompletedWeekBounds,
  shouldCountPlay,
  startOfIsoWeekUtc,
  updateMusicProfileSettingsSchema,
  type MusicProfileRange,
  type PlayRecord,
  type SharedFriendSummary,
} from "../music-profile.js";

const FOUR_WEEKS_MS = 28 * 86_400_000;
const WEEKLY_RECAP_PUSH_TITLE = "Your week in music is ready";
const WEEKLY_RECAP_PUSH_BODY = "Tap to see your top songs, listening streak, and sound DNA.";

export type MusicProfileRouteOptions = {
  now?: () => Date;
  fetchImpl?: typeof fetch;
};

type RecentShareItem = {
  trackId: string;
  title: string;
  artist: string;
  genre: string | null;
  durationMs: number | null;
  sharedAt: string;
};

async function loadRecentSharesAndTopFriend(
  userId: string,
  since?: Date,
  until?: Date,
): Promise<{
  recentShares: RecentShareItem[];
  mostSharedFriend: SharedFriendSummary | null;
  totalShares: number;
}> {
  const dateFilter =
    since || until
      ? {
          createdAt: {
            ...(since ? { gte: since } : {}),
            ...(until ? { lte: until } : {}),
          },
        }
      : {};

  const shares = await prisma.sharedMusicAccess.findMany({
    where: { sharedByUserId: userId, ...dateFilter },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      track: {
        select: { id: true, title: true, artist: true, genre: true, durationMs: true },
      },
      conversation: {
        select: {
          id: true,
          type: true,
          members: {
            select: {
              userId: true,
              user: {
                select: { id: true, username: true, displayName: true, avatarUrl: true },
              },
            },
          },
        },
      },
    },
  });

  const seenTrackIds = new Set<string>();
  const recentShares: RecentShareItem[] = [];
  const friendCounts = new Map<string, SharedFriendSummary>();

  for (const s of shares) {
    if (!seenTrackIds.has(s.track.id) && recentShares.length < 8) {
      seenTrackIds.add(s.track.id);
      recentShares.push({
        trackId: s.track.id,
        title: s.track.title,
        artist: s.track.artist,
        genre: s.track.genre ?? null,
        durationMs: s.track.durationMs ?? null,
        sharedAt: s.createdAt.toISOString(),
      });
    }
    const others = s.conversation.members.filter((m) => m.userId !== userId);
    for (const member of others) {
      const prev = friendCounts.get(member.userId);
      if (!prev) {
        friendCounts.set(member.userId, {
          userId: member.user.id,
          username: member.user.username,
          displayName: member.user.displayName ?? null,
          avatarUrl: member.user.avatarUrl ?? null,
          shareCount: 1,
        });
      } else {
        prev.shareCount += 1;
      }
    }
  }

  const mostSharedFriend =
    [...friendCounts.values()].sort((a, b) => b.shareCount - a.shareCount || a.username.localeCompare(b.username))[0] ??
    null;

  return {
    recentShares,
    mostSharedFriend,
    totalShares: shares.length,
  };
}

function serializeSettings(row: {
  historyPaused: boolean;
  profileVisibility: string;
  shareNowPlaying: boolean;
  pinnedTrackKey: string | null;
  pinnedSource: string | null;
  pinnedVideoId: string | null;
  pinnedSharedTrackId: string | null;
  pinnedTitle: string | null;
  pinnedArtist: string | null;
  pinnedArtworkUrl: string | null;
  pinnedNote: string | null;
  pinnedWeekStart: Date | null;
} | null) {
  return {
    historyPaused: row?.historyPaused ?? false,
    profileVisibility: normalizeVisibility(row?.profileVisibility),
    shareNowPlaying: row?.shareNowPlaying ?? false,
    pinnedSong:
      row && row.pinnedTitle && row.pinnedSource
        ? {
            trackKey: row.pinnedTrackKey,
            source: row.pinnedSource,
            videoId: row.pinnedVideoId,
            sharedTrackId: row.pinnedSharedTrackId,
            title: row.pinnedTitle,
            artist: row.pinnedArtist ?? "Unknown Artist",
            artworkUrl: row.pinnedArtworkUrl,
            note: row.pinnedNote,
            pinnedWeekStart: row.pinnedWeekStart?.toISOString() ?? null,
          }
        : null,
  };
}

async function buildMusicProfileResponse(
  targetUserId: string,
  range: MusicProfileRange,
  isSelf: boolean,
  now: Date,
) {
  const since = range === "4w" ? new Date(now.getTime() - FOUR_WEEKS_MS) : undefined;

  const [profileRow, rangePlays, allPlayDates, shareInfo] = await Promise.all([
    prisma.userMusicProfile.findUnique({ where: { userId: targetUserId } }),
    prisma.musicPlayEvent.findMany({
      where: {
        userId: targetUserId,
        ...(since ? { playedAt: { gte: since } } : {}),
      },
      orderBy: { playedAt: "desc" },
      take: 5000,
    }),
    prisma.musicPlayEvent.findMany({
      where: { userId: targetUserId },
      select: { playedAt: true },
      orderBy: { playedAt: "desc" },
      take: 5000,
    }),
    loadRecentSharesAndTopFriend(targetUserId),
  ]);

  const records: PlayRecord[] = rangePlays.map((p) => ({
    trackKey: p.trackKey,
    source: p.source,
    surface: p.surface,
    videoId: p.videoId,
    sharedTrackId: p.sharedTrackId,
    title: p.title,
    artist: p.artist,
    artworkUrl: p.artworkUrl,
    genre: p.genre,
    mood: p.mood,
    durationMs: p.durationMs,
    playedMs: p.playedMs,
    playedAt: p.playedAt,
  }));

  const settings = serializeSettings(profileRow);
  const nowPlaying =
    profileRow &&
    profileRow.shareNowPlaying &&
    profileRow.nowPlayingTitle &&
    isNowPlayingLive(profileRow.nowPlayingUpdatedAt, now)
      ? {
          title: profileRow.nowPlayingTitle,
          artist: profileRow.nowPlayingArtist ?? "Unknown Artist",
          source: profileRow.nowPlayingSource ?? "youtube",
          videoId: profileRow.nowPlayingVideoId ?? null,
          artworkUrl: profileRow.nowPlayingArtworkUrl ?? null,
          updatedAt: profileRow.nowPlayingUpdatedAt!.toISOString(),
        }
      : null;

  const totalPlayedMs = records.reduce((sum, r) => sum + r.playedMs, 0);
  const currentYear = now.getUTCFullYear();

  return {
    visible: true as const,
    range,
    ...(isSelf ? { settings } : { visibility: settings.profileVisibility }),
    nowPlaying,
    pinnedSong: settings.pinnedSong,
    stats: {
      totalPlays: records.length,
      totalMinutes: Math.round(totalPlayedMs / 60_000),
      uniqueTracks: new Set(records.map((r) => r.trackKey)).size,
    },
    streak: computeListeningStreak(
      allPlayDates.map((d) => d.playedAt),
      now,
    ),
    topSongs: aggregateTopSongs(records, 5),
    topArtists: aggregateTopArtists(records, 5),
    taste: computeTasteSummary(records),
    recentShares: shareInfo.recentShares,
    recaps: {
      weeklyAvailable: allPlayDates.length > 0,
      yearlyAvailable: isYearlyRecapAvailable(currentYear, now) && allPlayDates.length > 0,
      yearlyYear: isYearlyRecapAvailable(currentYear, now) ? currentYear : currentYear - 1,
    },
  };
}

export async function runWeeklyRecapPushBatch(options: {
  now?: Date;
  fetchImpl?: typeof fetch;
  log?: (fields: Record<string, unknown>) => void;
} = {}): Promise<{ notified: number; skipped: number }> {
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.log ?? (() => undefined);

  const { weekKey, start, end } = previousCompletedWeekBounds(now);

  // Find users who recorded at least one play in the previous completed week
  const activeUsers = await prisma.musicPlayEvent.findMany({
    where: { playedAt: { gte: start, lte: end } },
    select: { userId: true },
    distinct: ["userId"],
  });

  if (activeUsers.length === 0) return { notified: 0, skipped: 0 };
  const userIds = activeUsers.map((u) => u.userId);

  const [profiles, devices] = await Promise.all([
    prisma.userMusicProfile.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, historyPaused: true, lastWeeklyRecapPushKey: true },
    }),
    prisma.pushDevice.findMany({
      where: { userId: { in: userIds }, revokedAt: null, platform: { in: ["ios", "android"] } },
      select: { userId: true, token: true },
    }),
  ]);

  const profileByUser = new Map(profiles.map((p) => [p.userId, p]));
  const devicesByUser = new Map<string, string[]>();
  for (const d of devices) {
    const list = devicesByUser.get(d.userId) ?? [];
    list.push(d.token);
    devicesByUser.set(d.userId, list);
  }

  let notified = 0;
  let skipped = 0;
  const messages: { userId: string; token: string; body: Record<string, unknown> }[] = [];

  for (const userId of userIds) {
    const prof = profileByUser.get(userId);
    if (prof?.historyPaused || prof?.lastWeeklyRecapPushKey === weekKey) {
      skipped += 1;
      continue;
    }
    const tokens = devicesByUser.get(userId) ?? [];
    if (tokens.length === 0) {
      skipped += 1;
      continue;
    }
    for (const token of tokens) {
      messages.push({
        userId,
        token,
        body: {
          to: token,
          title: WEEKLY_RECAP_PUSH_TITLE,
          body: WEEKLY_RECAP_PUSH_BODY,
          data: { type: "music_recap_weekly", weekKey },
          priority: "default",
          channelId: "default",
        },
      });
    }
  }

  if (messages.length === 0) return { notified: 0, skipped };

  const notifiedUsers = new Set<string>();
  const dropTokens: string[] = [];

  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    try {
      const response = await fetchImpl("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        redirect: "error",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(chunk.map((m) => m.body)),
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as { data?: { status?: string; details?: { error?: string } }[] };
      const tickets = Array.isArray(payload.data) ? payload.data : [];
      chunk.forEach((entry, idx) => {
        const ticket = tickets[idx];
        if (ticket?.status === "ok") {
          notifiedUsers.add(entry.userId);
        } else if (ticket?.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
          dropTokens.push(entry.token);
        }
      });
    } catch (error) {
      log({ event: "weekly_recap_push_failed", error: error instanceof Error ? error.message : String(error) });
    }
  }

  if (dropTokens.length > 0) {
    await prisma.pushDevice.updateMany({
      where: { token: { in: dropTokens } },
      data: { revokedAt: now },
    }).catch(() => undefined);
  }

  for (const userId of notifiedUsers) {
    await prisma.userMusicProfile.upsert({
      where: { userId },
      create: { userId, lastWeeklyRecapPushKey: weekKey },
      update: { lastWeeklyRecapPushKey: weekKey },
    });
    notified += 1;
  }

  log({ event: "weekly_recap_push_done", weekKey, notified, skipped });
  return { notified, skipped };
}

let recapSchedulerStarted = false;

/** Every Monday morning (>= 08:00 UTC), notifies active listeners that their weekly recap is ready. */
export function startWeeklyRecapScheduler(log: (fields: Record<string, unknown>) => void = () => undefined) {
  if (recapSchedulerStarted) return;
  recapSchedulerStarted = true;

  const tick = async () => {
    const now = new Date();
    // Monday in UTC (1) at or after 08:00 UTC
    if (now.getUTCDay() !== 1 || now.getUTCHours() < 8) return;
    try {
      await runWeeklyRecapPushBatch({ now, log });
    } catch (error) {
      log({ event: "weekly_recap_scheduler_error", error: error instanceof Error ? error.message : String(error) });
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, 60 * 60_000);
  timer.unref?.();
}

export async function musicProfileRoutes(app: FastifyInstance, options: MusicProfileRouteOptions = {}) {
  const getNow = options.now ?? (() => new Date());

  // Batch upload listening history events (supports offline queue + dedupe)
  app.post("/music/plays", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const parsed = batchPlaysSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid plays payload", details: parsed.error.flatten() });
    }

    const profile = await prisma.userMusicProfile.findUnique({
      where: { userId: user.sub },
      select: { historyPaused: true },
    });
    if (profile?.historyPaused) {
      return reply.send({ accepted: 0, skipped: parsed.data.plays.length, paused: true });
    }

    const now = getNow();
    const normalized = parsed.data.plays.map((item) => {
      const playedAt = item.playedAt ? new Date(item.playedAt) : now;
      // Guard against future timestamps > 5 min ahead
      const clampedPlayedAt = playedAt.getTime() > now.getTime() + 5 * 60_000 ? now : playedAt;
      const trackKey = buildTrackKey({
        trackKey: item.trackKey,
        source: item.source,
        videoId: item.videoId,
        sharedTrackId: item.sharedTrackId,
        title: item.title,
        artist: item.artist,
      });
      return { ...item, trackKey, playedAt: clampedPlayedAt };
    });

    const trackKeys = [...new Set(normalized.map((p) => p.trackKey))];
    const minTime = new Date(
      Math.min(...normalized.map((p) => p.playedAt.getTime())) - PLAY_DEDUPE_WINDOW_MS,
    );
    const maxTime = new Date(
      Math.max(...normalized.map((p) => p.playedAt.getTime())) + PLAY_DEDUPE_WINDOW_MS,
    );
    const clientIds = normalized.map((p) => p.clientEventId).filter((v): v is string => Boolean(v));

    const existing = await prisma.musicPlayEvent.findMany({
      where: {
        userId: user.sub,
        OR: [
          {
            trackKey: { in: trackKeys },
            playedAt: { gte: minTime, lte: maxTime },
          },
          ...(clientIds.length > 0 ? [{ clientEventId: { in: clientIds } }] : []),
        ],
      },
      select: { trackKey: true, playedAt: true, clientEventId: true },
    });

    const acceptedBuffer: { trackKey: string; playedAt: Date; clientEventId?: string | null }[] = [...existing];
    const toInsert: {
      userId: string;
      clientEventId: string | null;
      source: string;
      surface: string;
      trackKey: string;
      videoId: string | null;
      sharedTrackId: string | null;
      title: string;
      artist: string;
      artworkUrl: string | null;
      genre: string | null;
      mood: string | null;
      durationMs: number | null;
      playedMs: number;
      playedAt: Date;
    }[] = [];

    let skipped = 0;
    for (const item of normalized) {
      if (!shouldCountPlay(item.playedMs, item.durationMs)) {
        skipped += 1;
        continue;
      }
      if (isDuplicatePlay({ trackKey: item.trackKey, playedAt: item.playedAt, clientEventId: item.clientEventId }, acceptedBuffer)) {
        skipped += 1;
        continue;
      }
      acceptedBuffer.push({ trackKey: item.trackKey, playedAt: item.playedAt, clientEventId: item.clientEventId });
      toInsert.push({
        userId: user.sub,
        clientEventId: item.clientEventId ?? null,
        source: item.source,
        surface: item.surface,
        trackKey: item.trackKey,
        videoId: item.videoId ?? null,
        sharedTrackId: item.sharedTrackId ?? null,
        title: item.title,
        artist: item.artist,
        artworkUrl: item.artworkUrl ?? null,
        genre: item.genre ?? null,
        mood: item.mood ?? null,
        durationMs: item.durationMs ?? null,
        playedMs: item.playedMs,
        playedAt: item.playedAt,
      });
    }

    if (toInsert.length > 0) {
      await prisma.musicPlayEvent.createMany({
        data: toInsert,
        skipDuplicates: true,
      });
    }

    return reply.send({ accepted: toInsert.length, skipped, paused: false });
  });

  // Update live opt-in Now Playing
  app.put("/music/now-playing", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const parsed = nowPlayingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid now-playing payload" });
    }

    if (!parsed.data.playing || !parsed.data.title) {
      await prisma.userMusicProfile.upsert({
        where: { userId: user.sub },
        create: { userId: user.sub },
        update: {
          nowPlayingTitle: null,
          nowPlayingArtist: null,
          nowPlayingSource: null,
          nowPlayingVideoId: null,
          nowPlayingArtworkUrl: null,
          nowPlayingUpdatedAt: null,
        },
      });
      return reply.send({ live: false });
    }

    const profile = await prisma.userMusicProfile.findUnique({
      where: { userId: user.sub },
      select: { shareNowPlaying: true, historyPaused: true },
    });
    if (!profile?.shareNowPlaying || profile.historyPaused) {
      return reply.send({ live: false, optedIn: false });
    }

    const now = getNow();
    await prisma.userMusicProfile.update({
      where: { userId: user.sub },
      data: {
        nowPlayingTitle: parsed.data.title,
        nowPlayingArtist: parsed.data.artist ?? "Unknown Artist",
        nowPlayingSource: parsed.data.source ?? "youtube",
        nowPlayingVideoId: parsed.data.videoId ?? null,
        nowPlayingArtworkUrl: parsed.data.artworkUrl ?? null,
        nowPlayingUpdatedAt: now,
      },
    });
    return reply.send({ live: true, updatedAt: now.toISOString() });
  });

  // Read music profile settings
  app.get("/music/profile/settings", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const row = await prisma.userMusicProfile.findUnique({ where: { userId: user.sub } });
    return reply.send({ settings: serializeSettings(row) });
  });

  // Update music profile privacy & preferences
  app.patch("/music/profile/settings", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const parsed = updateMusicProfileSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid settings payload" });
    }

    const clearNowPlaying = parsed.data.shareNowPlaying === false || parsed.data.historyPaused === true;
    const row = await prisma.userMusicProfile.upsert({
      where: { userId: user.sub },
      create: {
        userId: user.sub,
        historyPaused: parsed.data.historyPaused ?? false,
        profileVisibility: parsed.data.profileVisibility ?? "contacts",
        shareNowPlaying: parsed.data.shareNowPlaying ?? false,
      },
      update: {
        ...(parsed.data.historyPaused !== undefined ? { historyPaused: parsed.data.historyPaused } : {}),
        ...(parsed.data.profileVisibility !== undefined ? { profileVisibility: parsed.data.profileVisibility } : {}),
        ...(parsed.data.shareNowPlaying !== undefined ? { shareNowPlaying: parsed.data.shareNowPlaying } : {}),
        ...(clearNowPlaying
          ? {
              nowPlayingTitle: null,
              nowPlayingArtist: null,
              nowPlayingSource: null,
              nowPlayingVideoId: null,
              nowPlayingArtworkUrl: null,
              nowPlayingUpdatedAt: null,
            }
          : {}),
      },
    });
    return reply.send({ settings: serializeSettings(row) });
  });

  // Pin or unpin Song of the Week
  app.put("/music/profile/pin", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    if (request.body === null || (typeof request.body === "object" && "clear" in (request.body as Record<string, unknown>) && (request.body as Record<string, unknown>).clear === true)) {
      const row = await prisma.userMusicProfile.upsert({
        where: { userId: user.sub },
        create: { userId: user.sub },
        update: {
          pinnedTrackKey: null,
          pinnedSource: null,
          pinnedVideoId: null,
          pinnedSharedTrackId: null,
          pinnedTitle: null,
          pinnedArtist: null,
          pinnedArtworkUrl: null,
          pinnedNote: null,
          pinnedWeekStart: null,
        },
      });
      return reply.send({ settings: serializeSettings(row) });
    }

    const parsed = pinSongSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid pin payload" });
    }

    const trackKey = buildTrackKey({
      trackKey: parsed.data.trackKey,
      source: parsed.data.source,
      videoId: parsed.data.videoId,
      sharedTrackId: parsed.data.sharedTrackId,
      title: parsed.data.title,
      artist: parsed.data.artist,
    });
    const weekStart = startOfIsoWeekUtc(getNow());

    const row = await prisma.userMusicProfile.upsert({
      where: { userId: user.sub },
      create: {
        userId: user.sub,
        pinnedTrackKey: trackKey,
        pinnedSource: parsed.data.source,
        pinnedVideoId: parsed.data.videoId ?? null,
        pinnedSharedTrackId: parsed.data.sharedTrackId ?? null,
        pinnedTitle: parsed.data.title,
        pinnedArtist: parsed.data.artist,
        pinnedArtworkUrl: parsed.data.artworkUrl ?? null,
        pinnedNote: parsed.data.note ?? null,
        pinnedWeekStart: weekStart,
      },
      update: {
        pinnedTrackKey: trackKey,
        pinnedSource: parsed.data.source,
        pinnedVideoId: parsed.data.videoId ?? null,
        pinnedSharedTrackId: parsed.data.sharedTrackId ?? null,
        pinnedTitle: parsed.data.title,
        pinnedArtist: parsed.data.artist,
        pinnedArtworkUrl: parsed.data.artworkUrl ?? null,
        pinnedNote: parsed.data.note ?? null,
        pinnedWeekStart: weekStart,
      },
    });
    return reply.send({ settings: serializeSettings(row) });
  });

  // Clear all listening history
  app.delete("/music/plays", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const deleted = await prisma.musicPlayEvent.deleteMany({ where: { userId: user.sub } });
    await prisma.userMusicProfile.updateMany({
      where: { userId: user.sub },
      data: {
        nowPlayingTitle: null,
        nowPlayingArtist: null,
        nowPlayingSource: null,
        nowPlayingVideoId: null,
        nowPlayingArtworkUrl: null,
        nowPlayingUpdatedAt: null,
      },
    });
    return reply.send({ cleared: deleted.count });
  });

  // Self music profile
  app.get("/music/profile/me", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const query = request.query as { range?: string };
    const range = normalizeRange(query?.range);
    const data = await buildMusicProfileResponse(user.sub, range, true, getNow());
    return reply.send(data);
  });

  // Another user's music profile (enforces block + visibility)
  app.get("/users/:userId/music-profile", async (request, reply) => {
    const viewer = await requireUser(request, reply);
    if (!viewer) return;
    const { userId } = request.params as { userId: string };
    const query = request.query as { range?: string };
    const range = normalizeRange(query?.range);

    if (userId === viewer.sub) {
      const data = await buildMusicProfileResponse(viewer.sub, range, true, getNow());
      return reply.send(data);
    }

    const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!target) return reply.code(404).send({ error: "User not found" });

    const [blocked, contact, profileRow] = await Promise.all([
      hasBlocked(viewer.sub, userId),
      areContacts(viewer.sub, userId),
      prisma.userMusicProfile.findUnique({ where: { userId }, select: { profileVisibility: true } }),
    ]);

    const visibility = normalizeVisibility(profileRow?.profileVisibility);
    const access = canViewMusicProfile({
      visibility,
      relation: contact ? "contact" : "stranger",
      blocked,
    });

    if (!access.visible) {
      if (access.reason === "blocked") {
        return reply.code(404).send({ error: "User not found" });
      }
      return reply.send({
        visible: false,
        reason: access.reason ?? "private",
        visibility,
      });
    }

    const data = await buildMusicProfileResponse(userId, range, false, getNow());
    return reply.send(data);
  });

  // Weekly recap (every Monday for previous completed week, or current week fallback)
  app.get("/music/recap/weekly", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const now = getNow();
    const query = request.query as { week?: string };
    let bounds: { weekKey: string; start: Date; end: Date };

    if (query?.week) {
      const parsedWeek = parseIsoWeekKey(query.week);
      if (!parsedWeek) return reply.code(400).send({ error: "Invalid week format (expected YYYY-Www)" });
      bounds = { weekKey: query.week, ...parsedWeek };
    } else {
      bounds = previousCompletedWeekBounds(now);
    }

    let plays = await prisma.musicPlayEvent.findMany({
      where: { userId: user.sub, playedAt: { gte: bounds.start, lte: bounds.end } },
      orderBy: { playedAt: "asc" },
      take: 5000,
    });

    // If user didn't specify a week and has no plays in last completed week, show current week in-progress
    if (!query?.week && plays.length === 0) {
      const thisStart = startOfIsoWeekUtc(now);
      const thisEnd = new Date(thisStart.getTime() + 7 * 86_400_000 - 1);
      const currentPlays = await prisma.musicPlayEvent.findMany({
        where: { userId: user.sub, playedAt: { gte: thisStart, lte: thisEnd } },
        orderBy: { playedAt: "asc" },
        take: 5000,
      });
      if (currentPlays.length > 0) {
        bounds = { weekKey: isoWeekKey(thisStart), start: thisStart, end: thisEnd };
        plays = currentPlays;
      }
    }

    const [allDates, shareInfo] = await Promise.all([
      prisma.musicPlayEvent.findMany({
        where: { userId: user.sub },
        select: { playedAt: true },
        orderBy: { playedAt: "desc" },
        take: 5000,
      }),
      loadRecentSharesAndTopFriend(user.sub, bounds.start, bounds.end),
    ]);

    const recap = buildWeeklyRecap({
      weekKey: bounds.weekKey,
      start: bounds.start,
      end: bounds.end,
      plays,
      allTimeDates: allDates.map((d) => d.playedAt),
      mostSharedFriend: shareInfo.mostSharedFriend,
      totalShares: shareInfo.totalShares,
      now,
    });

    return reply.send({ recap });
  });

  // Yearly recap (available from Dec 1 for current year, or any past year)
  app.get("/music/recap/yearly", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const now = getNow();
    const query = request.query as { year?: string };
    const defaultYear = isYearlyRecapAvailable(now.getUTCFullYear(), now)
      ? now.getUTCFullYear()
      : now.getUTCFullYear() - 1;
    const year = query?.year ? Number(query.year) : defaultYear;

    if (!Number.isInteger(year) || year < 2020 || year > now.getUTCFullYear()) {
      return reply.code(400).send({ error: "Invalid year" });
    }

    if (!isYearlyRecapAvailable(year, now)) {
      return reply.send({
        recap: {
          kind: "yearly",
          year,
          available: false,
          unlocksAt: new Date(Date.UTC(year, 11, 1)).toISOString(),
        },
      });
    }

    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const [plays, shareInfo] = await Promise.all([
      prisma.musicPlayEvent.findMany({
        where: { userId: user.sub, playedAt: { gte: start, lte: end } },
        orderBy: { playedAt: "asc" },
        take: 25_000,
      }),
      loadRecentSharesAndTopFriend(user.sub, start, end),
    ]);

    const recap = buildYearlyRecap({
      year,
      plays,
      mostSharedFriend: shareInfo.mostSharedFriend,
      totalShares: shareInfo.totalShares,
      now,
    });

    return reply.send({ recap });
  });
}
