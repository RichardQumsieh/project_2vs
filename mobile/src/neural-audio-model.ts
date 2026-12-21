/** Pure neural-master transport, mix, and A/B helpers. No native audio. */

import type { TrackId, TrackMix } from "./music-model";

export type NeuralEngine = "studio" | "neural";
export type AbSide = "neural" | "studio";

export type NeuralTransportState = {
  loaded: boolean;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  loop: boolean;
  volume: number;
  uri: string | null;
  trackId: string | null;
};

export type StemMixInput = {
  mixer: Record<TrackId, TrackMix>;
  hasImport: boolean;
  hasVocal: boolean;
};

export function emptyTransport(): NeuralTransportState {
  return { loaded: false, isPlaying: false, positionMs: 0, durationMs: 0, loop: false, volume: 1, uri: null, trackId: null };
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

export function clampSeekMs(positionMs: number, durationMs: number): number {
  const duration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  const position = Number.isFinite(positionMs) ? positionMs : 0;
  if (duration <= 0) return 0;
  return Math.max(0, Math.min(duration, position));
}

export function formatTimecode(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function loadTransport(state: NeuralTransportState, input: { uri: string; trackId: string; durationMs: number }): NeuralTransportState {
  return {
    ...state,
    loaded: true,
    isPlaying: false,
    positionMs: 0,
    durationMs: Math.max(0, input.durationMs),
    uri: input.uri,
    trackId: input.trackId,
  };
}

export function playTransport(state: NeuralTransportState): NeuralTransportState {
  if (!state.loaded) return state;
  return { ...state, isPlaying: true };
}

export function pauseTransport(state: NeuralTransportState): NeuralTransportState {
  return { ...state, isPlaying: false };
}

export function seekTransport(state: NeuralTransportState, positionMs: number): NeuralTransportState {
  return { ...state, positionMs: clampSeekMs(positionMs, state.durationMs) };
}

export function tickTransport(state: NeuralTransportState, deltaMs: number): NeuralTransportState {
  if (!state.isPlaying) return state;
  const next = state.positionMs + Math.max(0, deltaMs);
  if (next < state.durationMs) return { ...state, positionMs: next };
  if (state.loop) return { ...state, positionMs: 0, isPlaying: true };
  return { ...state, positionMs: state.durationMs, isPlaying: false };
}

export function setTransportLoop(state: NeuralTransportState, loop: boolean): NeuralTransportState {
  return { ...state, loop };
}

export function setTransportVolume(state: NeuralTransportState, volume: number): NeuralTransportState {
  return { ...state, volume: clampVolume(volume) };
}

export function synthShouldMute(engine: NeuralEngine, neuralPlaying: boolean): boolean {
  return engine === "neural" && neuralPlaying;
}

export function abEngine(side: AbSide, hasNeural: boolean): NeuralEngine {
  if (!hasNeural) return "studio";
  return side === "neural" ? "neural" : "studio";
}

function trackGain(row: TrackMix | undefined, anySolo: boolean): number {
  if (!row) return 0;
  if (row.mute) return 0;
  if (anySolo && !row.solo) return 0;
  return clampVolume(row.volume);
}

export function stemMixGains(input: StemMixInput): { master: number; import: number; vocal: number } {
  const rows = Object.values(input.mixer);
  const anySolo = rows.some((row) => row.solo);
  const master = trackGain(input.mixer.master, false);
  return {
    master,
    import: input.hasImport ? trackGain(input.mixer.import, anySolo) * master : 0,
    vocal: input.hasVocal ? trackGain(input.mixer.voice, anySolo) * master : 0,
  };
}

export function neuralTrackFileName(trackId: string): string {
  const safe = trackId.replace(/[^\w.-]+/g, "_").slice(0, 48) || "master";
  return `${safe}.mp3`;
}

export function waveformBars(seed: string, count = 36): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return Array.from({ length: count }, (_, index) => {
    hash = Math.imul(hash ^ (index + 1), 16777619);
    return 0.22 + ((hash >>> 0) % 78) / 100;
  });
}

export function persistNeuralSongFields(input: { neuralUri?: string | null; engine?: NeuralEngine | null; modelId?: string | null }) {
  return {
    neuralUri: input.neuralUri ?? null,
    engine: input.engine ?? (input.neuralUri ? "neural" : "studio"),
    modelId: input.modelId ?? null,
  };
}
