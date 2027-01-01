/**
 * Sophia's cloud voice on the phone: neural speech from POST /voice/tts, played with expo-audio.
 * When the server can't produce audio, the reply stays silent and is shown as text, unless the person
 * turned on the accessibility setting that reads it with the on-device voice.
 */
import { createAudioPlayer, getRecordingPermissionsAsync, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { EncodingType, cacheDirectory, deleteAsync, writeAsStringAsync } from "expo-file-system/legacy";
import { ApiError, api } from "./api";
import { boundarySchedule, levelFromFrames, splitForSpeech, voiceCacheKey, type BoundaryCue, type SpeechChunk } from "./cloud-voice";
import type { SpeakRequest, SpeechEngine } from "./sophia-voice";
import type { VoicePersona } from "./voice-select";
import { deviceVoiceFallbackEnabled, loadDeviceVoiceFallback } from "./voice-fallback-pref";

/** Playback must start within this time; cloud clips can take a few seconds to buffer on slow links. */
export const PLAYBACK_START_TIMEOUT_MS = 11_000;
/** After this many failed replies in a row, pause cloud attempts briefly. */
export const FAILURES_BEFORE_COOLDOWN = 3;
export const COOLDOWN_MS = 60_000;
const RETRY_DELAY_MS = 350;

type UnavailableListener = () => void;
const unavailableListeners = new Set<UnavailableListener>();

/** Notified when a reply could not be spoken by Sophia's cloud voice (so the UI can show a small note). */
export function subscribeVoiceUnavailable(listener: UnavailableListener): () => void {
  unavailableListeners.add(listener);
  return () => {
    unavailableListeners.delete(listener);
  };
}

function notifyUnavailable() {
  for (const listener of unavailableListeners) listener();
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Errors worth one quick retry: network drops, timeouts, and a busy voice service. Not auth or bad requests. */
export function isRetryableVoiceError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true; // network failure or empty audio
  if (error.status === 0 || error.status === 408 || error.status >= 500) return true;
  if (error.status === 429) return error.code !== "tts_daily_limit";
  return false;
}

/** "Unavailable" means the cloud voice can't work at all for now, not that it is momentarily busy. */
export function isVoiceUnavailableError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === "tts_busy") return false;
  return error.status === 404 || error.code === "route_missing" || error.code === "tts_unavailable" || error.code === "tts_daily_limit";
}

type Clip = { uri: string; chars?: string[]; times?: number[]; duration?: number };

const CLIENT_CACHE = 40;
const clips = new Map<string, Clip>();
let audioModeSet = false;
let samplingAllowed: boolean | null = null;

function remember(key: string, clip: Clip) {
  clips.set(key, clip);
  while (clips.size > CLIENT_CACHE) {
    const [oldest, entry] = clips.entries().next().value as [string, Clip];
    clips.delete(oldest);
    void deleteAsync(entry.uri, { idempotent: true }).catch(() => undefined);
  }
}

async function fetchClip(text: string, persona: VoicePersona, emotion: string | undefined): Promise<Clip> {
  const key = voiceCacheKey(text, persona, emotion);
  const hit = clips.get(key);
  if (hit) return hit;
  const result = await api.voiceTts({ text, persona: persona === "feminine" ? "feminine" : "masculine", ...(emotion ? { emotion } : {}) });
  if (!result?.audio) throw new Error("empty voice");
  const uri = (cacheDirectory ?? "") + "sophia-voice-" + key + ".mp3";
  await writeAsStringAsync(uri, result.audio, { encoding: EncodingType.Base64 });
  const clip: Clip = { uri, chars: result.chars, times: result.times, duration: result.duration };
  remember(key, clip);
  return clip;
}

export function createCloudSpeechEngine(options: { fallback: SpeechEngine; persona?: VoicePersona }): SpeechEngine {
  const persona = options.persona ?? "masculine";
  const fallback = options.fallback;
  let token = 0;
  let player: AudioPlayer | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let disabledUntil = 0;
  let consecutiveFailures = 0;
  let active: SpeakRequest | null = null;
  void loadDeviceVoiceFallback();

  const release = () => {
    if (watchdog) clearTimeout(watchdog);
    watchdog = null;
    const current = player;
    player = null;
    if (current) {
      try { current.pause(); } catch { /* already gone */ }
      try { current.remove(); } catch { /* already gone */ }
    }
  };

  return {
    id: "cloud",
    reportsBoundaries: true,
    speak(request) {
      release();
      fallback.stop();
      const mine = ++token;
      active = request;
      const live = () => mine === token;
      if (Date.now() < disabledUntil) {
        unavailableFrom(request, 0, null);
        return;
      }
      const chunks = splitForSpeech(request.text);
      if (!chunks.length) {
        request.onDone?.();
        return;
      }
      const pending = new Map<number, Promise<Clip>>();
      const get = (index: number) => {
        let clip = pending.get(index);
        if (!clip) {
          clip = fetchClip(chunks[index].text, persona, request.emotion);
          clip.catch(() => undefined);
          pending.set(index, clip);
        }
        return clip;
      };

      /** Cloud voice failed for the rest of this reply: device voice only if opted in, otherwise silent. */
      function unavailableFrom(req: SpeakRequest, index: number, chunksOrNull: SpeechChunk[] | null) {
        notifyUnavailable();
        if (deviceVoiceFallbackEnabled()) {
          const start = chunksOrNull ? chunksOrNull[index].start : 0;
          deviceSpeak(req, index, start);
          return;
        }
        // Silent: the text reply is already on screen. End the performance so hands-free listens again.
        active = null;
        req.onDone?.();
      };

      function deviceSpeak(req: SpeakRequest, index: number, start: number) {
        fallback.speak({
          ...req,
          text: req.text.slice(start),
          onStart: index === 0 ? req.onStart : undefined,
          onBoundary: (charIndex) => { if (live()) req.onBoundary?.(charIndex + start); },
        });
      };

      const deviceFrom = (index: number) => {
        if (!deviceVoiceFallbackEnabled()) {
          unavailableFrom(request, index, chunks);
          return;
        }
        const rest: SpeechChunk = { text: request.text.slice(chunks[index].start), start: chunks[index].start };
        fallback.speak({
          ...request,
          text: rest.text,
          onStart: index === 0 ? request.onStart : undefined,
          onBoundary: (charIndex) => { if (live()) request.onBoundary?.(charIndex + rest.start); },
        });
      };

      const fetchWithRetry = async (index: number): Promise<Clip> => {
        try {
          return await get(index);
        } catch (error) {
          if (!isRetryableVoiceError(error)) throw error;
          pending.delete(index);
          await delay(RETRY_DELAY_MS);
          return await get(index);
        }
      };

      const play = async (index: number) => {
        let clip: Clip;
        try {
          clip = await fetchWithRetry(index);
        } catch (error) {
          if (!live()) return;
          consecutiveFailures += 1;
          // Busy is not unavailable: only repeated failures, or a voice that truly isn't set up, pause attempts.
          if (isVoiceUnavailableError(error) || consecutiveFailures >= FAILURES_BEFORE_COOLDOWN) {
            disabledUntil = Date.now() + COOLDOWN_MS;
            consecutiveFailures = 0;
          }
          deviceFrom(index);
          return;
        }
        consecutiveFailures = 0;
        if (!live()) return;
        if (index + 1 < chunks.length) void get(index + 1);
        if (!audioModeSet) {
          audioModeSet = true;
          await setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
          if (!live()) return;
        }
        let cues: BoundaryCue[] = boundarySchedule(chunks[index], clip);
        let started = false;
        let finished = false;
        const created = createAudioPlayer({ uri: clip.uri }, { updateInterval: 50 });
        player = created;
        const advance = () => {
          if (finished || !live()) return;
          finished = true;
          release();
          if (index + 1 < chunks.length) void play(index + 1);
          else {
            active = null;
            request.onDone?.();
          }
        };
        created.addListener("playbackStatusUpdate", (status) => {
          if (!live() || player !== created) return;
          if (status.playing && !started) {
            started = true;
            if (index === 0) request.onStart?.();
            if (watchdog) clearTimeout(watchdog);
            const seconds = clip.duration || status.duration || chunks[index].text.length / 14;
            watchdog = setTimeout(advance, (seconds + 4) * 1000);
          }
          const now = status.currentTime;
          while (cues.length && cues[0].at <= now + 0.03) {
            request.onBoundary?.(cues[0].charIndex);
            cues = cues.slice(1);
          }
          if (status.didJustFinish) advance();
        });
        if (request.onLevel) {
          const allowed = samplingAllowed ?? (samplingAllowed = await getRecordingPermissionsAsync().then((p) => p.granted).catch(() => false));
          if (allowed && live() && player === created) {
            try {
              created.setAudioSamplingEnabled(true);
              created.addListener("audioSampleUpdate", (sample) => {
                if (live() && player === created) request.onLevel?.(levelFromFrames(sample.channels[0]?.frames));
              });
            } catch {
              // No sampling on this device: boundaries and the estimate drive the mouth.
            }
          }
        }
        if (!live() || player !== created) return;
        // Never hang if the file can't load: fall back for the rest of the reply.
        watchdog = setTimeout(() => {
          if (!started && live() && player === created) {
            finished = true;
            release();
            deviceFrom(index);
          }
        }, PLAYBACK_START_TIMEOUT_MS);
        created.play();
      };
      void play(0);
    },
    stop() {
      token += 1;
      release();
      fallback.stop();
      const was = active;
      active = null;
      was?.onStopped?.();
    },
  };
}
