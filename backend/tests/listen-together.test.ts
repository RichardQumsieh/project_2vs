import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import {
  ListenTogetherError,
  ListenTogetherHub,
  validateTogetherMedia,
  type ListenTogetherDeps,
} from "../src/listen-together.js";

const CONV_DIRECT = randomUUID();
const CONV_GROUP = randomUUID();
const USER_HOST = randomUUID();
const USER_PEER = randomUUID();
const USER_PEER2 = randomUUID();
const USER_OUTSIDER = randomUUID();

function createTestHub() {
  let clock = 1_700_000_000_000;
  const memberships: Record<string, string[]> = {
    [CONV_DIRECT]: [USER_HOST, USER_PEER],
    [CONV_GROUP]: [USER_HOST, USER_PEER, USER_PEER2],
  };
  const broadcasts: Array<{ userIds: string[]; event: Record<string, unknown> }> = [];

  const deps: ListenTogetherDeps = {
    async isConversationMember(conversationId, userId) {
      return (memberships[conversationId] ?? []).includes(userId);
    },
    async getConversationMemberIds(conversationId) {
      return [...(memberships[conversationId] ?? [])];
    },
    async getUserProfile(userId) {
      const names: Record<string, string> = {
        [USER_HOST]: "Richard",
        [USER_PEER]: "Sarah",
        [USER_PEER2]: "Daniel",
      };
      return {
        userId,
        displayName: names[userId] ?? "Guest",
        username: (names[userId] ?? "guest").toLowerCase(),
        avatarUrl: null,
      };
    },
    async publishToUsers(userIds, payload) {
      broadcasts.push({ userIds, event: JSON.parse(payload) });
    },
    now: () => clock,
  };

  const hub = new ListenTogetherHub(deps);
  return {
    hub,
    broadcasts,
    advance(ms: number) {
      clock += ms;
    },
    now() {
      return clock;
    },
  };
}

function fakeSocket() {
  const sent: Array<Record<string, unknown>> = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    send(raw: string) {
      sent.push(JSON.parse(raw));
    },
  } as unknown as import("@fastify/websocket").WebSocket;
  return { socket, sent };
}

test("validateTogetherMedia validates YouTube and Studio generated tracks", () => {
  const yt = validateTogetherMedia({
    kind: "youtube",
    videoId: "dQw4w9WgXcQ",
    title: "Never Gonna Give You Up",
    artist: "Rick Astley",
  });
  assert.ok(yt && yt.kind === "youtube");
  assert.equal(yt.videoId, "dQw4w9WgXcQ");
  assert.equal(yt.artworkUrl, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

  assert.equal(
    validateTogetherMedia({ kind: "youtube", videoId: "bad", title: "Nope" }),
    null,
  );

  const trackId = randomUUID();
  const gen = validateTogetherMedia({
    kind: "generated",
    trackId,
    title: "Midnight Piano",
    artist: "Sophia Studio",
    durationMs: 185_000,
  });
  assert.ok(gen && gen.kind === "generated");
  assert.equal(gen.trackId, trackId);
  assert.equal(gen.durationMs, 185_000);

  assert.equal(
    validateTogetherMedia({ kind: "generated", trackId: "not-a-uuid", title: "Bad" }),
    null,
  );
});

test("authorization: only chat members can inspect, start, join, control, react, or end", async () => {
  const { hub } = createTestHub();

  await assert.rejects(
    () =>
      hub.startSession({
        conversationId: CONV_DIRECT,
        userId: USER_OUTSIDER,
        media: { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "Song", artist: "Artist" },
      }),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );

  const { session } = await hub.startSession({
    conversationId: CONV_GROUP,
    userId: USER_HOST,
    media: { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "Group Video", artist: "Channel" },
  });

  await assert.rejects(
    () => hub.getActiveSession(CONV_GROUP, USER_OUTSIDER),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );
  await assert.rejects(
    () => hub.joinSession(session.id, USER_OUTSIDER),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );
  await assert.rejects(
    () => hub.sendReaction(session.id, USER_OUTSIDER, "🔥"),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );
  await assert.rejects(
    () => hub.endSession(session.id, USER_OUTSIDER),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );
});

test("controlMode: host-only blocks followers; everyone allows joined followers; only host toggles mode", async () => {
  const { hub, advance, now } = createTestHub();
  const { session } = await hub.startSession({
    conversationId: CONV_GROUP,
    userId: USER_HOST,
    media: { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "Video", artist: "YT" },
    controlMode: "host-only",
  });

  await hub.joinSession(session.id, USER_PEER);

  // Follower blocked in host-only mode
  await assert.rejects(
    () =>
      hub.controlPlayback({
        sessionId: session.id,
        userId: USER_PEER,
        action: "pause",
        positionMs: 12_000,
      }),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );

  // Follower cannot toggle controlMode
  await assert.rejects(
    () => hub.setControlMode(session.id, USER_PEER, "everyone"),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );

  // Host switches to everyone
  const updated = await hub.setControlMode(session.id, USER_HOST, "everyone");
  assert.equal(updated.controlMode, "everyone");

  // Now joined follower can pause/seek with server-authoritative timestamp
  advance(5_000);
  const paused = await hub.controlPlayback({
    sessionId: session.id,
    userId: USER_PEER,
    action: "pause",
    positionMs: 15_500,
  });
  assert.equal(paused.playback.playing, false);
  assert.equal(paused.playback.positionMs, 15_500);
  assert.equal(paused.playback.anchorServerMs, now());
  assert.equal(paused.playback.seq, 2);
  assert.equal(paused.playback.updatedBy, USER_PEER);

  // Non-joined member still cannot control even in everyone mode
  await assert.rejects(
    () =>
      hub.controlPlayback({
        sessionId: session.id,
        userId: USER_PEER2,
        action: "play",
        positionMs: 15_500,
      }),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );
});

test("host leave hands off to earliest participant, and last participant leaving ends session", async () => {
  const { hub, advance, broadcasts } = createTestHub();
  const { session } = await hub.startSession({
    conversationId: CONV_GROUP,
    userId: USER_HOST,
    media: { kind: "generated", trackId: randomUUID(), title: "Sophia Track", artist: "Sophia" },
  });

  advance(1_000);
  await hub.joinSession(session.id, USER_PEER);
  advance(1_000);
  await hub.joinSession(session.id, USER_PEER2);

  // Host leaves without endForAll -> hands off to USER_PEER (earliest remaining)
  const afterHostLeft = await hub.leaveSession(session.id, USER_HOST);
  assert.equal(afterHostLeft.ended, false);
  assert.equal(afterHostLeft.session?.hostUserId, USER_PEER);
  assert.equal(afterHostLeft.session?.participants.length, 2);

  // New host can end for all
  const ended = await hub.endSession(session.id, USER_PEER);
  assert.equal(ended.ended, true);

  const active = await hub.getActiveSession(CONV_GROUP, USER_PEER2);
  assert.equal(active.session, null);
  assert.equal(broadcasts.at(-1)?.event.type, "together:ended");
});

test("WebSocket protocol: ping/pong, buffering, reactions, and disconnect cleanup", async () => {
  const { hub, broadcasts, now } = createTestHub();
  const hostWs = fakeSocket();
  const peerWs = fakeSocket();

  // Ping-pong for clock offset calibration
  await hub.handleSocketMessage(hostWs.socket, USER_HOST, {
    type: "together:ping",
    clientSentAt: 12345,
  });
  assert.equal(hostWs.sent.length, 1);
  assert.equal(hostWs.sent[0].type, "together:pong");
  assert.equal(hostWs.sent[0].clientSentAt, 12345);
  assert.equal(hostWs.sent[0].serverNow, now());

  const { session } = await hub.startSession({
    conversationId: CONV_DIRECT,
    userId: USER_HOST,
    media: { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "Live", artist: "YT" },
  });

  await hub.handleSocketMessage(hostWs.socket, USER_HOST, {
    type: "together:join",
    sessionId: session.id,
  });
  await hub.handleSocketMessage(peerWs.socket, USER_PEER, {
    type: "together:join",
    sessionId: session.id,
  });

  // Buffering update
  await hub.handleSocketMessage(peerWs.socket, USER_PEER, {
    type: "together:buffer",
    sessionId: session.id,
    buffering: true,
  });
  const active = await hub.getActiveSession(CONV_DIRECT, USER_HOST);
  const peerState = active.session?.participants.find((p) => p.userId === USER_PEER);
  assert.equal(peerState?.buffering, true);

  // Reaction broadcast
  await hub.handleSocketMessage(peerWs.socket, USER_PEER, {
    type: "together:react",
    sessionId: session.id,
    emoji: "🔥",
  });
  const lastEvent = broadcasts.at(-1)?.event;
  assert.equal(lastEvent?.type, "together:reaction");
  assert.equal(lastEvent?.emoji, "🔥");
  assert.equal(lastEvent?.userId, USER_PEER);

  // Disconnect peer removes them cleanly
  await hub.handleDisconnect(peerWs.socket);
  const afterPeerDisconnect = await hub.getActiveSession(CONV_DIRECT, USER_HOST);
  assert.equal(afterPeerDisconnect.session?.participants.length, 1);

  // Disconnect host (last participant) ends session
  await hub.handleDisconnect(hostWs.socket);
  const afterHostDisconnect = await hub.getActiveSession(CONV_DIRECT, USER_HOST);
  assert.equal(afterHostDisconnect.session, null);
});

test("together:media lets only the host change the track and broadcasts it to everyone", async () => {
  const { hub, broadcasts } = createTestHub();
  const hostWs = fakeSocket();
  const peerWs = fakeSocket();
  const { session } = await hub.startSession({
    conversationId: CONV_DIRECT,
    userId: USER_HOST,
    media: { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "First", artist: "YT" },
  });
  await hub.handleSocketMessage(hostWs.socket, USER_HOST, { type: "together:join", sessionId: session.id });
  await hub.handleSocketMessage(peerWs.socket, USER_PEER, { type: "together:join", sessionId: session.id });
  await hub.controlPlayback({ sessionId: session.id, userId: USER_HOST, action: "seek", positionMs: 42_000 });
  const seqBefore = (await hub.getActiveSession(CONV_DIRECT, USER_HOST)).session!.playback.seq;

  // Non-host cannot change the track, even in "everyone" control mode.
  await hub.setControlMode(session.id, USER_HOST, "everyone");
  await hub.handleSocketMessage(peerWs.socket, USER_PEER, {
    type: "together:media",
    sessionId: session.id,
    media: { kind: "youtube", videoId: "oHg5SJYRHA0", title: "Hijack", artist: "YT" },
  });
  assert.equal(peerWs.sent.at(-1)?.type, "together:error");
  assert.equal(peerWs.sent.at(-1)?.code, 403);
  let active = (await hub.getActiveSession(CONV_DIRECT, USER_HOST)).session!;
  assert.equal(active.media.kind === "youtube" ? active.media.videoId : "", "dQw4w9WgXcQ");

  // Invalid media is rejected.
  await hub.handleSocketMessage(hostWs.socket, USER_HOST, {
    type: "together:media",
    sessionId: session.id,
    media: { kind: "youtube", videoId: "bad", title: "Nope", artist: "YT" },
  });
  assert.equal(hostWs.sent.at(-1)?.type, "together:error");
  assert.equal(hostWs.sent.at(-1)?.code, 400);

  // Host changes the track: resets to start, plays, bumps seq, broadcasts reason "media".
  const trackId = randomUUID();
  await hub.handleSocketMessage(hostWs.socket, USER_HOST, {
    type: "together:media",
    sessionId: session.id,
    media: { kind: "generated", trackId, title: "Blend song", artist: "Sophia Studio" },
  });
  active = (await hub.getActiveSession(CONV_DIRECT, USER_PEER)).session!;
  assert.equal(active.media.kind, "generated");
  assert.equal(active.media.kind === "generated" ? active.media.trackId : "", trackId);
  assert.equal(active.playback.positionMs, 0);
  assert.equal(active.playback.playing, true);
  assert.ok(active.playback.seq > seqBefore);
  const last = broadcasts.at(-1)!;
  assert.equal(last.event.type, "together:state");
  assert.equal(last.event.reason, "media");
  assert.ok(last.userIds.includes(USER_PEER));

  // Outsiders cannot change media.
  await assert.rejects(
    () => hub.changeMedia(session.id, USER_OUTSIDER, { kind: "youtube", videoId: "oHg5SJYRHA0", title: "X", artist: "YT" }),
    (err: unknown) => err instanceof ListenTogetherError && err.status === 403,
  );
});
