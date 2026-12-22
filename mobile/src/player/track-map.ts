import type { DeviceAudioTrack } from "../device-library";
import type { SavedSong } from "../music-model";
import type { SearchTrack } from "../studio-search-flow";
import type { PlayerTrack } from "./types";

export function trackFromSearch(track: SearchTrack): PlayerTrack {
  if (track.videoId) {
    return {
      id: `yt-${track.videoId}`,
      source: "youtube",
      title: track.title,
      artist: track.artist,
      artworkUrl: track.artworkUrl,
      videoId: track.videoId,
      durationMs: track.durationMs,
    };
  }
  return {
    id: `it-${track.id}`,
    source: "itunes",
    title: track.title,
    artist: track.artist,
    artworkUrl: track.artworkUrl,
    uri: track.previewUrl,
    previewUrl: track.previewUrl,
    durationMs: track.durationMs ?? 30000,
  };
}

export function trackFromSong(song: SavedSong): PlayerTrack | null {
  if (song.neuralUri) {
    return { id: song.id, source: "neural", title: song.title, artist: "ElevenLabs", uri: song.neuralUri, songId: song.id };
  }
  if (song.vocalUri) {
    return { id: song.id, source: "import", title: song.title, artist: "Studio take", uri: song.vocalUri, songId: song.id };
  }
  return null;
}

export function trackFromDevice(track: DeviceAudioTrack): PlayerTrack {
  return {
    id: `dev-${track.id}`,
    source: "device",
    title: track.title,
    artist: "On this phone",
    uri: track.uri,
    durationMs: track.durationMs,
  };
}

export function songIsDraft(song: SavedSong): boolean {
  return !song.neuralUri && !song.vocalUri;
}
