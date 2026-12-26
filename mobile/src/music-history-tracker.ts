/**
 * Runtime singleton connecting Studio, Chat Music Cards, and Listen Together
 * to the ListeningHistoryEngine (offline queue + batched uploads) and opt-in Now Playing.
 */

import { AppState } from "react-native";
import { File, Paths } from "expo-file-system";
import { musicProfileApi, type MusicProfileSettings, type PlayUploadEvent } from "./music-profile-api";
import { ListeningHistoryEngine, type TrackablePlayback } from "./music-history-core";

const QUEUE_FILE_NAME = "sophia-music-play-queue.json";
const HEARTBEAT_MS = 5_000;
const FLUSH_INTERVAL_MS = 15_000;
const NOW_PLAYING_THROTTLE_MS = 20_000;

function queueFile(): File {
  return new File(Paths.document, QUEUE_FILE_NAME);
}

async function loadOfflineQueue(): Promise<PlayUploadEvent[]> {
  try {
    const file = queueFile();
    if (!file.exists) return [];
    const text = await file.text();
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as PlayUploadEvent[]) : [];
  } catch {
    return [];
  }
}

async function saveOfflineQueue(events: PlayUploadEvent[]): Promise<void> {
  try {
    const file = queueFile();
    if (!file.exists) file.create({ overwrite: true, intermediates: true });
    file.write(JSON.stringify(events));
  } catch {
    // non-fatal
  }
}

const engine = new ListeningHistoryEngine({
  storage: {
    load: loadOfflineQueue,
    save: saveOfflineQueue,
  },
  upload: (batch) => musicProfileApi.uploadPlays(batch),
});

let started = false;
let shareNowPlaying = false;
let lastNowPlayingKey = "";
let lastNowPlayingSentAt = 0;

export function syncMusicPrivacySettings(settings: Pick<MusicProfileSettings, "historyPaused" | "shareNowPlaying">): void {
  engine.setHistoryPaused(settings.historyPaused);
  shareNowPlaying = settings.shareNowPlaying && !settings.historyPaused;
}

export function startMusicHistoryTracker(): void {
  if (started) return;
  started = true;

  void engine.hydrate().then(() => engine.flush());
  void musicProfileApi
    .getSettings()
    .then(({ settings }) => syncMusicPrivacySettings(settings))
    .catch(() => undefined);

  setInterval(() => {
    const recorded = engine.tick();
    if (recorded && engine.pendingCount() >= 5) {
      void engine.flush();
    }
  }, HEARTBEAT_MS);

  setInterval(() => {
    if (engine.pendingCount() > 0) {
      void engine.flush();
    }
  }, FLUSH_INTERVAL_MS);

  AppState.addEventListener("change", (nextState) => {
    if (nextState === "background" || nextState === "inactive" || nextState === "active") {
      void engine.flush();
    }
  });
}

export function reportMusicPlayback(
  track: TrackablePlayback | null,
  playing: boolean,
  durationMs?: number | null,
): void {
  if (!started) startMusicHistoryTracker();
  const recorded = engine.reportPlayback(track, playing, durationMs);
  if (recorded && engine.pendingCount() >= 5) {
    void engine.flush();
  }

  // Opt-in live Now Playing sync
  if (!shareNowPlaying) return;
  const now = Date.now();
  if (!playing || !track) {
    if (lastNowPlayingKey !== "") {
      lastNowPlayingKey = "";
      lastNowPlayingSentAt = now;
      void musicProfileApi.updateNowPlaying({ playing: false }).catch(() => undefined);
    }
    return;
  }

  const key = `${track.source}:${track.videoId ?? track.title}:${track.artist}`;
  if (key !== lastNowPlayingKey || now - lastNowPlayingSentAt >= NOW_PLAYING_THROTTLE_MS) {
    lastNowPlayingKey = key;
    lastNowPlayingSentAt = now;
    void musicProfileApi
      .updateNowPlaying({
        playing: true,
        source: track.source,
        videoId: track.videoId ?? null,
        title: track.title,
        artist: track.artist,
        artworkUrl: track.artworkUrl ?? null,
      })
      .catch(() => undefined);
  }
}

export async function clearLocalMusicQueue(): Promise<void> {
  await engine.clearQueue();
}

export async function flushMusicHistoryNow(): Promise<void> {
  await engine.flush();
}
