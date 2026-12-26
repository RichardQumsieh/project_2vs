import { describe, expect, it } from "vitest";
import {
  canControlTogetherSession,
  computeClockSample,
  computeExpectedPositionMs,
  estimateServerClockOffsetMs,
  extractYoutubeVideoId,
  formatPublishedAge,
  planSyncCorrection,
  shouldSendYoutubeHeartbeat,
  studioSongMatchesQuery,
  type TogetherSession,
} from "./listen-together-sync";
import {
  encodeTogetherPayload,
  parseTogetherPayload,
  togetherPreviewText,
} from "../../frontend/lib/together-payload";

describe("listen-together sync math", () => {
  it("extracts YouTube video IDs from raw IDs and all standard URL formats", () => {
    expect(extractYoutubeVideoId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=abc")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId("https://youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId("https://music.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId("not a url")).toBeNull();
  });

  it("estimates server clock offset while rejecting high-RTT network spikes", () => {
    // True offset = +2000ms (server is 2s ahead of client clock)
    const s1 = computeClockSample(1000, 1080, 3040); // rtt 80ms, offset +2000
    const s2 = computeClockSample(2000, 2060, 4030); // rtt 60ms, offset +2000
    const spike = computeClockSample(3000, 4800, 5100); // rtt 1800ms, skewed offset +1200
    const s3 = computeClockSample(5000, 5100, 7060); // rtt 100ms, offset +2010

    const offset = estimateServerClockOffsetMs([s1, s2, spike, s3]);
    expect(offset).toBeGreaterThanOrEqual(1995);
    expect(offset).toBeLessThanOrEqual(2015);
  });

  it("computes host-authoritative expected position while playing and paused", () => {
    const playing = computeExpectedPositionMs(
      { playing: true, positionMs: 10_000, anchorServerMs: 100_000, playbackRate: 1 },
      103_500,
      60_000,
    );
    expect(playing).toBe(13_500);

    const clamped = computeExpectedPositionMs(
      { playing: true, positionMs: 55_000, anchorServerMs: 100_000, playbackRate: 1 },
      115_000,
      60_000,
    );
    expect(clamped).toBe(60_000);

    const paused = computeExpectedPositionMs(
      { playing: false, positionMs: 22_000, anchorServerMs: 100_000, playbackRate: 1 },
      150_000,
      60_000,
    );
    expect(paused).toBe(22_000);
  });

  it("holds during local buffering, nudges gentle drift, and seeks only when > 1.5s off", () => {
    // Buffering -> hold
    const buf = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: true,
      localBuffering: true,
      expectedPositionMs: 14_000,
      targetPlaying: true,
      lastSeekAtMs: 0,
      nowMs: 10_000,
      supportsRateNudge: true,
    });
    expect(buf.action).toBe("hold");

    // Within 250ms deadband -> none
    const dead = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: true,
      localBuffering: false,
      expectedPositionMs: 10_180,
      targetPlaying: true,
      lastSeekAtMs: 0,
      nowMs: 10_000,
      supportsRateNudge: true,
    });
    expect(dead.action).toBe("none");
    expect(dead.playbackRate).toBe(1);

    // Gentle drift (+800ms behind) -> smooth rate nudge up (no jarring seek)
    const nudge = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: true,
      localBuffering: false,
      expectedPositionMs: 10_800,
      targetPlaying: true,
      lastSeekAtMs: 0,
      nowMs: 10_000,
      supportsRateNudge: true,
    });
    expect(nudge.action).toBe("nudge");
    expect(nudge.playbackRate).toBeGreaterThan(1);
    expect(nudge.playbackRate).toBeLessThanOrEqual(1.06);

    // Large drift (>1.5s behind) -> clean seek
    const seek = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: true,
      localBuffering: false,
      expectedPositionMs: 12_200,
      targetPlaying: true,
      lastSeekAtMs: 0,
      nowMs: 10_000,
      supportsRateNudge: true,
    });
    expect(seek.action).toBe("seek");
    expect(seek.seekToMs).toBe(12_200);

    // Seek cooldown prevents back-to-back seek loops
    const cooled = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: true,
      localBuffering: false,
      expectedPositionMs: 12_200,
      targetPlaying: true,
      lastSeekAtMs: 9_000,
      nowMs: 10_000,
      supportsRateNudge: true,
    });
    expect(cooled.action).toBe("nudge");
  });

  it("enforces host-only vs everyone playback control permissions", () => {
    const base: TogetherSession = {
      id: "s1",
      conversationId: "c1",
      hostUserId: "host",
      controlMode: "host-only",
      media: { kind: "youtube", videoId: "dQw4w9WgXcQ", title: "Song", artist: "YT" },
      playback: { playing: true, positionMs: 0, anchorServerMs: 0, playbackRate: 1, seq: 1, updatedBy: "host" },
      participants: [
        { userId: "host", joinedAt: 1, buffering: false, lastSeenAt: 1 },
        { userId: "peer", joinedAt: 2, buffering: false, lastSeenAt: 2 },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    expect(canControlTogetherSession(base, "host")).toBe(true);
    expect(canControlTogetherSession(base, "peer")).toBe(false);
    expect(canControlTogetherSession({ ...base, controlMode: "everyone" }, "peer")).toBe(true);
    expect(canControlTogetherSession({ ...base, controlMode: "everyone" }, "outsider")).toBe(false);
  });

  it("round-trips PM1TOG chat session card payload", () => {
    const encoded = encodeTogetherPayload({
      sessionId: "sess-1",
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      title: "Midnight Rain",
      artist: "Channel",
      hostName: "Richard",
    });
    const parsed = parseTogetherPayload(encoded);
    expect(parsed).not.toBeNull();
    expect(parsed?.sessionId).toBe("sess-1");
    expect(parsed?.title).toBe("Midnight Rain");
    expect(togetherPreviewText(parsed!)).toContain("Midnight Rain");
  });
});

describe("listen-together YouTube heartbeat guard", () => {
  const base = {
    reportedPlaying: true,
    playerState: 1 as number | null,
    positionMs: 30_000,
    lastHeartbeatPositionMs: 27_500 as number | null,
    expectedPositionMs: 30_000,
  };

  it("sends while the player is really playing and advancing", () => {
    expect(shouldSendYoutubeHeartbeat(base)).toBe(true);
    expect(shouldSendYoutubeHeartbeat({ ...base, playerState: null })).toBe(true);
  });

  it("holds heartbeats while buffering, paused, cued or unstarted", () => {
    for (const state of [3, 2, 5, -1, 0]) {
      expect(shouldSendYoutubeHeartbeat({ ...base, playerState: state })).toBe(false);
    }
    expect(shouldSendYoutubeHeartbeat({ ...base, reportedPlaying: false })).toBe(false);
  });

  it("ignores a zero position or a backward jump that nobody asked for", () => {
    expect(shouldSendYoutubeHeartbeat({ ...base, positionMs: 0, expectedPositionMs: 30_000 })).toBe(false);
    expect(shouldSendYoutubeHeartbeat({ ...base, positionMs: 0, expectedPositionMs: 500 })).toBe(true);
    expect(
      shouldSendYoutubeHeartbeat({ ...base, positionMs: 5_000, lastHeartbeatPositionMs: 27_500, expectedPositionMs: 30_000 }),
    ).toBe(false);
  });

  it("does not seek on every tick when play state mismatches", () => {
    const plan = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: false,
      localBuffering: false,
      expectedPositionMs: 20_000,
      targetPlaying: true,
      lastSeekAtMs: 9_500,
      nowMs: 10_000,
      supportsRateNudge: false,
    });
    expect(plan.action).toBe("play");
    expect(plan.seekToMs).toBeUndefined();
  });
});

describe("listen-together picker helpers", () => {
  const song = { title: "Café Nights", arrangement: { title: "Cafe Nights", genre: "lofi", mood: "calm" } };

  it("filters Studio songs case- and accent-insensitively across title, genre and mood", () => {
    expect(studioSongMatchesQuery(song, "")).toBe(true);
    expect(studioSongMatchesQuery(song, "cafe")).toBe(true);
    expect(studioSongMatchesQuery(song, "LOFI calm")).toBe(true);
    expect(studioSongMatchesQuery(song, "rock")).toBe(false);
    expect(studioSongMatchesQuery({ title: "أغنية" }, "أغنية")).toBe(true);
  });

  it("formats upload age so fresh uploads are visible", () => {
    const now = Date.parse("2026-12-26T12:00:00Z");
    expect(formatPublishedAge("2026-12-26T11:59:40Z", now)).toBe("Just now");
    expect(formatPublishedAge("2026-12-26T09:00:00Z", now)).toBe("3 hours ago");
    expect(formatPublishedAge("2026-12-25T10:00:00Z", now)).toBe("1 day ago");
    expect(formatPublishedAge("2026-12-26T09:00:00Z", now, "ar")).toBe("قبل 3 ساعات");
    expect(formatPublishedAge("", now)).toBeNull();
    expect(formatPublishedAge("not a date", now)).toBeNull();
  });
});
