/**
 * Sophia's cloud voice on the phone: neural speech from POST /voice/tts, played with expo-audio.
 * Falls back to the on-device voice only when the server can't produce audio.
 */
import { createAudioPlayer, getRecordingPermissionsAsync, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { EncodingType, cacheDirectory, deleteAsync, writeAsStringAsync } from "expo-file-system/legacy";
import { ApiError, api } from "./api";
import { boundarySchedule, levelFromFrames, splitForSpeech, voiceCacheKey, type BoundaryCue, type SpeechChunk } from "./cloud-voice";
import type { SpeakRequest, SpeechEngine } from "./sophia-voice";
import type { VoicePersona } from "./voice-select";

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
  let active: SpeakRequest | null = null;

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
        fallback.speak(request);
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

      const deviceFrom = (index: number) => {
        const rest: SpeechChunk = { text: request.text.slice(chunks[index].start), start: chunks[index].start };
        fallback.speak({
          ...request,
          text: rest.text,
          onStart: index === 0 ? request.onStart : undefined,
          onBoundary: (charIndex) => { if (live()) request.onBoundary?.(charIndex + rest.start); },
        });
      };

      const play = async (index: number) => {
        let clip: Clip;
        try {
          clip = await get(index);
        } catch (error) {
          if (!live()) return;
          if (error instanceof ApiError && (error.status === 503 || error.status === 429 || error.status === 404 || error.code === "route_missing")) {
            disabledUntil = Date.now() + (error.status === 429 ? 30 * 60_000 : 10 * 60_000);
          }
          deviceFrom(index);
          return;
        }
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
        // Never hang if the file can't load: speak the rest on the device.
        watchdog = setTimeout(() => {
          if (!started && live() && player === created) {
            finished = true;
            release();
            deviceFrom(index);
          }
        }, 6_000);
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
