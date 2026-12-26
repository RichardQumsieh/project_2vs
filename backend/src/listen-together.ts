import { randomUUID } from "node:crypto";
import type { WebSocket } from "@fastify/websocket";
// Lazy-loaded inside defaultDeps so pure unit tests don't require DB/Redis env vars.

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type TogetherMedia =
  | {
      kind: "youtube";
      videoId: string;
      title: string;
      artist: string;
      artworkUrl?: string;
      durationMs?: number;
    }
  | {
      kind: "generated";
      trackId: string;
      title: string;
      artist: string;
      artworkUrl?: string;
      durationMs?: number;
    };

export type TogetherControlMode = "host-only" | "everyone";

export type TogetherRepeatMode = "off" | "all" | "one";

export type TogetherQueueState = {
  playlistId?: string;
  playlistName?: string;
  items: TogetherMedia[];
  currentIndex: number;
  shuffle: boolean;
  repeat: TogetherRepeatMode;
  shuffleOrder?: number[];
};

export type TogetherParticipant = {
  userId: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string | null;
  joinedAt: number;
  buffering: boolean;
  lastSeenAt: number;
};

export type TogetherPlaybackState = {
  playing: boolean;
  positionMs: number;
  anchorServerMs: number;
  playbackRate: number;
  seq: number;
  updatedBy: string;
};

export type TogetherSession = {
  id: string;
  conversationId: string;
  hostUserId: string;
  controlMode: TogetherControlMode;
  media: TogetherMedia;
  playback: TogetherPlaybackState;
  queue?: TogetherQueueState;
  participants: TogetherParticipant[];
  createdAt: number;
  updatedAt: number;
};

export type TogetherUserProfile = {
  userId: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string | null;
};

export const TOGETHER_CHAT_MAX_LENGTH = 500;
export const TOGETHER_CHAT_DEFAULT_LIMIT = 100;

export type TogetherChatMessage = {
  id: string;
  sessionId: string;
  conversationId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  body: string;
  createdAt: string;
};

/** Text-only sanitizer for Listen Together live session chat (strips control chars, caps length). */
export function sanitizeTogetherChatBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, TOGETHER_CHAT_MAX_LENGTH);
}

export interface ListenTogetherDeps {
  isConversationMember(conversationId: string, userId: string): Promise<boolean>;
  getConversationMemberIds(conversationId: string): Promise<string[]>;
  getUserProfile(userId: string): Promise<TogetherUserProfile>;
  publishToUsers(userIds: string[], payload: string): Promise<void>;
  saveSessionMessage?(input: {
    sessionId: string;
    conversationId: string;
    userId: string;
    displayName: string;
    avatarUrl?: string | null;
    body: string;
  }): Promise<TogetherChatMessage>;
  listSessionMessages?(sessionId: string, limit: number): Promise<TogetherChatMessage[]>;
  now(): number;
}

export class ListenTogetherError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function defaultDeps(): ListenTogetherDeps {
  return {
    async isConversationMember(conversationId: string, userId: string) {
      const { userIsConversationMember } = await import("./conversation-membership.js");
      return userIsConversationMember(conversationId, userId);
    },
    async getConversationMemberIds(conversationId: string) {
      const { prisma } = await import("./db.js");
      const members = await prisma.conversationMember.findMany({
        where: { conversationId },
        select: { userId: true },
      });
      return members.map((m) => m.userId);
    },
    async getUserProfile(userId: string) {
      const { prisma } = await import("./db.js");
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, displayName: true, username: true, avatarUrl: true },
      });
      return {
        userId,
        displayName: user?.displayName ?? undefined,
        username: user?.username ?? undefined,
        avatarUrl: user?.avatarUrl ?? null,
      };
    },
    async publishToUsers(userIds: string[], payload: string) {
      const { redis } = await import("./redis.js");
      await Promise.all(
        [...new Set(userIds)].map((uid) =>
          redis.publish(`user:${uid}`, payload).catch(() => undefined),
        ),
      );
    },
    async saveSessionMessage(input) {
      const { prisma } = await import("./db.js");
      const row = await prisma.listenTogetherMessage.create({
        data: {
          sessionId: input.sessionId,
          conversationId: input.conversationId,
          userId: input.userId,
          displayName: input.displayName.slice(0, 80),
          avatarUrl: input.avatarUrl ?? null,
          body: input.body.slice(0, TOGETHER_CHAT_MAX_LENGTH),
        },
      });
      return {
        id: row.id,
        sessionId: row.sessionId,
        conversationId: row.conversationId,
        userId: row.userId,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
      };
    },
    async listSessionMessages(sessionId: string, limit: number) {
      const { prisma } = await import("./db.js");
      const take = Math.max(1, Math.min(limit, 200));
      const rows = await prisma.listenTogetherMessage.findMany({
        where: { sessionId },
        orderBy: { createdAt: "desc" },
        take,
      });
      return rows.reverse().map((row) => ({
        id: row.id,
        sessionId: row.sessionId,
        conversationId: row.conversationId,
        userId: row.userId,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
      }));
    },
    now: () => Date.now(),
  };
}

export function validateTogetherMedia(raw: unknown): TogetherMedia | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim().slice(0, 160) : "";
  const artist = typeof r.artist === "string" ? r.artist.trim().slice(0, 120) : "";
  const artworkUrl =
    typeof r.artworkUrl === "string" && /^https?:\/\//i.test(r.artworkUrl.trim())
      ? r.artworkUrl.trim().slice(0, 500)
      : undefined;
  const durationMs =
    typeof r.durationMs === "number" && Number.isFinite(r.durationMs) && r.durationMs > 0
      ? Math.min(Math.round(r.durationMs), 24 * 60 * 60 * 1000)
      : undefined;

  if (!title) return null;

  if (r.kind === "youtube") {
    const videoId = typeof r.videoId === "string" ? r.videoId.trim() : "";
    if (!YOUTUBE_VIDEO_ID_RE.test(videoId)) return null;
    return {
      kind: "youtube",
      videoId,
      title,
      artist: artist || "YouTube",
      artworkUrl: artworkUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      durationMs,
    };
  }

  if (r.kind === "generated") {
    const trackId = typeof r.trackId === "string" ? r.trackId.trim() : "";
    if (!UUID_RE.test(trackId)) return null;
    return {
      kind: "generated",
      trackId,
      title,
      artist: artist || "Sophia Studio",
      artworkUrl,
      durationMs,
    };
  }

  return null;
}

function clampPositionMs(pos: number, durationMs?: number): number {
  if (!Number.isFinite(pos) || pos < 0) return 0;
  const rounded = Math.round(pos);
  if (durationMs && durationMs > 0) return Math.min(rounded, durationMs);
  return Math.min(rounded, 24 * 60 * 60 * 1000);
}

export const MAX_QUEUE_ITEMS = 200;

export function buildShuffleOrder(length: number, currentIndex: number, rng: () => number = Math.random): number[] {
  if (length <= 0) return [];
  const safeCurrent = Math.max(0, Math.min(length - 1, currentIndex));
  const rest: number[] = [];
  for (let i = 0; i < length; i++) {
    if (i !== safeCurrent) rest.push(i);
  }
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [safeCurrent, ...rest];
}

export function sanitizeTogetherQueue(raw: unknown): TogetherQueueState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.items) || r.items.length === 0) return undefined;
  const items: TogetherMedia[] = [];
  for (const entry of r.items.slice(0, MAX_QUEUE_ITEMS)) {
    const clean = validateTogetherMedia(entry);
    if (clean) items.push(clean);
  }
  if (items.length === 0) return undefined;
  const rawIdx = typeof r.currentIndex === "number" && Number.isInteger(r.currentIndex) ? r.currentIndex : 0;
  const currentIndex = Math.max(0, Math.min(items.length - 1, rawIdx));
  const shuffle = r.shuffle === true;
  const repeat: TogetherRepeatMode =
    r.repeat === "all" || r.repeat === "one" ? r.repeat : "off";
  const playlistId =
    typeof r.playlistId === "string" && UUID_RE.test(r.playlistId.trim())
      ? r.playlistId.trim()
      : undefined;
  const playlistName =
    typeof r.playlistName === "string" && r.playlistName.trim()
      ? r.playlistName.trim().slice(0, 80)
      : undefined;
  return {
    ...(playlistId ? { playlistId } : {}),
    ...(playlistName ? { playlistName } : {}),
    items,
    currentIndex,
    shuffle,
    repeat,
    ...(shuffle ? { shuffleOrder: buildShuffleOrder(items.length, currentIndex) } : {}),
  };
}

export function computeNextQueueIndex(
  queue: TogetherQueueState,
  direction: "next" | "prev" | "auto",
): number | null {
  const len = queue.items.length;
  if (len === 0) return null;
  if (direction === "auto" && queue.repeat === "one") {
    return queue.currentIndex;
  }
  if (queue.shuffle) {
    const order =
      queue.shuffleOrder && queue.shuffleOrder.length === len
        ? queue.shuffleOrder
        : Array.from({ length: len }, (_, i) => i);
    const pos = Math.max(0, order.indexOf(queue.currentIndex));
    if (direction === "prev") {
      if (pos > 0) return order[pos - 1];
      return queue.repeat === "all" ? order[len - 1] : order[0];
    }
    if (pos + 1 < len) return order[pos + 1];
    return queue.repeat === "all" ? order[0] : null;
  }
  if (direction === "prev") {
    if (queue.currentIndex > 0) return queue.currentIndex - 1;
    return queue.repeat === "all" ? len - 1 : 0;
  }
  if (queue.currentIndex + 1 < len) return queue.currentIndex + 1;
  return queue.repeat === "all" ? 0 : null;
}

const SESSION_IDLE_TTL_MS = 3 * 60 * 60 * 1000;
const REACTION_WINDOW_MS = 10_000;
const MAX_REACTIONS_PER_WINDOW = 15;
const CONTROL_WINDOW_MS = 10_000;
const MAX_CONTROLS_PER_WINDOW = 40;

type InternalSession = Omit<TogetherSession, "participants"> & {
  participants: Map<string, TogetherParticipant>;
};

export class ListenTogetherHub {
  private readonly deps: ListenTogetherDeps;
  private readonly sessionsById = new Map<string, InternalSession>();
  private readonly sessionByConversation = new Map<string, string>();
  private readonly reactionRate = new Map<string, { startedAt: number; count: number }>();
  private readonly chatRate = new Map<string, { startedAt: number; count: number }>();
  private readonly fallbackMessages = new Map<string, TogetherChatMessage[]>();
  private readonly controlRate = new Map<string, { startedAt: number; count: number }>();
  private readonly socketSubscriptions = new Map<WebSocket, { userId: string; sessionIds: Set<string> }>();
  private readonly userSessionSockets = new Map<string, Set<WebSocket>>();

  constructor(deps?: Partial<ListenTogetherDeps>) {
    const base = defaultDeps();
    this.deps = { ...base, ...deps };
  }

  private toPublic(session: InternalSession): TogetherSession {
    const participants = [...session.participants.values()].sort(
      (a, b) => a.joinedAt - b.joinedAt,
    );
    return {
      id: session.id,
      conversationId: session.conversationId,
      hostUserId: session.hostUserId,
      controlMode: session.controlMode,
      media: session.media,
      playback: { ...session.playback },
      ...(session.queue ? { queue: { ...session.queue, items: [...session.queue.items], ...(session.queue.shuffleOrder ? { shuffleOrder: [...session.queue.shuffleOrder] } : {}) } } : {}),
      participants,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }

  private sweepExpired() {
    const now = this.deps.now();
    for (const [id, session] of this.sessionsById) {
      if (now - session.updatedAt > SESSION_IDLE_TTL_MS || session.participants.size === 0) {
        this.sessionsById.delete(id);
        if (this.sessionByConversation.get(session.conversationId) === id) {
          this.sessionByConversation.delete(session.conversationId);
        }
      }
    }
  }

  private checkRate(
    map: Map<string, { startedAt: number; count: number }>,
    key: string,
    windowMs: number,
    maxCount: number,
  ): boolean {
    const now = this.deps.now();
    const entry = map.get(key);
    if (!entry || now - entry.startedAt >= windowMs) {
      map.set(key, { startedAt: now, count: 1 });
      if (map.size > 5_000) {
        for (const [k, v] of map) {
          if (now - v.startedAt >= windowMs) map.delete(k);
        }
      }
      return true;
    }
    if (entry.count >= maxCount) return false;
    entry.count += 1;
    return true;
  }

  private async broadcastState(session: InternalSession, reason?: string) {
    const memberIds = await this.deps.getConversationMemberIds(session.conversationId);
    const payload = JSON.stringify({
      type: "together:state",
      conversationId: session.conversationId,
      session: this.toPublic(session),
      serverNow: this.deps.now(),
      ...(reason ? { reason } : {}),
    });
    await this.deps.publishToUsers(memberIds, payload);
  }

  private async broadcastEnded(conversationId: string, sessionId: string, endedBy: string) {
    const memberIds = await this.deps.getConversationMemberIds(conversationId);
    const payload = JSON.stringify({
      type: "together:ended",
      conversationId,
      sessionId,
      endedBy,
      serverNow: this.deps.now(),
    });
    await this.deps.publishToUsers(memberIds, payload);
  }

  async getActiveSession(conversationId: string, userId: string): Promise<{ session: TogetherSession | null; serverNow: number }> {
    this.sweepExpired();
    const isMember = await this.deps.isConversationMember(conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    const sessionId = this.sessionByConversation.get(conversationId);
    const session = sessionId ? this.sessionsById.get(sessionId) ?? null : null;
    return {
      session: session ? this.toPublic(session) : null,
      serverNow: this.deps.now(),
    };
  }

  async startSession(input: {
    conversationId: string;
    userId: string;
    media: TogetherMedia;
    controlMode?: TogetherControlMode;
    initialPositionMs?: number;
    playing?: boolean;
    queue?: TogetherQueueState;
  }): Promise<{ session: TogetherSession; serverNow: number }> {
    this.sweepExpired();
    const isMember = await this.deps.isConversationMember(input.conversationId, input.userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");

    const existingId = this.sessionByConversation.get(input.conversationId);
    if (existingId) {
      const existing = this.sessionsById.get(existingId);
      if (existing) {
        // End previous session in this conversation cleanly before starting a new one.
        this.sessionsById.delete(existingId);
        this.sessionByConversation.delete(input.conversationId);
        await this.broadcastEnded(input.conversationId, existingId, input.userId);
      }
    }

    const now = this.deps.now();
    const profile = await this.deps.getUserProfile(input.userId);
    const id = randomUUID();
    const participant: TogetherParticipant = {
      userId: input.userId,
      displayName: profile.displayName,
      username: profile.username,
      avatarUrl: profile.avatarUrl,
      joinedAt: now,
      buffering: false,
      lastSeenAt: now,
    };

    const session: InternalSession = {
      id,
      conversationId: input.conversationId,
      hostUserId: input.userId,
      controlMode: input.controlMode === "everyone" ? "everyone" : "host-only",
      media: input.queue ? input.queue.items[input.queue.currentIndex] ?? input.media : input.media,
      ...(input.queue ? { queue: input.queue } : {}),
      playback: {
        playing: input.playing !== false,
        positionMs: clampPositionMs(input.initialPositionMs ?? 0, input.media.durationMs),
        anchorServerMs: now,
        playbackRate: 1,
        seq: 1,
        updatedBy: input.userId,
      },
      participants: new Map([[input.userId, participant]]),
      createdAt: now,
      updatedAt: now,
    };

    this.sessionsById.set(id, session);
    this.sessionByConversation.set(input.conversationId, id);
    await this.broadcastState(session, "started");
    return { session: this.toPublic(session), serverNow: now };
  }

  async joinSession(sessionId: string, userId: string, socket?: WebSocket): Promise<{ session: TogetherSession; serverNow: number }> {
    this.sweepExpired();
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found or already ended.");

    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");

    const now = this.deps.now();
    const existing = session.participants.get(userId);
    if (existing) {
      existing.lastSeenAt = now;
      existing.buffering = false;
    } else {
      const profile = await this.deps.getUserProfile(userId);
      session.participants.set(userId, {
        userId,
        displayName: profile.displayName,
        username: profile.username,
        avatarUrl: profile.avatarUrl,
        joinedAt: now,
        buffering: false,
        lastSeenAt: now,
      });
    }
    session.updatedAt = now;
    if (socket) this.trackSocket(socket, userId, sessionId);

    await this.broadcastState(session, "joined");
    return { session: this.toPublic(session), serverNow: now };
  }

  async leaveSession(
    sessionId: string,
    userId: string,
    options: { endForAll?: boolean; nextHostUserId?: string; socket?: WebSocket } = {},
  ): Promise<{ ended: boolean; session: TogetherSession | null }> {
    if (options.socket) this.untrackSocket(options.socket, userId, sessionId);
    const session = this.sessionsById.get(sessionId);
    if (!session) return { ended: true, session: null };

    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");

    const wasHost = session.hostUserId === userId;
    if (options.endForAll && wasHost) {
      this.sessionsById.delete(sessionId);
      if (this.sessionByConversation.get(session.conversationId) === sessionId) {
        this.sessionByConversation.delete(session.conversationId);
      }
      await this.broadcastEnded(session.conversationId, sessionId, userId);
      return { ended: true, session: null };
    }

    session.participants.delete(userId);
    if (session.participants.size === 0) {
      this.sessionsById.delete(sessionId);
      if (this.sessionByConversation.get(session.conversationId) === sessionId) {
        this.sessionByConversation.delete(session.conversationId);
      }
      await this.broadcastEnded(session.conversationId, sessionId, userId);
      return { ended: true, session: null };
    }

    if (wasHost) {
      const remaining = [...session.participants.values()].sort((a, b) => a.joinedAt - b.joinedAt);
      const explicit = options.nextHostUserId
        ? session.participants.get(options.nextHostUserId)
        : undefined;
      session.hostUserId = (explicit ?? remaining[0]).userId;
    }

    session.updatedAt = this.deps.now();
    await this.broadcastState(session, wasHost ? "host_handoff" : "left");
    return { ended: false, session: this.toPublic(session) };
  }

  async endSession(sessionId: string, userId: string): Promise<{ ended: true }> {
    const session = this.sessionsById.get(sessionId);
    if (!session) return { ended: true };
    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    if (session.hostUserId !== userId) {
      throw new ListenTogetherError(403, "Only the host can end the session for everyone.");
    }
    this.sessionsById.delete(sessionId);
    if (this.sessionByConversation.get(session.conversationId) === sessionId) {
      this.sessionByConversation.delete(session.conversationId);
    }
    await this.broadcastEnded(session.conversationId, sessionId, userId);
    return { ended: true };
  }

  async controlPlayback(input: {
    sessionId: string;
    userId: string;
    action: "play" | "pause" | "seek" | "heartbeat";
    positionMs: number;
    playing?: boolean;
  }): Promise<TogetherSession> {
    const session = this.sessionsById.get(input.sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, input.userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");

    const isHost = session.hostUserId === input.userId;
    if (!isHost && session.controlMode !== "everyone") {
      throw new ListenTogetherError(403, "Only the host can control playback right now.");
    }
    if (!session.participants.has(input.userId)) {
      throw new ListenTogetherError(403, "Join the session before controlling playback.");
    }
    // Heartbeats are host-authoritative even in "everyone" mode so followers don't fight over clock drift.
    if (input.action === "heartbeat" && !isHost) {
      return this.toPublic(session);
    }
    if (!this.checkRate(this.controlRate, `${input.userId}:${input.sessionId}`, CONTROL_WINDOW_MS, MAX_CONTROLS_PER_WINDOW)) {
      throw new ListenTogetherError(429, "Too many playback updates. Slow down a moment.");
    }

    const now = this.deps.now();
    const pos = clampPositionMs(input.positionMs, session.media.durationMs);
    let nextPlaying = session.playback.playing;
    if (input.action === "play") nextPlaying = true;
    else if (input.action === "pause") nextPlaying = false;
    else if (typeof input.playing === "boolean") nextPlaying = input.playing;

    session.playback = {
      playing: nextPlaying,
      positionMs: pos,
      anchorServerMs: now,
      playbackRate: 1,
      seq: session.playback.seq + 1,
      updatedBy: input.userId,
    };
    const actor = session.participants.get(input.userId);
    if (actor) {
      actor.lastSeenAt = now;
      actor.buffering = false;
    }
    session.updatedAt = now;

    await this.broadcastState(session, input.action);
    return this.toPublic(session);
  }

  /**
   * Host-only: swaps the session media (e.g. moving through a Blend queue). Resets to the start and plays.
   */
  async changeMedia(sessionId: string, userId: string, media: TogetherMedia): Promise<TogetherSession> {
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    if (session.hostUserId !== userId) {
      throw new ListenTogetherError(403, "Only the host can change the track.");
    }
    if (
      !this.checkRate(this.controlRate, userId + ":" + sessionId, CONTROL_WINDOW_MS, MAX_CONTROLS_PER_WINDOW)
    ) {
      throw new ListenTogetherError(429, "Too many playback updates. Slow down a moment.");
    }
    const now = this.deps.now();
    session.media = media;
    session.playback = {
      playing: true,
      positionMs: 0,
      anchorServerMs: now,
      playbackRate: 1,
      seq: session.playback.seq + 1,
      updatedBy: userId,
    };
    for (const p of session.participants.values()) p.buffering = false;
    session.updatedAt = now;
    await this.broadcastState(session, "media");
    return this.toPublic(session);
  }

  async setControlMode(
    sessionId: string,
    userId: string,
    controlMode: TogetherControlMode,
  ): Promise<TogetherSession> {
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    if (session.hostUserId !== userId) {
      throw new ListenTogetherError(403, "Only the host can change playback permissions.");
    }
    session.controlMode = controlMode;
    session.updatedAt = this.deps.now();
    await this.broadcastState(session, "mode");
    return this.toPublic(session);
  }

  async handoffHost(sessionId: string, userId: string, nextHostUserId: string): Promise<TogetherSession> {
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    if (session.hostUserId !== userId) {
      throw new ListenTogetherError(403, "Only the host can hand off host controls.");
    }
    if (!session.participants.has(nextHostUserId)) {
      throw new ListenTogetherError(400, "Selected participant is not in the session.");
    }
    session.hostUserId = nextHostUserId;
    session.updatedAt = this.deps.now();
    await this.broadcastState(session, "host_handoff");
    return this.toPublic(session);
  }

  async setBuffering(sessionId: string, userId: string, buffering: boolean): Promise<TogetherSession> {
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    const participant = session.participants.get(userId);
    if (!participant) throw new ListenTogetherError(403, "Not in this session.");

    const now = this.deps.now();
    participant.buffering = buffering;
    participant.lastSeenAt = now;
    session.updatedAt = now;
    await this.broadcastState(session, "buffering");
    return this.toPublic(session);
  }

  async sendReaction(sessionId: string, userId: string, emoji: string): Promise<void> {
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    const clean = emoji.trim();
    if (!clean || clean.length > 16) {
      throw new ListenTogetherError(400, "Invalid reaction.");
    }
    if (!this.checkRate(this.reactionRate, `${userId}:${sessionId}`, REACTION_WINDOW_MS, MAX_REACTIONS_PER_WINDOW)) {
      throw new ListenTogetherError(429, "Reaction rate limit reached.");
    }
    const participant = session.participants.get(userId);
    const memberIds = await this.deps.getConversationMemberIds(session.conversationId);
    const payload = JSON.stringify({
      type: "together:reaction",
      sessionId,
      conversationId: session.conversationId,
      id: randomUUID(),
      userId,
      displayName: participant?.displayName ?? participant?.username,
      emoji: clean,
      serverNow: this.deps.now(),
    });
    await this.deps.publishToUsers(memberIds, payload);
  }

  async sendChatMessage(
    sessionId: string,
    userId: string,
    rawText: string,
  ): Promise<TogetherChatMessage> {
    const session = this.sessionsById.get(sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    const body = sanitizeTogetherChatBody(rawText);
    if (!body) {
      throw new ListenTogetherError(400, "Message text is required.");
    }
    if (!this.checkRate(this.chatRate, `${userId}:${sessionId}`, 10_000, 20)) {
      throw new ListenTogetherError(429, "Chat rate limit reached.");
    }
    const participant = session.participants.get(userId);
    const profile = participant
      ? {
          displayName: participant.displayName,
          username: participant.username,
          avatarUrl: participant.avatarUrl,
        }
      : await this.deps.getUserProfile(userId);
    const displayName = (profile.displayName || profile.username || "Listener").slice(0, 80);

    let message: TogetherChatMessage;
    if (this.deps.saveSessionMessage) {
      message = await this.deps.saveSessionMessage({
        sessionId,
        conversationId: session.conversationId,
        userId,
        displayName,
        avatarUrl: profile.avatarUrl ?? null,
        body,
      });
    } else {
      message = {
        id: randomUUID(),
        sessionId,
        conversationId: session.conversationId,
        userId,
        displayName,
        avatarUrl: profile.avatarUrl ?? null,
        body,
        createdAt: new Date(this.deps.now()).toISOString(),
      };
      const existing = this.fallbackMessages.get(sessionId) ?? [];
      existing.push(message);
      this.fallbackMessages.set(sessionId, existing.slice(-200));
    }

    const memberIds = await this.deps.getConversationMemberIds(session.conversationId);
    const payload = JSON.stringify({
      type: "together:chat",
      sessionId,
      conversationId: session.conversationId,
      message,
      serverNow: this.deps.now(),
    });
    await this.deps.publishToUsers(memberIds, payload);
    return message;
  }

  async getChatMessages(
    sessionId: string,
    userId: string,
    options?: { conversationId?: string; limit?: number },
  ): Promise<TogetherChatMessage[]> {
    const limit = Math.max(1, Math.min(options?.limit ?? TOGETHER_CHAT_DEFAULT_LIMIT, 200));
    const active = this.sessionsById.get(sessionId);
    if (active) {
      const isMember = await this.deps.isConversationMember(active.conversationId, userId);
      if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
      const list = this.deps.listSessionMessages
        ? await this.deps.listSessionMessages(sessionId, limit)
        : (this.fallbackMessages.get(sessionId) ?? []).slice(-limit);
      return list;
    }

    // Session may have ended: load saved messages and verify membership against their conversationId.
    const list = this.deps.listSessionMessages
      ? await this.deps.listSessionMessages(sessionId, limit)
      : (this.fallbackMessages.get(sessionId) ?? []).slice(-limit);

    const convId = list[0]?.conversationId ?? options?.conversationId;
    if (!convId) {
      return [];
    }
    const isMember = await this.deps.isConversationMember(convId, userId);
    if (!isMember) {
      throw new ListenTogetherError(403, "Not a member of this conversation.");
    }
    return list;
  }

  async advanceQueue(input: {
    sessionId: string;
    userId: string;
    direction?: "next" | "prev" | "auto";
    index?: number;
  }): Promise<TogetherSession> {
    const session = this.sessionsById.get(input.sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, input.userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    if (session.controlMode === "host-only" && session.hostUserId !== input.userId) {
      throw new ListenTogetherError(403, "Only the host can change tracks in host-only mode.");
    }
    if (!session.queue || session.queue.items.length === 0) {
      throw new ListenTogetherError(400, "This session does not have a playlist queue.");
    }
    const now = this.deps.now();
    let targetIndex: number | null;
    if (typeof input.index === "number" && Number.isInteger(input.index)) {
      if (input.index < 0 || input.index >= session.queue.items.length) {
        throw new ListenTogetherError(400, "Queue index out of range.");
      }
      targetIndex = input.index;
    } else {
      targetIndex = computeNextQueueIndex(session.queue, input.direction ?? "next");
    }

    if (targetIndex === null) {
      // End of queue with repeat=off: pause at the end cleanly
      session.playback = {
        ...session.playback,
        playing: false,
        anchorServerMs: now,
        seq: session.playback.seq + 1,
        updatedBy: input.userId,
      };
      session.updatedAt = now;
      await this.broadcastState(session, "queue_ended");
      return this.toPublic(session);
    }

    session.queue.currentIndex = targetIndex;
    session.media = session.queue.items[targetIndex];
    session.playback = {
      playing: true,
      positionMs: 0,
      anchorServerMs: now,
      playbackRate: 1,
      seq: session.playback.seq + 1,
      updatedBy: input.userId,
    };
    session.updatedAt = now;
    await this.broadcastState(session, "queue_advance");
    return this.toPublic(session);
  }

  async updateQueueOptions(input: {
    sessionId: string;
    userId: string;
    shuffle?: boolean;
    repeat?: TogetherRepeatMode;
  }): Promise<TogetherSession> {
    const session = this.sessionsById.get(input.sessionId);
    if (!session) throw new ListenTogetherError(404, "Live session not found.");
    const isMember = await this.deps.isConversationMember(session.conversationId, input.userId);
    if (!isMember) throw new ListenTogetherError(403, "Not a member of this conversation.");
    if (session.controlMode === "host-only" && session.hostUserId !== input.userId) {
      throw new ListenTogetherError(403, "Only the host can change queue playback options.");
    }
    if (!session.queue) {
      throw new ListenTogetherError(400, "This session does not have a playlist queue.");
    }
    if (typeof input.shuffle === "boolean") {
      session.queue.shuffle = input.shuffle;
      session.queue.shuffleOrder = input.shuffle
        ? buildShuffleOrder(session.queue.items.length, session.queue.currentIndex)
        : undefined;
    }
    if (input.repeat === "off" || input.repeat === "all" || input.repeat === "one") {
      session.queue.repeat = input.repeat;
    }
    session.updatedAt = this.deps.now();
    await this.broadcastState(session, "queue_options");
    return this.toPublic(session);
  }

  private trackSocket(socket: WebSocket, userId: string, sessionId: string) {
    let entry = this.socketSubscriptions.get(socket);
    if (!entry) {
      entry = { userId, sessionIds: new Set() };
      this.socketSubscriptions.set(socket, entry);
    }
    entry.sessionIds.add(sessionId);

    const key = `${userId}:${sessionId}`;
    let set = this.userSessionSockets.get(key);
    if (!set) {
      set = new Set();
      this.userSessionSockets.set(key, set);
    }
    set.add(socket);
  }

  private untrackSocket(socket: WebSocket, userId: string, sessionId: string) {
    const entry = this.socketSubscriptions.get(socket);
    entry?.sessionIds.delete(sessionId);
    const key = `${userId}:${sessionId}`;
    const set = this.userSessionSockets.get(key);
    if (set) {
      set.delete(socket);
      if (set.size === 0) this.userSessionSockets.delete(key);
    }
  }

  async handleDisconnect(socket: WebSocket) {
    const entry = this.socketSubscriptions.get(socket);
    if (!entry) return;
    this.socketSubscriptions.delete(socket);
    for (const sessionId of entry.sessionIds) {
      const key = `${entry.userId}:${sessionId}`;
      const set = this.userSessionSockets.get(key);
      if (set) {
        set.delete(socket);
        if (set.size === 0) {
          this.userSessionSockets.delete(key);
          await this.leaveSession(sessionId, entry.userId).catch(() => undefined);
        }
      }
    }
  }

  async handleSocketMessage(socket: WebSocket, userId: string, payload: Record<string, unknown>) {
    const type = payload.type;
    if (typeof type !== "string" || !type.startsWith("together:")) return;

    const sendError = (message: string, code?: number) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify({ type: "together:error", message, ...(code ? { code } : {}) }));
      }
    };

    try {
      if (type === "together:ping") {
        const clientSentAt =
          typeof payload.clientSentAt === "number" && Number.isFinite(payload.clientSentAt)
            ? payload.clientSentAt
            : 0;
        if (socket.readyState === socket.OPEN) {
          socket.send(
            JSON.stringify({
              type: "together:pong",
              clientSentAt,
              serverNow: this.deps.now(),
            }),
          );
        }
        return;
      }

      const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
      if (!UUID_RE.test(sessionId)) {
        sendError("Invalid session id.", 400);
        return;
      }

      if (type === "together:join") {
        await this.joinSession(sessionId, userId, socket);
        return;
      }

      if (type === "together:leave") {
        await this.leaveSession(sessionId, userId, {
          endForAll: payload.endForAll === true,
          nextHostUserId:
            typeof payload.nextHostUserId === "string" ? payload.nextHostUserId : undefined,
          socket,
        });
        return;
      }

      if (type === "together:end") {
        await this.endSession(sessionId, userId);
        return;
      }

      if (type === "together:control") {
        const action = payload.action;
        if (
          action !== "play" &&
          action !== "pause" &&
          action !== "seek" &&
          action !== "heartbeat"
        ) {
          sendError("Invalid playback action.", 400);
          return;
        }
        const positionMs =
          typeof payload.positionMs === "number" && Number.isFinite(payload.positionMs)
            ? payload.positionMs
            : 0;
        await this.controlPlayback({
          sessionId,
          userId,
          action,
          positionMs,
          playing: typeof payload.playing === "boolean" ? payload.playing : undefined,
        });
        return;
      }

      if (type === "together:media") {
        const media = validateTogetherMedia(payload.media);
        if (!media) {
          sendError("Valid YouTube or Studio media is required.", 400);
          return;
        }
        await this.changeMedia(sessionId, userId, media);
        return;
      }

      if (type === "together:mode") {
        const mode = payload.controlMode;
        if (mode !== "host-only" && mode !== "everyone") {
          sendError("Invalid control mode.", 400);
          return;
        }
        await this.setControlMode(sessionId, userId, mode);
        return;
      }

      if (type === "together:buffer") {
        await this.setBuffering(sessionId, userId, payload.buffering === true);
        return;
      }

      if (type === "together:react") {
        const emoji = typeof payload.emoji === "string" ? payload.emoji : "";
        await this.sendReaction(sessionId, userId, emoji);
        return;
      }

      if (type === "together:chat") {
        const text = typeof payload.text === "string" ? payload.text : "";
        await this.sendChatMessage(sessionId, userId, text);
        return;
      }

      if (type === "together:queue_nav") {
        const direction =
          payload.direction === "next" || payload.direction === "prev" || payload.direction === "auto"
            ? payload.direction
            : undefined;
        const index =
          typeof payload.index === "number" && Number.isInteger(payload.index)
            ? payload.index
            : undefined;
        await this.advanceQueue({ sessionId, userId, direction, index });
        return;
      }

      if (type === "together:queue_options") {
        const shuffle = typeof payload.shuffle === "boolean" ? payload.shuffle : undefined;
        const repeat =
          payload.repeat === "off" || payload.repeat === "all" || payload.repeat === "one"
            ? payload.repeat
            : undefined;
        await this.updateQueueOptions({ sessionId, userId, shuffle, repeat });
        return;
      }

      if (type === "together:handoff") {
        const nextHostUserId =
          typeof payload.nextHostUserId === "string" ? payload.nextHostUserId : "";
        if (!UUID_RE.test(nextHostUserId)) {
          sendError("Invalid next host user id.", 400);
          return;
        }
        await this.handoffHost(sessionId, userId, nextHostUserId);
        return;
      }
    } catch (error) {
      if (error instanceof ListenTogetherError) {
        sendError(error.message, error.status);
      } else {
        sendError("Watch together action failed.", 500);
      }
    }
  }
}

export const listenTogetherHub = new ListenTogetherHub();

export function attachListenTogether(
  socket: WebSocket,
  userId: string,
  hub: ListenTogetherHub = listenTogetherHub,
) {
  let queue = Promise.resolve();

  socket.on("message", (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    if (isBinary) return;
    queue = queue.then(async () => {
      const raw = Buffer.isBuffer(data)
        ? data.toString("utf8")
        : Array.isArray(data)
          ? Buffer.concat(data).toString("utf8")
          : Buffer.from(data).toString("utf8");
      if (Buffer.byteLength(raw, "utf8") > 16 * 1024) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== "object") return;
      const record = parsed as Record<string, unknown>;
      if (typeof record.type !== "string" || !record.type.startsWith("together:")) return;
      await hub.handleSocketMessage(socket, userId, record);
    }).catch(() => undefined);
  });

  socket.on("close", () => {
    void hub.handleDisconnect(socket);
  });
  socket.on("error", () => {
    void hub.handleDisconnect(socket);
  });
}
