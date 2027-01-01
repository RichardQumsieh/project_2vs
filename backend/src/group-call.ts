export const maxGroupCallParticipants = 8;
/** A joined phone that has sent heartbeats but then went quiet this long is treated as gone (tolerates Android background timer throttling). */
export const groupCallHeartbeatTimeoutMs = 90_000;

export type GroupCallMode = "audio" | "video";

export type GroupCallRecord = {
  kind: "group";
  conversationId: string;
  callerId: string;
  mode: GroupCallMode;
  /** Everyone who may be in this call: the group's members, minus anyone removed from the group. */
  participantIds: string[];
  /** Who is in the call right now. */
  joinedIds: string[];
  /** Rang but declined, missed or was busy. They may still join later while the call lives. */
  declinedIds?: string[];
  /** True once at least two people were in the call together. */
  started?: boolean;
  /** Epoch ms when the call was started. */
  startedAt?: number;
  status: "ringing" | "active";
};

export function createGroupCall(input: {
  conversationId: string;
  callerId: string;
  mode: GroupCallMode;
  memberIds: readonly string[];
  now?: number;
}): GroupCallRecord {
  const participantIds = [...new Set(input.memberIds)];
  if (!participantIds.includes(input.callerId)) {
    throw new Error("You are not a participant in this call.");
  }
  if (participantIds.length < 2 || participantIds.length > maxGroupCallParticipants) {
    throw new Error(`Group calls support 2 to ${maxGroupCallParticipants} people.`);
  }
  return {
    kind: "group",
    conversationId: input.conversationId,
    callerId: input.callerId,
    mode: input.mode,
    participantIds,
    joinedIds: [input.callerId],
    declinedIds: [],
    started: false,
    startedAt: input.now ?? Date.now(),
    status: "ringing",
  };
}

export function isGroupCallRecord(value: unknown): value is GroupCallRecord {
  return Boolean(
    value &&
    typeof value === "object" &&
    "kind" in value &&
    (value as { kind?: string }).kind === "group" &&
    Array.isArray((value as { participantIds?: unknown }).participantIds),
  );
}

export type GroupCallTransition = {
  state: GroupCallRecord | null;
  ended: boolean;
  notifyIds: string[];
};

function declined(state: GroupCallRecord) {
  return state.declinedIds ?? [];
}

/** People who were invited, have not joined and have not declined: their phones may still be ringing. */
export function ringingIds(state: GroupCallRecord) {
  const no = new Set(declined(state));
  return state.participantIds.filter((id) => !state.joinedIds.includes(id) && !no.has(id));
}

function settle(state: GroupCallRecord): GroupCallTransition {
  const joined = state.joinedIds;
  const started = Boolean(state.started) || joined.length >= 2;
  // Nobody left in the call: it is over.
  if (joined.length === 0) return { state: null, ended: true, notifyIds: state.participantIds };
  // Before anyone answered, the call ends once nobody else can still answer.
  if (!started && joined.length < 2 && ringingIds(state).length === 0) {
    return { state: null, ended: true, notifyIds: state.participantIds };
  }
  // A started call with one person left stays open for a while so others can join back.
  return {
    state: { ...state, started, status: joined.length >= 2 ? "active" : "ringing" },
    ended: false,
    notifyIds: state.participantIds,
  };
}

/**
 * Join or rejoin. `member` is true when the user is a current member of the group, which lets
 * someone added to the group after the call began join it too.
 */
export function joinGroupCall(state: GroupCallRecord, userId: string, member = false): GroupCallRecord {
  if (state.conversationId.length === 0) {
    throw new Error("You are not a participant in this call.");
  }
  let participantIds = state.participantIds;
  if (!participantIds.includes(userId)) {
    if (!member) throw new Error("You are not a participant in this call.");
    if (participantIds.length >= maxGroupCallParticipants) {
      throw new Error(`Group calls support 2 to ${maxGroupCallParticipants} people.`);
    }
    participantIds = [...participantIds, userId];
  }
  const joinedIds = state.joinedIds.includes(userId)
    ? state.joinedIds
    : [...state.joinedIds, userId];
  const started = Boolean(state.started) || joinedIds.length >= 2;
  return {
    ...state,
    participantIds,
    joinedIds,
    declinedIds: declined(state).filter((id) => id !== userId),
    started,
    status: joinedIds.length >= 2 ? "active" : "ringing",
  };
}

/**
 * Leave the call, or decline it while ringing. The person stays eligible to join again while the
 * call lives (late join / rejoin); only removal from the group takes that away.
 */
export function leaveGroupCall(state: GroupCallRecord, userId: string): GroupCallTransition {
  if (!state.participantIds.includes(userId)) {
    throw new Error("You are not a participant in this call.");
  }
  const wasJoined = state.joinedIds.includes(userId);
  const joinedIds = state.joinedIds.filter((id) => id !== userId);
  const declinedIds = wasJoined || declined(state).includes(userId)
    ? declined(state)
    : [...declined(state), userId];
  const participantIds = state.participantIds;
  const result = settle({
    ...state,
    callerId: state.callerId === userId
      ? (joinedIds[0] ?? participantIds.find((id) => id !== userId) ?? state.callerId)
      : state.callerId,
    participantIds,
    joinedIds,
    declinedIds,
  });
  return { ...result, notifyIds: participantIds.filter((id) => id !== userId) };
}

/** Someone left or was removed from the group: take them out of the call entirely. */
export function removeGroupCallParticipant(state: GroupCallRecord, userId: string): GroupCallTransition {
  if (!state.participantIds.includes(userId)) {
    return { state, ended: false, notifyIds: [] };
  }
  const participantIds = state.participantIds.filter((id) => id !== userId);
  const joinedIds = state.joinedIds.filter((id) => id !== userId);
  const next: GroupCallRecord = {
    ...state,
    callerId: state.callerId === userId ? (joinedIds[0] ?? participantIds[0] ?? state.callerId) : state.callerId,
    participantIds,
    joinedIds,
    declinedIds: declined(state).filter((id) => id !== userId),
  };
  if (participantIds.length < 2) return { state: null, ended: true, notifyIds: participantIds };
  const result = settle(next);
  return { ...result, notifyIds: participantIds };
}

export function assertGroupMediaRoute(state: GroupCallRecord, senderId: string, peerId: string) {
  if (senderId === peerId) {
    throw new Error("Call media cannot be routed to yourself.");
  }
  if (!state.participantIds.includes(senderId) || !state.participantIds.includes(peerId)) {
    throw new Error("You are not a participant in this call.");
  }
  if (!state.joinedIds.includes(senderId) || !state.joinedIds.includes(peerId)) {
    throw new Error("Join the call before sending media.");
  }
}

/** Exactly one side of a mesh pair creates the offer, so both sides don't glare. */
export function shouldCreateGroupOffer(localUserId: string, remoteUserId: string) {
  return localUserId < remoteUserId;
}
