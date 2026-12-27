import { describe, expect, it } from "vitest";
import {
  classifyYoutubeError,
  createYoutubeSeekState,
  isFatalYoutubeError,
  planStallRecovery,
  planYoutubeSeek,
  settleYoutubeSeek,
  shouldIgnoreStaleTickAfterSeek,
  STALL_GIVE_UP_MS,
  STALL_LOAD_IN_PLACE_MS,
  STALL_NUDGE_MS,
  STALL_RELOAD_WEBVIEW_MS,
  YOUTUBE_SEEK_DEBOUNCE_MS,
  YOUTUBE_SEEK_GRACE_MS,
} from "./youtube-state";
import {
  planSyncCorrection,
  shouldSkipFollowerSync,
  TOGETHER_ECHO_GRACE_MS,
} from "../listen-together-sync";

describe("YouTube error classification", () => {
  it("marks only 2, 100, 101, 150, 152, 153 as fatal and treats 5/transient as recoverable", () => {
    for (const code of [2, 100, 101, 150, 152, 153]) {
      expect(isFatalYoutubeError(code)).toBe(true);
    }
    expect(isFatalYoutubeError(5)).toBe(false);
    expect(isFatalYoutubeError(999)).toBe(false);
    expect(classifyYoutubeError(5)).toBe("transient");
    expect(classifyYoutubeError(101)).toBe("embed_blocked");
    expect(classifyYoutubeError(150)).toBe("embed_blocked");
    expect(classifyYoutubeError(100)).toBe("not_found");
  });
});

describe("YouTube authoritative seek state machine", () => {
  it("handles long-offset seeks (40:51 = 2451s) and repeated seeks cleanly", () => {
    let state = createYoutubeSeekState();

    // First seek to 40:51 (2451s) while playing
    const p1 = planYoutubeSeek(state, {
      targetSec: 2451,
      playerState: 1,
      nowMs: 10_000,
      explicitUserSeek: true,
    });
    expect(p1.action).toBe("seek");
    expect(p1.targetSec).toBe(2451);
    state = p1.nextState;

    // Stale tick at 12s while buffering is ignored for the full 7.5s grace window
    expect(shouldIgnoreStaleTickAfterSeek(12, state.inFlightTargetSec, 13_000, state.graceUntilMs)).toBe(true);
    state = settleYoutubeSeek(state, { tickSec: 12, playerState: 3, nowMs: 13_000 });
    expect(state.inFlightTargetSec).toBe(2451);

    // Once PLAYING (1) lands near 2451s, seek settles
    state = settleYoutubeSeek(state, { tickSec: 2451.4, playerState: 1, nowMs: 14_200 });
    expect(state.inFlightTargetSec).toBeNull();

    // Second seek to 20:00 (1200s) works immediately
    const p2 = planYoutubeSeek(state, {
      targetSec: 1200,
      playerState: 1,
      nowMs: 16_000,
      explicitUserSeek: true,
    });
    expect(p2.action).toBe("seek");
    expect(p2.targetSec).toBe(1200);
    state = settleYoutubeSeek(p2.nextState, { tickSec: 1200.2, playerState: 1, nowMs: 17_500 });
    expect(state.inFlightTargetSec).toBeNull();

    // Third seek to 50:00 (3000s) works cleanly
    const p3 = planYoutubeSeek(state, {
      targetSec: 3000,
      playerState: 1,
      nowMs: 19_000,
      explicitUserSeek: true,
    });
    expect(p3.action).toBe("seek");
    expect(p3.targetSec).toBe(3000);
  });

  it("ignores duplicate seeks to the same region while a seek is in flight", () => {
    const p1 = planYoutubeSeek(createYoutubeSeekState(), {
      targetSec: 2451,
      playerState: 1,
      nowMs: 10_000,
      explicitUserSeek: true,
    });
    const dup = planYoutubeSeek(p1.nextState, {
      targetSec: 2452.5,
      playerState: 3,
      nowMs: 11_000,
      explicitUserSeek: true,
    });
    expect(dup.action).toBe("ignore");
  });

  it("never lets a non-explicit sync seek interrupt BUFFERING (3) or an in-flight seek", () => {
    const state = createYoutubeSeekState();
    const whileBuffering = planYoutubeSeek(state, {
      targetSec: 600,
      playerState: 3,
      nowMs: 10_000,
      explicitUserSeek: false,
    });
    expect(whileBuffering.action).toBe("ignore");

    const explicit = planYoutubeSeek(state, {
      targetSec: 2451,
      playerState: 1,
      nowMs: 10_000,
      explicitUserSeek: true,
    });
    const syncDuringFlight = planYoutubeSeek(explicit.nextState, {
      targetSec: 2400,
      playerState: 1,
      nowMs: 11_000,
      explicitUserSeek: false,
    });
    expect(syncDuringFlight.action).toBe("ignore");
  });

  it("debounces rapid consecutive explicit seeks to different targets", () => {
    const p1 = planYoutubeSeek(createYoutubeSeekState(), {
      targetSec: 500,
      playerState: 1,
      nowMs: 10_000,
      explicitUserSeek: true,
    });
    expect(p1.action).toBe("seek");

    const rapid = planYoutubeSeek(p1.nextState, {
      targetSec: 1800,
      playerState: 3,
      nowMs: 10_000 + Math.floor(YOUTUBE_SEEK_DEBOUNCE_MS / 2),
      explicitUserSeek: true,
    });
    expect(rapid.action).toBe("debounce");
    expect(rapid.targetSec).toBe(1800);
    expect(rapid.nextState.graceUntilMs).toBeGreaterThanOrEqual(10_000 + YOUTUBE_SEEK_GRACE_MS);
  });
});

describe("YouTube stall recovery ladder", () => {
  it("escalates wait -> nudge -> load_in_place -> reload_webview -> give_up using the seek target", () => {
    const base = {
      desiredPlaying: true,
      playerState: 3 as number | null,
      currentTimeSec: 12,
      seekTargetSec: 2451 as number | null,
      lastProgressAtMs: 10_000,
      lastProgressTimeSec: 12,
    };

    // Before threshold: wait (never fatal on buffering)
    const wait = planStallRecovery({ ...base, recoveryStage: 0, lastRecoveryAtMs: 0, nowMs: 10_000 + STALL_NUDGE_MS - 100 });
    expect(wait.action).toBe("none");
    expect(wait.nextStage).toBe(0);

    // Stage 1: nudge seek at 2451s
    const s1At = 10_000 + STALL_NUDGE_MS;
    const s1 = planStallRecovery({ ...base, recoveryStage: 0, lastRecoveryAtMs: 0, nowMs: s1At });
    expect(s1.action).toBe("nudge");
    expect(s1.nextStage).toBe(1);
    expect(s1.targetSec).toBe(2451);

    // Stage 2: in-place loadVideoById at 2451s
    const s2At = s1At + STALL_LOAD_IN_PLACE_MS;
    const s2 = planStallRecovery({ ...base, recoveryStage: 1, lastRecoveryAtMs: s1At, nowMs: s2At });
    expect(s2.action).toBe("load_in_place");
    expect(s2.nextStage).toBe(2);
    expect(s2.targetSec).toBe(2451);

    // Stage 3: reload WebView with ?start=2451
    const s3At = s2At + STALL_RELOAD_WEBVIEW_MS;
    const s3 = planStallRecovery({ ...base, recoveryStage: 2, lastRecoveryAtMs: s2At, nowMs: s3At });
    expect(s3.action).toBe("reload_webview");
    expect(s3.nextStage).toBe(3);
    expect(s3.targetSec).toBe(2451);

    // Stage 4: give up and show recoverable error with Try again / Open in YouTube
    const s4At = s3At + STALL_GIVE_UP_MS;
    const s4 = planStallRecovery({ ...base, recoveryStage: 3, lastRecoveryAtMs: s3At, nowMs: s4At });
    expect(s4.action).toBe("give_up");
    expect(s4.nextStage).toBe(4);
  });

  it("resets immediately when playback resumes and time advances", () => {
    const healthy = planStallRecovery({
      desiredPlaying: true,
      playerState: 1,
      currentTimeSec: 2452.1,
      seekTargetSec: null,
      lastProgressAtMs: 10_000,
      lastProgressTimeSec: 2451.0,
      recoveryStage: 2,
      lastRecoveryAtMs: 22_000,
      nowMs: 25_000,
    });
    expect(healthy.action).toBe("none");
    expect(healthy.nextStage).toBe(0);
    expect(healthy.resetProgress).toBe(true);
  });

  it("does nothing when paused or desiredPlaying is false", () => {
    const paused = planStallRecovery({
      desiredPlaying: false,
      playerState: 2,
      currentTimeSec: 120,
      seekTargetSec: null,
      lastProgressAtMs: 0,
      lastProgressTimeSec: 120,
      recoveryStage: 1,
      lastRecoveryAtMs: 5000,
      nowMs: 90_000,
    });
    expect(paused.action).toBe("none");
    expect(paused.nextStage).toBe(0);
  });
});

describe("Listen Together playerState guard and echo suppression", () => {
  it("holds drift correction when YouTube playerState is not PLAYING (1)", () => {
    for (const st of [-1, 3, 5]) {
      const plan = planSyncCorrection({
        localPositionMs: 10_000,
        localPlaying: true,
        localBuffering: false,
        expectedPositionMs: 20_000,
        targetPlaying: true,
        lastSeekAtMs: 0,
        nowMs: 50_000,
        supportsRateNudge: true,
        playerState: st,
      });
      expect(plan.action).toBe("hold");
    }

    // When PLAYING (1), small drift nudges playbackRate instead of seeking
    const nudge = planSyncCorrection({
      localPositionMs: 10_000,
      localPlaying: true,
      localBuffering: false,
      expectedPositionMs: 10_800,
      targetPlaying: true,
      lastSeekAtMs: 0,
      nowMs: 50_000,
      supportsRateNudge: true,
      playerState: 1,
    });
    expect(nudge.action).toBe("nudge");
    expect(nudge.playbackRate).toBeGreaterThan(1);
  });

  it("skips follower sync for host authority and for own control echoes in everyone mode", () => {
    // Host is always authoritative for own updates
    expect(
      shouldSkipFollowerSync({
        hostUserId: "u1",
        selfUserId: "u1",
        updatedBy: "u1",
        lastLocalControlAtMs: 0,
        nowMs: 99_000,
      }),
    ).toBe(true);

    // Non-host in everyone mode ignores own echo within grace window
    expect(
      shouldSkipFollowerSync({
        hostUserId: "u1",
        selfUserId: "u2",
        updatedBy: "u2",
        lastLocalControlAtMs: 10_000,
        nowMs: 10_000 + TOGETHER_ECHO_GRACE_MS - 500,
      }),
    ).toBe(true);

    // After grace window or when another user updates, follower sync resumes
    expect(
      shouldSkipFollowerSync({
        hostUserId: "u1",
        selfUserId: "u2",
        updatedBy: "u2",
        lastLocalControlAtMs: 10_000,
        nowMs: 10_000 + TOGETHER_ECHO_GRACE_MS + 100,
      }),
    ).toBe(false);
    expect(
      shouldSkipFollowerSync({
        hostUserId: "u1",
        selfUserId: "u2",
        updatedBy: "u1",
        lastLocalControlAtMs: 10_000,
        nowMs: 10_200,
      }),
    ).toBe(false);
  });
});
