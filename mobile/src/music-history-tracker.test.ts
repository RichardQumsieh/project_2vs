import { describe, expect, it } from "vitest";
import {
  ListeningHistoryEngine,
  canonicalTrackKey,
  shouldCountPlayback,
  type TrackablePlayback,
} from "./music-history-core";
import type { PlayUploadEvent } from "./music-profile-api";

describe("music-history-core", () => {
  it("counts plays after 30s or 50% of shorter tracks (5s floor)", () => {
    expect(shouldCountPlayback(29_999, 200_000)).toBe(false);
    expect(shouldCountPlayback(30_000, 200_000)).toBe(true);
    expect(shouldCountPlayback(9_999, 20_000)).toBe(false);
    expect(shouldCountPlayback(10_000, 20_000)).toBe(true);
    expect(shouldCountPlayback(4_500, 8_000)).toBe(false);
    expect(shouldCountPlayback(5_000, 8_000)).toBe(true);
  });

  it("accumulates playback across pause/resume and records once per session", () => {
    let now = 1_000_000;
    const uploaded: PlayUploadEvent[] = [];
    const engine = new ListeningHistoryEngine({
      now: () => now,
      upload: async (batch) => {
        uploaded.push(...batch);
        return { accepted: batch.length, skipped: 0 };
      },
    });

    const track: TrackablePlayback = {
      source: "youtube",
      surface: "studio",
      videoId: "vid123",
      title: "Midnight Worship",
      artist: "Sophia",
      durationMs: 180_000,
    };

    expect(engine.reportPlayback(track, true)).toBeNull();
    now += 15_000;
    expect(engine.tick()).toBeNull();

    // Pause for 20s (should NOT count toward playedMs)
    expect(engine.reportPlayback(track, false)).toBeNull();
    now += 20_000;
    expect(engine.tick()).toBeNull();

    // Resume for 16s -> total 31s -> recorded!
    expect(engine.reportPlayback(track, true)).toBeNull();
    now += 16_000;
    const recorded = engine.tick();
    expect(recorded).not.toBeNull();
    expect(recorded?.trackKey).toBe(canonicalTrackKey(track));
    expect(recorded?.playedMs).toBe(31_000);
    expect(engine.pendingCount()).toBe(1);

    // Further ticks in same session do not double-record
    now += 35_000;
    expect(engine.tick()).toBeNull();
    expect(engine.pendingCount()).toBe(1);
  });

  it("deduplicates same track within 60s and respects historyPaused", () => {
    let now = 2_000_000;
    const engine = new ListeningHistoryEngine({
      now: () => now,
      upload: async (batch) => ({ accepted: batch.length, skipped: 0 }),
    });

    const track: TrackablePlayback = {
      source: "sophia",
      surface: "chat_card",
      sharedTrackId: "trk-9",
      title: "Dawn Light",
      artist: "Sophia Studio",
      durationMs: 20_000, // 50% = 10s
    };

    engine.reportPlayback(track, true);
    now += 11_000;
    expect(engine.tick()).not.toBeNull();
    expect(engine.pendingCount()).toBe(1);

    // Switch away and back within 60s -> deduped
    engine.reportPlayback(null, false);
    now += 5_000;
    engine.reportPlayback(track, true);
    now += 11_000;
    expect(engine.tick()).toBeNull();
    expect(engine.pendingCount()).toBe(1);

    // Pausing history stops all recording
    engine.setHistoryPaused(true);
    now += 120_000;
    engine.reportPlayback({ ...track, sharedTrackId: "trk-10", title: "Another" }, true);
    now += 15_000;
    expect(engine.tick()).toBeNull();
    expect(engine.pendingCount()).toBe(1);
  });

  it("retains offline queue on network failure and flushes when back online", async () => {
    let now = 3_000_000;
    let persisted: PlayUploadEvent[] = [];
    let online = false;
    const received: PlayUploadEvent[] = [];

    const engine = new ListeningHistoryEngine({
      now: () => now,
      storage: {
        load: async () => persisted,
        save: async (items) => {
          persisted = items;
        },
      },
      upload: async (batch) => {
        if (!online) throw new Error("Offline");
        received.push(...batch);
        return { accepted: batch.length, skipped: 0 };
      },
    });

    engine.reportPlayback(
      {
        source: "youtube",
        surface: "listen_together",
        videoId: "abc",
        title: "Together Track",
        artist: "Band",
        durationMs: 120_000,
      },
      true,
    );
    now += 32_000;
    expect(engine.tick()).not.toBeNull();

    // Flush while offline keeps item queued
    const resOffline = await engine.flush();
    expect(resOffline.uploaded).toBe(0);
    expect(resOffline.remaining).toBe(1);
    expect(persisted.length).toBe(1);

    // Back online -> flushes and clears storage
    online = true;
    const resOnline = await engine.flush();
    expect(resOnline.uploaded).toBe(1);
    expect(resOnline.remaining).toBe(0);
    expect(received.length).toBe(1);
    expect(persisted.length).toBe(0);
  });
});
