/**
 * Pure listening-history play counter, deduper, and offline batch queue.
 * No React Native imports so it can be unit tested directly in Vitest.
 */

import type { MusicSource, MusicSurface, PlayUploadEvent } from "./music-profile-api";

export const PLAY_MIN_MS = 30_000;
export const PLAY_SHORT_FLOOR_MS = 5_000;
export const DEDUPE_WINDOW_MS = 60_000;
export const MAX_OFFLINE_QUEUE = 200;
export const BATCH_UPLOAD_SIZE = 20;

export type TrackablePlayback = {
  source: MusicSource;
  surface: MusicSurface;
  trackKey?: string;
  videoId?: string | null;
  sharedTrackId?: string | null;
  title: string;
  artist: string;
  artworkUrl?: string | null;
  genre?: string | null;
  mood?: string | null;
  durationMs?: number | null;
};

export function canonicalTrackKey(track: TrackablePlayback): string {
  if (track.trackKey && track.trackKey.trim()) return track.trackKey.trim().slice(0, 180);
  if (track.source === "youtube" && track.videoId) return `yt:${track.videoId.trim()}`;
  if (track.source === "sophia" && track.sharedTrackId) return `sophia:${track.sharedTrackId.trim()}`;
  const t = track.title.trim().toLowerCase().replace(/\s+/g, " ");
  const a = track.artist.trim().toLowerCase().replace(/\s+/g, " ");
  return `${track.source}:${t}::${a}`.slice(0, 180);
}

export function playThresholdMs(durationMs?: number | null): number {
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    return Math.max(PLAY_SHORT_FLOOR_MS, Math.min(PLAY_MIN_MS, Math.round(durationMs * 0.5)));
  }
  return PLAY_MIN_MS;
}

export function shouldCountPlayback(playedMs: number, durationMs?: number | null): boolean {
  if (!Number.isFinite(playedMs) || playedMs < PLAY_SHORT_FLOOR_MS) return false;
  return playedMs >= playThresholdMs(durationMs);
}

export type QueueStorage = {
  load: () => Promise<PlayUploadEvent[]>;
  save: (events: PlayUploadEvent[]) => Promise<void>;
};

export type PlayUploader = (batch: PlayUploadEvent[]) => Promise<{ accepted: number; skipped: number; paused?: boolean }>;

type ActiveSession = {
  track: TrackablePlayback;
  trackKey: string;
  accumulatedMs: number;
  lastTickAt: number | null;
  playing: boolean;
  recorded: boolean;
};

export class ListeningHistoryEngine {
  private queue: PlayUploadEvent[] = [];
  private active: ActiveSession | null = null;
  private lastRecordedByKey = new Map<string, number>();
  private paused = false;
  private flushing = false;
  private hydrated = false;
  private seq = 0;

  constructor(
    private readonly deps: {
      storage?: QueueStorage;
      upload: PlayUploader;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  async hydrate(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    if (!this.deps.storage) return;
    try {
      const saved = await this.deps.storage.load();
      if (Array.isArray(saved) && saved.length > 0) {
        const seen = new Set(this.queue.map((e) => e.clientEventId));
        for (const item of saved) {
          if (item && typeof item.clientEventId === "string" && !seen.has(item.clientEventId)) {
            this.queue.push(item);
            seen.add(item.clientEventId);
          }
        }
        if (this.queue.length > MAX_OFFLINE_QUEUE) {
          this.queue = this.queue.slice(-MAX_OFFLINE_QUEUE);
        }
      }
    } catch {
      // ignore corrupt offline queue
    }
  }

  setHistoryPaused(paused: boolean): void {
    this.paused = paused;
    if (paused && this.active) {
      this.active.playing = false;
      this.active.lastTickAt = null;
    }
  }

  isHistoryPaused(): boolean {
    return this.paused;
  }

  pendingCount(): number {
    return this.queue.length;
  }

  /**
   * Called whenever playback state updates from Studio, chat cards, or Listen Together.
   */
  reportPlayback(track: TrackablePlayback | null, playing: boolean, durationMs?: number | null): PlayUploadEvent | null {
    const ts = this.now();

    if (!track || !track.title.trim()) {
      this.advanceActive(ts);
      if (this.active) {
        this.active.playing = false;
        this.active.lastTickAt = null;
      }
      return null;
    }

    const key = canonicalTrackKey(track);
    if (!this.active || this.active.trackKey !== key || this.active.track.surface !== track.surface) {
      this.advanceActive(ts);
      this.active = {
        track: { ...track, durationMs: durationMs ?? track.durationMs ?? null },
        trackKey: key,
        accumulatedMs: 0,
        lastTickAt: playing ? ts : null,
        playing,
        recorded: false,
      };
      return null;
    }

    // Same session: update duration if newly learned
    if (typeof durationMs === "number" && durationMs > 0) {
      this.active.track.durationMs = durationMs;
    }

    this.advanceActive(ts);
    this.active.playing = playing;
    this.active.lastTickAt = playing ? ts : null;

    return this.maybeRecordActive(ts);
  }

  /**
   * Periodic heartbeat while a track continues playing.
   */
  tick(): PlayUploadEvent | null {
    const ts = this.now();
    this.advanceActive(ts);
    return this.maybeRecordActive(ts);
  }

  private advanceActive(ts: number): void {
    if (!this.active || !this.active.playing || this.active.lastTickAt === null) return;
    const delta = ts - this.active.lastTickAt;
    // Clamp delta to ignore device sleep/clock jumps (> 60s single jump)
    if (delta > 0 && delta <= 60_000) {
      this.active.accumulatedMs += delta;
    }
    this.active.lastTickAt = ts;
  }

  private maybeRecordActive(ts: number): PlayUploadEvent | null {
    if (this.paused || !this.active || this.active.recorded) return null;
    const { track, trackKey, accumulatedMs } = this.active;
    if (!shouldCountPlayback(accumulatedMs, track.durationMs)) return null;

    const lastAt = this.lastRecordedByKey.get(trackKey);
    if (lastAt !== undefined && ts - lastAt < DEDUPE_WINDOW_MS) {
      this.active.recorded = true;
      return null;
    }

    this.active.recorded = true;
    this.lastRecordedByKey.set(trackKey, ts);

    this.seq += 1;
    const event: PlayUploadEvent = {
      clientEventId: `play_${ts}_${this.seq}_${Math.random().toString(36).slice(2, 8)}`,
      source: track.source,
      surface: track.surface,
      trackKey,
      videoId: track.videoId ?? null,
      sharedTrackId: track.sharedTrackId ?? null,
      title: track.title.trim().slice(0, 160),
      artist: (track.artist || "Unknown Artist").trim().slice(0, 120),
      artworkUrl: track.artworkUrl ?? null,
      genre: track.genre ?? null,
      mood: track.mood ?? null,
      durationMs: typeof track.durationMs === "number" && track.durationMs > 0 ? Math.round(track.durationMs) : null,
      playedMs: Math.round(accumulatedMs),
      playedAt: new Date(ts).toISOString(),
    };

    this.queue.push(event);
    if (this.queue.length > MAX_OFFLINE_QUEUE) {
      this.queue = this.queue.slice(-MAX_OFFLINE_QUEUE);
    }
    void this.persistQueue();
    return event;
  }

  private async persistQueue(): Promise<void> {
    if (!this.deps.storage) return;
    try {
      await this.deps.storage.save([...this.queue]);
    } catch {
      // ignore storage errors
    }
  }

  async flush(): Promise<{ uploaded: number; remaining: number }> {
    if (this.flushing || this.queue.length === 0) {
      return { uploaded: 0, remaining: this.queue.length };
    }
    this.flushing = true;
    let uploaded = 0;
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.slice(0, BATCH_UPLOAD_SIZE);
        const result = await this.deps.upload(batch);
        if (result.paused) {
          this.paused = true;
          this.queue = [];
          await this.persistQueue();
          break;
        }
        this.queue = this.queue.slice(batch.length);
        uploaded += batch.length;
        await this.persistQueue();
      }
    } catch {
      // Keep remaining events queued for next flush (offline resilience)
    } finally {
      this.flushing = false;
    }
    return { uploaded, remaining: this.queue.length };
  }

  async clearQueue(): Promise<void> {
    this.queue = [];
    this.lastRecordedByKey.clear();
    this.active = null;
    await this.persistQueue();
  }
}
