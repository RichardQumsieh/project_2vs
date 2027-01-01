
import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import { z } from "zod";
import { requireUser } from "./auth.js";
import { prisma } from "./db.js";
import { isBlockedBetween } from "./blocks-store.js";
import { env } from "./env.js";
import { redis } from "./redis.js";
import { callSignalSchema } from "./schemas.js";
import {
  missingCallSignalAction,
  parseCallState,
  type CallState,
} from "./call-state.js";
import {
  assertGroupMediaRoute,
  createGroupCall,
  isGroupCallRecord,
  joinGroupCall,
  groupCallHeartbeatTimeoutMs,
  leaveGroupCall,
  removeGroupCallParticipant,
  type GroupCallRecord,
} from "./group-call.js";
import {
  isStoredInvite,
  readRingingInvite,
  type DirectCallState,
  type StoredCallInvite,
} from "./call-invite.js";
import { relayGroupTyping } from "./group-typing.js";
import { queueCallPush } from "./notifications-dispatch.js";

const ringingTtlSeconds = 45;
/** A started call with one person left stays open this long so others can rejoin. */
const loneTtlSeconds = 120;
const activeTtlSeconds = 4 * 60 * 60;

const signalRateLimits = new Map<
  string,
  { startedAt: number; count: number; invites: number }
>();

function groupCallTtl(state: GroupCallRecord | null | undefined) {
  if (!state) return ringingTtlSeconds;
  if (state.status === "active") return activeTtlSeconds;
  if (state.started) return loneTtlSeconds;
  return ringingTtlSeconds;
}

const callKey = (callId: string) => `call:${callId}`;
const inviteKey = (callId: string) => `call-invite:${callId}`;
const groupCallIndexKey = (conversationId: string) =>
  `group-call-index:${conversationId}`;

function sendCallError(socket: WebSocket, message: string) {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify({ type: "call:error", message }));
  }
}

/**
 * Validate Redis data before treating it as a call state.
 * Redis contents are not assumed to be trustworthy merely because
 * JSON.parse succeeded.
 */

const groupCallCasScript = `
  if redis.call("GET", KEYS[1]) ~= ARGV[1] then
    return 0
  end

  if ARGV[2] == "delete" then
    redis.call("DEL", KEYS[1], KEYS[2])
    redis.call("SREM", KEYS[3], ARGV[5])
  else
    redis.call("SET", KEYS[1], ARGV[3], "EX", ARGV[4])
    redis.call("SADD", KEYS[3], ARGV[5])
    redis.call("EXPIRE", KEYS[3], ARGV[6])
  end

  return 1
`;

const directCallCasScript = `
  if redis.call("GET", KEYS[1]) ~= ARGV[1] then
    return 0
  end

  if ARGV[2] == "delete" then
    redis.call("DEL", KEYS[1], KEYS[2])
  else
    redis.call("SET", KEYS[1], ARGV[3], "EX", ARGV[4])
  end

  return 1
`;

async function areConversationMembers(
  conversationId: string,
  userIds: string[],
): Promise<boolean> {
  const uniqueUserIds = [...new Set(userIds)];

  const members = await prisma.conversationMember.findMany({
    where: {
      conversationId,
      userId: { in: uniqueUserIds },
    },
    select: {
      userId: true,
    },
  });

  return members.length === uniqueUserIds.length;
}

async function updateGroupCallAtomically(
  callId: string,
  conversationId: string,
  transition: (current: GroupCallRecord) => {
    state: GroupCallRecord | null;
    ended: boolean;
    notifyIds: string[];
  },
) {
  const key = callKey(callId);
  const invite = inviteKey(callId);

  for (let attempt = 0; attempt < 5; attempt++) {
    const original = await redis.get(key);

    if (!original) {
      throw new Error("This call has ended.");
    }

    let decoded: unknown;

    try {
      decoded = JSON.parse(original);
    } catch {
      throw new Error("Invalid group call state.");
    }

    const current = parseCallState(decoded);

    if (
      !current ||
      !isGroupCallRecord(current) ||
      current.conversationId !== conversationId
    ) {
      throw new Error("Invalid or expired group call state.");
    }

    const result = transition(current);

    const deleteState = result.ended || !result.state;

    const ttl = groupCallTtl(result.state);

    const saved = await redis.eval(
      groupCallCasScript,
      3,
      key,
      invite,
      groupCallIndexKey(conversationId),
      original,
      deleteState ? "delete" : "set",
      deleteState ? "" : JSON.stringify(result.state),
      String(ttl),
      callId,
      String(activeTtlSeconds),
    );

    if (Number(saved) === 1) {
      return result;
    }
  }

  throw new Error("Group call changed repeatedly. Please retry.");
}

function enforceSignalRateLimit(userId: string, type: string) {
  const now = Date.now();
  let rate = signalRateLimits.get(userId);

  if (!rate || now - rate.startedAt >= 60_000) {
    rate = { startedAt: now, count: 0, invites: 0 };
    signalRateLimits.set(userId, rate);
  }

  rate.count += 1;

  if (type === "call:invite" || type === "call:group-invite") {
    rate.invites += 1;
  }

  if (signalRateLimits.size > 10_000) {
    for (const [id, entry] of signalRateLimits) {
      if (now - entry.startedAt >= 60_000) {
        signalRateLimits.delete(id);
      }
    }
  }

  if (rate.count > 120 || rate.invites > 5) {
    throw new Error("Too many call requests. Please wait a moment.");
  }
}

async function groupCallRoster(state: GroupCallRecord) {
  const members = await prisma.conversationMember.findMany({
    where: { conversationId: state.conversationId, userId: { in: state.participantIds } },
    select: {
      userId: true,
      user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
    },
  });
  return members.map((member) => ({
    id: member.user.id,
    username: member.user.username,
    displayName: member.user.displayName,
    avatarUrl: member.user.avatarUrl ?? null,
  }));
}

/** The live group call of a conversation, if any (stale index entries are pruned). */
async function findLiveGroupCall(conversationId: string): Promise<{ callId: string; state: GroupCallRecord } | null> {
  const indexKey = groupCallIndexKey(conversationId);
  const callIds: string[] = await redis.smembers(indexKey);
  for (const callId of callIds) {
    const stateJson = await redis.get(callKey(callId));
    let state: CallState | null = null;
    try {
      state = stateJson ? parseCallState(JSON.parse(stateJson)) : null;
    } catch {
      state = null;
    }
    if (state && isGroupCallRecord(state) && state.conversationId === conversationId) {
      return { callId, state };
    }
    await redis.srem(indexKey, callId);
  }
  return null;
}

const seenKey = (callId: string) => `call-seen:${callId}`;
/** A joined phone that has sent heartbeats but then went quiet this long is treated as gone. */
const heartbeatTimeoutMs = groupCallHeartbeatTimeoutMs;

/**
 * Remove joined participants whose heartbeats stopped (app killed, battery died, no network).
 * Clients that never sent a heartbeat (older builds) are left alone.
 */
async function dropSilentGroupParticipants(callId: string, conversationId: string, state: GroupCallRecord) {
  const seen = await redis.hgetall(seenKey(callId));
  const now = Date.now();
  const silent = state.joinedIds.filter((id) => {
    const last = Number(seen[id]);
    return Number.isFinite(last) && last > 0 && now - last > heartbeatTimeoutMs;
  });
  for (const id of silent) {
    let result: Awaited<ReturnType<typeof updateGroupCallAtomically>>;
    try {
      result = await updateGroupCallAtomically(callId, conversationId, (current) =>
        current.joinedIds.includes(id)
          ? leaveGroupCall(current, id)
          : { state: current, ended: false, notifyIds: [] },
      );
    } catch {
      return;
    }
    await redis.hdel(seenKey(callId), id);
    await publishToUsers([...result.notifyIds, id], {
      type: "call:group-leave",
      callId,
      conversationId,
      senderId: id,
      ended: result.ended,
      joinedIds: result.state?.joinedIds ?? [],
    });
    if (result.ended) {
      await redis.del(seenKey(callId));
      return;
    }
  }
}

async function publishToUsers(userIds: string[], payload: unknown) {
  const uniqueIds = [...new Set(userIds)];

  await Promise.all(
    uniqueIds.map((id) =>
      redis.publish(`user:${id}`, JSON.stringify(payload)),
    ),
  );
}

async function storeCallInvite(invite: StoredCallInvite) {
  const created = await redis.set(
    inviteKey(invite.callId),
    JSON.stringify(invite),
    "EX",
    ringingTtlSeconds,
    "NX",
  );

  if (created !== "OK") {
    throw new Error("This call invitation could not be stored.");
  }
}

export async function relayCallSignal(
  userId: string,
  value: unknown,
): Promise<void> {
  const parsed = callSignalSchema.safeParse(value);

  if (!parsed.success) {
    throw new Error("Invalid call signaling message.");
  }

  const signal = parsed.data;
  enforceSignalRateLimit(userId, signal.type);

  // ---------------------------------------------------------
  // Direct call invitation
  // ---------------------------------------------------------

  if (signal.type === "call:invite") {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: signal.conversationId,
        type: "DIRECT",
        members: { some: { userId } },
      },
      select: {
        requestStatus: true,
        members: {
          select: {
            userId: true,
            user: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
                avatarConfig: true,
                greetingText: true,
                greetingAnimation: true,
              },
            },
          },
        },
      },
    });

    if (!conversation || conversation.members.length !== 2) {
      throw new Error(
        "Calls are only available in a one-to-one conversation.",
      );
    }

    const caller = conversation.members.find(
      (member) => member.userId === userId,
    );
    const callee = conversation.members.find(
      (member) => member.userId !== userId,
    );

    if (!caller || !callee) {
      throw new Error("Conversation participants could not be verified.");
    }
    if (conversation.requestStatus !== "accepted") {
      throw new Error("Calls are available after the message request is accepted.");
    }
    if (await isBlockedBetween(caller.userId, callee.userId)) {
      throw new Error("You cannot call this person.");
    }

    const state: DirectCallState = {
      conversationId: signal.conversationId,
      callerId: userId,
      calleeId: callee.userId,
      status: "ringing",
    };

    const created = await redis.set(
      callKey(signal.callId),
      JSON.stringify(state),
      "EX",
      ringingTtlSeconds,
      "NX",
    );

    if (created !== "OK") {
      throw new Error("This call could not be started.");
    }

    try {
      await storeCallInvite({
        callId: signal.callId,
        conversationId: signal.conversationId,
        senderId: userId,
        mode: signal.mode,
        scope: "direct",
        offer: signal.offer,
      });

      await redis.publish(
        `user:${callee.userId}`,
        JSON.stringify({
          ...signal,
          senderId: userId,
          peer: caller.user,
        }),
      );

      await queueCallPush({
        conversationId: signal.conversationId,
        senderUserId: userId,
        recipientUserIds: [callee.userId],
        callId: signal.callId,
        mode: signal.mode,
        scope: "direct",
      });
    } catch (error) {
      await redis.del(callKey(signal.callId), inviteKey(signal.callId));
      throw error;
    }

    return;
  }

  // ---------------------------------------------------------
  // Group call invitation
  // ---------------------------------------------------------

  if (signal.type === "call:group-invite") {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: signal.conversationId,
        type: "GROUP",
        members: { some: { userId } },
      },
      select: {
        members: {
          select: {
            userId: true,
            user: {
              select: {
                id: true,
                username: true,
                displayName: true,
              },
            },
          },
        },
      },
    });

    if (!conversation) {
      throw new Error("You are not a member of this group.");
    }

    const memberIds = conversation.members.map(
      (member) => member.userId,
    );

    // One call per group: if one is already going, tell the caller so the app can join it.
    const live = await findLiveGroupCall(signal.conversationId);
    if (live && live.callId !== signal.callId) {
      await publishToUsers([userId], {
        type: "call:group-existing",
        callId: live.callId,
        conversationId: signal.conversationId,
        mode: live.state.mode,
        joinedIds: live.state.joinedIds,
      });
      throw new Error("A group call is already in progress. Join it instead.");
    }

    const initialState = createGroupCall({
      conversationId: signal.conversationId,
      callerId: userId,
      mode: signal.mode,
      memberIds,
    });
    let state: GroupCallRecord | null = initialState;

    const created = await redis.set(
      callKey(signal.callId),
      JSON.stringify(state),
      "EX",
      ringingTtlSeconds,
      "NX",
    );

    if (created !== "OK") {
      throw new Error("This call could not be started.");
    }

    try {
      await storeCallInvite({
        callId: signal.callId,
        conversationId: signal.conversationId,
        senderId: userId,
        mode: signal.mode,
        scope: "group",
      });

      const callIndexKey = groupCallIndexKey(signal.conversationId);
      await redis.sadd(callIndexKey, signal.callId);
      await redis.expire(callIndexKey, activeTtlSeconds);

      const latestMembers = await prisma.conversationMember.findMany({
        where: { conversationId: signal.conversationId },
        select: {
          userId: true,
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
      });
      const latestMemberIds = new Set(
        latestMembers.map((member) => member.userId),
      );

      for (const participantId of initialState.participantIds) {
        if (latestMemberIds.has(participantId)) continue;
        const result = await updateGroupCallAtomically(
          signal.callId,
          signal.conversationId,
          (current) => current.participantIds.includes(participantId)
            ? removeGroupCallParticipant(current, participantId)
            : { state: current, ended: false, notifyIds: [] },
        );
        state = result.state;
        if (!state) break;
      }

      if (!state || !state.participantIds.includes(userId)) {
        throw new Error("You are no longer a member of this group.");
      }

      const recipientIds = state.participantIds.filter(
        (id) => id !== userId,
      );
      const participants = latestMembers
        .filter((member) => state?.participantIds.includes(member.userId))
        .map((member) => member.user);

      await publishToUsers(
        recipientIds,
        {
          ...signal,
          senderId: userId,
          participants,
        },
      );

      await queueCallPush({
        conversationId: signal.conversationId,
        senderUserId: userId,
        recipientUserIds: recipientIds,
        callId: signal.callId,
        mode: signal.mode,
        scope: "group",
      });
    } catch (error) {
      await redis.del(callKey(signal.callId), inviteKey(signal.callId));
      await redis.srem(
        groupCallIndexKey(signal.conversationId),
        signal.callId,
      );
      throw error;
    }

    return;
  }

  // ---------------------------------------------------------
  // Existing call state
  // ---------------------------------------------------------

  const stateJson = await redis.get(callKey(signal.callId));

  if (!stateJson) {
    if (missingCallSignalAction(signal.type) === "ignore") {
      return;
    }
    throw new Error("This call has ended or expired.");
  }

  let parsedState: CallState | null;

  try {
    parsedState = parseCallState(JSON.parse(stateJson));
  } catch {
    parsedState = null;
  }

  if (!parsedState) {
    await redis.del(callKey(signal.callId));
    throw new Error("Invalid call state.");
  }

  const state = parsedState;

  if (state.conversationId !== signal.conversationId) {
    throw new Error("You are not a participant in this call.");
  }

  // ---------------------------------------------------------
  // Group call signaling
  // ---------------------------------------------------------

  if (
    signal.type === "call:group-join" ||
    signal.type === "call:group-leave" ||
    signal.type === "call:group-offer" ||
    signal.type === "call:group-answer" ||
    signal.type === "call:group-ice" ||
    signal.type === "call:group-media" ||
    signal.type === "call:group-restart" ||
    signal.type === "call:group-heartbeat"
  ) {
    if (!isGroupCallRecord(state)) {
      throw new Error("This is not a group call.");
    }

    if (signal.type === "call:group-join") {
      if (!(await areConversationMembers(signal.conversationId, [userId]))) {
        throw new Error("You are no longer a member of this conversation.");
      }

      const result = await updateGroupCallAtomically(
        signal.callId,
        signal.conversationId,
        (current) => {
          const updated = joinGroupCall(current, userId, true);

          return {
            state: updated,
            ended: false,
            notifyIds: updated.participantIds.filter((id) => id !== userId),
          };
        },
      );

      if (!result.state) {
        throw new Error("Group call has ended.");
      }

      const joined = result.state;
      await redis.hset(seenKey(signal.callId), userId, String(Date.now()));
      await redis.expire(seenKey(signal.callId), activeTtlSeconds);
      const roster = await groupCallRoster(joined);
      // Tell the joiner who is in the call, so it only negotiates with people who joined.
      await publishToUsers([userId], {
        type: "call:group-state",
        callId: signal.callId,
        conversationId: joined.conversationId,
        mode: joined.mode,
        callerId: joined.callerId,
        status: joined.status,
        started: Boolean(joined.started),
        startedAt: joined.startedAt ?? null,
        participants: roster,
        joinedIds: joined.joinedIds,
      });

      await publishToUsers(result.notifyIds, {
        ...signal,
        senderId: userId,
        joinedIds: joined.joinedIds,
      });

      return;
    }

    if (signal.type === "call:group-leave") {
      const result = await updateGroupCallAtomically(
        signal.callId,
        signal.conversationId,
        (current) => leaveGroupCall(current, userId),
      );

      await publishToUsers(result.notifyIds, {
        ...signal,
        senderId: userId,
        ended: result.ended,
        joinedIds: result.state?.joinedIds ?? [],
      });

      return;
    }

    if (signal.type === "call:group-heartbeat") {
      if (!state.joinedIds.includes(userId)) return;
      await redis.hset(seenKey(signal.callId), userId, String(Date.now()));
      await redis.expire(seenKey(signal.callId), activeTtlSeconds);
      await dropSilentGroupParticipants(signal.callId, signal.conversationId, state);
      return;
    }

    if (signal.type === "call:group-media") {
      if (!state.joinedIds.includes(userId)) {
        throw new Error("Join the call before sending media.");
      }
      await publishToUsers(
        state.joinedIds.filter((id) => id !== userId),
        { ...signal, senderId: userId },
      );
      return;
    }

    const latestJson = await redis.get(callKey(signal.callId));

    if (!latestJson) {
      if (missingCallSignalAction(signal.type) === "ignore") {
        return;
      }
      throw new Error("This call has ended or expired.");
    }

    let latestState: CallState | null;

    try {
      latestState = parseCallState(JSON.parse(latestJson));
    } catch {
      latestState = null;
    }

    if (
      !latestState ||
      !isGroupCallRecord(latestState) ||
      latestState.conversationId !== signal.conversationId
    ) {
      throw new Error("Invalid or expired group call state.");
    }

    if (
      !(await areConversationMembers(signal.conversationId, [
        userId,
        signal.peerId,
      ]))
    ) {
      throw new Error("A call participant is no longer a member of this conversation.");
    }

    assertGroupMediaRoute(latestState, userId, signal.peerId);

    await redis.expire(
      callKey(signal.callId),
      isGroupCallRecord(latestState) ? groupCallTtl(latestState) : activeTtlSeconds,
    );
    await redis.sadd(
      groupCallIndexKey(signal.conversationId),
      signal.callId,
    );
    await redis.expire(
      groupCallIndexKey(signal.conversationId),
      activeTtlSeconds,
    );

    await redis.publish(
      `user:${signal.peerId}`,
      JSON.stringify({
        ...signal,
        senderId: userId,
      }),
    );

    return;
  }

  // ---------------------------------------------------------
  // Direct call signaling
  // ---------------------------------------------------------

  if (isGroupCallRecord(state)) {
    throw new Error("This is a group call, not a direct call.");
  }

  if (userId !== state.callerId && userId !== state.calleeId) {
    throw new Error("You are not a participant in this call.");
  }

  const targetUserId =
    userId === state.callerId ? state.calleeId : state.callerId;

  if (signal.type === "call:answer") {
  if (userId !== state.calleeId || state.status !== "ringing") {
    throw new Error("This call cannot be answered.");
  }

  const updatedState: DirectCallState = {
    ...state,
    status: "active",
  };

  const saved = await redis.eval(
    directCallCasScript,
    2,
    callKey(signal.callId),
    inviteKey(signal.callId),
    stateJson,
    "set",
    JSON.stringify(updatedState),
    String(activeTtlSeconds),
  );

  if (Number(saved) !== 1) {
    throw new Error("This call has changed or ended. Please try again.");
  }
} else if (signal.type === "call:ice") {
  await redis.expire(
    callKey(signal.callId),
    state.status === "ringing"
      ? ringingTtlSeconds
      : activeTtlSeconds,
  );
} else if (signal.type === "call:reject") {
  if (userId !== state.calleeId || state.status !== "ringing") {
    throw new Error("This call cannot be declined.");
  }

  const deleted = await redis.eval(
    directCallCasScript,
    2,
    callKey(signal.callId),
    inviteKey(signal.callId),
    stateJson,
    "delete",
    "",
    "0",
  );

  if (Number(deleted) !== 1) {
    throw new Error("This call has changed or ended. Please try again.");
  }
} else if (signal.type === "call:end") {
  await redis.del(callKey(signal.callId), inviteKey(signal.callId));
} else {
  throw new Error("Unsupported direct call signal.");
}

  await redis.publish(
    `user:${targetUserId}`,
    JSON.stringify({
      ...signal,
      senderId: userId,
    }),
  );
}

export async function revokeGroupCallMembership(
  conversationId: string,
  userId: string,
) {
  const indexKey = groupCallIndexKey(conversationId);
  const callIds: string[] = await redis.smembers(indexKey);

  for (const callId of callIds) {
    const stateJson = await redis.get(callKey(callId));
    if (!stateJson) {
      await redis.srem(indexKey, callId);
      continue;
    }

    let state: CallState | null;
    try {
      state = parseCallState(JSON.parse(stateJson));
    } catch {
      state = null;
    }

    if (
      !state ||
      !isGroupCallRecord(state) ||
      state.conversationId !== conversationId
    ) {
      await redis.srem(indexKey, callId);
      continue;
    }
    if (!state.participantIds.includes(userId)) continue;

    let result: Awaited<ReturnType<typeof updateGroupCallAtomically>>;
    try {
      result = await updateGroupCallAtomically(
        callId,
        conversationId,
        (current) => current.participantIds.includes(userId)
          ? removeGroupCallParticipant(current, userId)
          : { state: current, ended: false, notifyIds: [] },
      );
    } catch (error) {
      if (error instanceof Error && error.message === "This call has ended.") {
        await redis.srem(indexKey, callId);
        continue;
      }
      throw error;
    }

    const leaveSignal = {
      type: "call:group-leave",
      callId,
      conversationId,
      senderId: userId,
      ended: result.ended,
    };

    await publishToUsers(result.notifyIds, { ...leaveSignal, removedFromGroup: true });
    await publishToUsers([userId], { ...leaveSignal, removed: true });
  }
}

export async function registerCallIceServerRoute(
  app: FastifyInstance,
) {
  app.get("/calls/ice-servers", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const iceServers: RTCIceServer[] = [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ];

    if (env.TURN_URLS && env.TURN_SHARED_SECRET) {
      const expiry = Math.floor(Date.now() / 1000) + 60 * 60;
      const username = `${expiry}:${session.sub}`;

      const credential = createHmac("sha1", env.TURN_SHARED_SECRET)
        .update(username)
        .digest("base64");

      iceServers.push({
        urls: env.TURN_URLS.split(",").map((url) => url.trim()),
        username,
        credential,
      });
    }

    return { iceServers };
  });

  // ---------------------------------------------------------
  // Fetch a ringing invitation.
  // SDP is returned only to the authorized ringing recipient.
  // ---------------------------------------------------------

  app.get("/calls/:callId/invite", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const params = z.object({
      callId: z.string().uuid(),
    }).safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({
        error: "Invalid call ID.",
      });
    }

    const callId = params.data.callId;

    const [stateJson, inviteJson] = await Promise.all([
      redis.get(callKey(callId)),
      redis.get(inviteKey(callId)),
    ]);

    let state: CallState | null = null;
    let invite: StoredCallInvite | null = null;

    try {
      if (stateJson) {
        state = parseCallState(JSON.parse(stateJson));
      }

      if (inviteJson) {
        const parsedInvite: unknown = JSON.parse(inviteJson);

        if (isStoredInvite(parsedInvite)) {
          invite = parsedInvite;
        }
      }
    } catch {
      state = null;
      invite = null;
    }

        if (!invite || invite.callId !== callId || !state) {
      return reply.code(404).send({
        error: "This call has ended.",
      });
    }

    const isGroup = isGroupCallRecord(state);

    if (
      invite.senderId !== state.callerId ||
      invite.scope !== (isGroup ? "group" : "direct") ||
      invite.conversationId !== state.conversationId
    ) {
      return reply.code(404).send({
        error: "This call has ended.",
      });
    }

    if (
      !(await areConversationMembers(state.conversationId, [session.sub]))
    ) {
      return reply.code(403).send({
        error: "You are no longer a member of this conversation.",
      });
    }

    // A group call can be joined (or rejoined) while it is active, not only while it rings.
    if (isGroup && isGroupCallRecord(state)) {
      if (!state.participantIds.includes(session.sub) && state.participantIds.length >= 8) {
        return reply.code(409).send({ error: "This group call is full." });
      }
      return {
        callId,
        conversationId: state.conversationId,
        senderId: invite.senderId,
        mode: state.mode,
        scope: "group",
        status: state.status,
        started: Boolean(state.started),
        participants: await groupCallRoster(state),
        joinedIds: state.joinedIds,
      };
    }

    const result = readRingingInvite({
      userId: session.sub,
      state,
      invite,
    });

    if (!result.ok) {
      return reply.code(result.status).send({
        error: result.error,
      });
    }

    return result.invite;
  });

  // The live group call in a conversation, so members can join late or rejoin after a drop.
  app.get("/conversations/:conversationId/group-call", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const params = z.object({
      conversationId: z.string().uuid(),
    }).safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ error: "Invalid conversation ID." });
    }

    const conversationId = params.data.conversationId;
    if (!(await areConversationMembers(conversationId, [session.sub]))) {
      return reply.code(403).send({ error: "You are not a member of this group." });
    }

    const live = await findLiveGroupCall(conversationId);
    if (!live) return { call: null };

    return {
      call: {
        callId: live.callId,
        conversationId,
        mode: live.state.mode,
        status: live.state.status,
        started: Boolean(live.state.started),
        startedAt: live.state.startedAt ?? null,
        callerId: live.state.callerId,
        participants: await groupCallRoster(live.state),
        joinedIds: live.state.joinedIds,
        joined: live.state.joinedIds.includes(session.sub),
      },
    };
  });
}

export function attachCallSignaling(
  socket: WebSocket,
  userId: string,
) {
  let queue = Promise.resolve();

  socket.on(
    "message",
    (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      queue = queue.then(async () => {
        if (isBinary) {
          sendCallError(
            socket,
            "Call signaling must use text messages.",
          );
          return;
        }

        const raw = Buffer.isBuffer(data)
          ? data.toString("utf8")
          : Array.isArray(data)
            ? Buffer.concat(data).toString("utf8")
            : Buffer.from(data).toString("utf8");

        if (Buffer.byteLength(raw, "utf8") > 96 * 1024) {
          sendCallError(
            socket,
            "Call signaling message is too large.",
          );
          return;
        }

        let payload: unknown;

        try {
          payload = JSON.parse(raw);
        } catch {
          return;
        }

        if (
          typeof payload !== "object" ||
          payload === null ||
          !("type" in payload) ||
          typeof payload.type !== "string"
        ) {
          return;
        }

        // Group typing is ephemeral and contains no message text.
        if (payload.type === "typing") {
          await relayGroupTyping(userId, payload).catch(() => undefined);
          return;
        }

        if (!payload.type.startsWith("call:")) {
          return;
        }

        try {
          await relayCallSignal(userId, payload);
        } catch (error) {
          sendCallError(
            socket,
            error instanceof Error
              ? error.message
              : "Call signaling failed.",
          );
        }
      }).catch(() => {
        sendCallError(socket, "Call signaling failed.");
      });
    },
  );
}
