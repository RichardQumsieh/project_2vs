/**
 * Commercial Voice-to-Song pipeline powered by ElevenLabs + server-side autotune DSP.
 *
 * Pipeline:
 *  1. Validate & transcode uploaded recording to 44.1 kHz mono PCM WAV (ffmpeg).
 *  2. Isolate voice with ElevenLabs Audio Isolation (POST /v1/audio-isolation).
 *  3. Analyze F0 pitch, musical key/scale & BPM, and apply server-side TD-PSOLA
 *     autotune scaled by autotuneStrength (0..1).
 *  4. Optionally transform the tuned vocal with ElevenLabs Voice Changer v2
 *     (POST /v1/speech-to-speech/:voice_id, model_id=eleven_voice_changer_v2,
 *     voice_changer_mode=singing) into a polished singer voice while preserving
 *     melody and sung key.
 *  5. Transcribe lyrics (if sung rather than hummed) via ElevenLabs Scribe v2
 *     (POST /v1/speech-to-text, model_id=scribe_v2).
 *  6. Upload the polished vocal take to ElevenLabs Music Upload
 *     (POST /v1/music/upload, extract_composition_plan=music_v2_5) to obtain a
 *     song_id, then compose a full studio track with ElevenLabs Music Compose
 *     (POST /v1/music?output_format=mp3_48000_192, model_id=music_v2_5) using
 *     conditioning_ref + condition_strength on the composition plan.
 */

import {
  autotuneVocal,
  encodeWavPcm,
  parseWavPcm,
  polishWavToMp3,
  transcodeToMonoWav,
} from "./music-autotune.js";
import { isolateVocalsFromBytes } from "./music-isolate.js";
import {
  DEFAULT_ELEVENLABS_MODEL,
  ELEVENLABS_MUSIC_URL,
  clampMusicDurationMs,
} from "./music-neural.js";

export const ELEVENLABS_SPEECH_TO_SPEECH_URL = "https://api.elevenlabs.io/v1/speech-to-speech";
export const ELEVENLABS_STT_URL = "https://api.elevenlabs.io/v1/speech-to-text";
export const ELEVENLABS_MUSIC_UPLOAD_URL = "https://api.elevenlabs.io/v1/music/upload";
export const VOICE_CHANGER_MODEL_ID = "eleven_voice_changer_v2";
export const STT_MODEL_ID = "scribe_v2";

export const MIN_TAKE_DURATION_MS = 1500;
export const MAX_TAKE_DURATION_MS = 120000;

export const VOICE_TO_SONG_VOICES = [
  { id: "keep", label: "My Voice (Autotuned)", vocalDirection: "expressive lead vocal matching the recorded singer" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Aria · Warm Pop Female", vocalDirection: "warm polished female pop lead vocal" },
  { id: "XB0fDUnXU5powFXDhCwa", label: "Celeste · Soulful Alto", vocalDirection: "rich soulful female alto vocal" },
  { id: "JBFqnCBsd6RMkjVDRZzb", label: "Julian · Velvet Male", vocalDirection: "smooth velvety male lead vocal" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", label: "Liam · Cinematic Tenor", vocalDirection: "expressive modern male tenor vocal" },
  { id: "onwK4e9ZLuTAKqWW03F9", label: "Marcus · Deep Baritone", vocalDirection: "deep resonant baritone lead vocal" },
  { id: "instrumental", label: "Instrumental Arrangement", vocalDirection: "rich instrumental arrangement with lead melody carried by acoustic and orchestral instruments, no vocals" },
] as const;

export const STYLE_DESCRIPTORS: Record<string, string[]> = {
  pop: ["modern studio pop", "polished radio mix", "warm layered synths", "crisp punchy drums", "lush vocal harmony", "commercial mastering"],
  cinematic: ["cinematic orchestral score", "sweeping strings", "warm grand piano", "emotional swell", "wide film soundstage", "commercial mastering"],
  rnb: ["smooth contemporary R&B", "velvet Rhodes keys", "deep warm bass", "silky groove", "intimate vocal production", "commercial mastering"],
  acoustic: ["intimate acoustic pop", "fingerpicked acoustic guitar", "warm upright piano", "subtle organic percussion", "close studio warmth", "commercial mastering"],
  electronic: ["melodic electronic", "atmospheric analog pads", "tight sidechained bass", "crisp percussion", "euphoric drop", "commercial mastering"],
  indie: ["dreamy indie pop", "shimmering electric guitars", "warm tape saturation", "organic live drums", "authentic indie production", "commercial mastering"],
  lofi: ["warm lo-fi chill", "jazzy electric piano chords", "soft dusty groove", "gentle sub bass", "cozy late-night atmosphere", "commercial mastering"],
  worship: ["anthemic modern worship", "soaring atmospheric pads", "warm acoustic and electric guitars", "building dynamic chorus", "live stadium warmth", "commercial mastering"],
  arabic_pop: ["modern Arabic pop", "expressive oud and qanun accents", "contemporary percussion groove", "lush orchestral strings", "polished Middle Eastern studio mix", "commercial mastering"],
};

export type PipelineFetch = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body?: BodyInit | string;
}) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;

export type PipelineStage = {
  id: "decode" | "isolate" | "autotune" | "voice_changer" | "transcribe" | "compose";
  ok: boolean;
  detail: string;
};

export type VoiceToSongInput = {
  bytes: Buffer;
  filename?: string;
  mimeType?: string;
  style?: string | null;
  mood?: string | null;
  vocalVoiceId?: string | null;
  autotuneStrength?: number | null;
  keyOverride?: string | null;
  durationMs?: number | null;
  notes?: string | null;
  title?: string | null;
  apiKey: string;
  modelId?: string | null;
  fetchImpl?: PipelineFetch;
  transcodeImpl?: {
    toMonoWav: (bytes: Buffer, filename?: string) => Promise<Buffer>;
    wavToMp3: (wav: Buffer) => Promise<Buffer>;
  };
};

export type VoiceToSongResult = {
  ok: boolean;
  code?: "NO_KEY" | "TOO_SHORT" | "TOO_LONG" | "SILENT" | "QUOTA" | "AUTH" | "UNPROCESSABLE" | "PROVIDER_ERROR";
  audioBase64: string | null;
  mimeType: string | null;
  polishedTakeBase64: string | null;
  title: string;
  detail: string;
  modelId: string | null;
  analysis: {
    key: string;
    scale: "major" | "minor";
    bpm: number;
    takeDurationMs: number;
    voicedRatio: number;
    avgCorrectionCents: number;
    melodySummary: string;
    transcribedLyrics: string | null;
    usedIsolation: boolean;
    usedVoiceChanger: boolean;
    usedAudioReference: boolean;
  } | null;
  stages: PipelineStage[];
};

function friendlyProviderError(status: number, rawBody: string, fallback: string): { code: VoiceToSongResult["code"]; message: string } {
  let detail = "";
  try {
    const parsed = JSON.parse(rawBody) as { detail?: unknown; message?: unknown };
    if (typeof parsed.detail === "string") detail = parsed.detail.trim();
    else if (parsed.detail && typeof parsed.detail === "object" && typeof (parsed.detail as { message?: unknown }).message === "string") {
      detail = (parsed.detail as { message: string }).message.trim();
    } else if (typeof parsed.message === "string") {
      detail = parsed.message.trim();
    }
  } catch {
    detail = rawBody.trim().slice(0, 240);
  }

  if (status === 401 || status === 403) {
    return { code: "AUTH", message: "Studio AI credentials need attention on the server. Please check the ElevenLabs API key." };
  }
  if (status === 402 || status === 429 || /quota|credit|limit|rate/i.test(detail)) {
    return { code: "QUOTA", message: "ElevenLabs credits or rate limit reached right now. Please try again shortly." };
  }
  if (status === 422) {
    return { code: "UNPROCESSABLE", message: detail || "The studio couldn't process that recording. Try a clear 5-15 second hum or vocal take." };
  }
  return { code: "PROVIDER_ERROR", message: detail ? `${fallback}: ${detail}` : fallback };
}

function cleanTranscribedLyrics(raw: string): string | null {
  const cleaned = raw
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const words = cleaned.split(" ").filter((w) => /[\p{L}\p{N}]{2,}/u.test(w));
  // Ignore pure humming syllables like "mmm hmm la la"
  const nonHumWords = words.filter((w) => !/^(m+|hm+|hmm+|mm+|la+|da+|na+|oo+|oh+|ah+|uh+|eh+|ba+|du+)$/i.test(w));
  if (nonHumWords.length < 3) return null;
  return cleaned.slice(0, 800);
}

async function applySingingVoiceChanger(input: {
  bytes: Buffer;
  voiceId: string;
  apiKey: string;
  fetchImpl: PipelineFetch;
}): Promise<{ ok: boolean; bytes: Buffer | null; detail: string }> {
  const safeVoiceId = input.voiceId.replace(/[^\w-]+/g, "");
  if (!safeVoiceId) return { ok: false, bytes: null, detail: "Invalid voice ID." };
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(input.bytes)], { type: "audio/mpeg" }), "tuned-vocal.mp3");
  form.append("model_id", VOICE_CHANGER_MODEL_ID);
  form.append("voice_changer_mode", "singing");
  form.append("remove_background_noise", "false");
  try {
    const response = await input.fetchImpl(
      `${ELEVENLABS_SPEECH_TO_SPEECH_URL}/${safeVoiceId}?output_format=mp3_48000_192`,
      {
        method: "POST",
        headers: { "xi-api-key": input.apiKey, Accept: "audio/mpeg" },
        body: form,
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return { ok: false, bytes: null, detail: friendlyProviderError(response.status, body, "Voice Changer failed").message };
    }
    const audio = await response.arrayBuffer();
    if (!audio.byteLength) return { ok: false, bytes: null, detail: "Voice Changer returned empty audio." };
    return { ok: true, bytes: Buffer.from(audio), detail: "Transformed vocal with ElevenLabs Voice Changer v2 (singing mode)." };
  } catch (error) {
    return { ok: false, bytes: null, detail: error instanceof Error ? error.message : "Voice Changer request failed." };
  }
}

async function transcribeTakeLyrics(input: {
  bytes: Buffer;
  apiKey: string;
  fetchImpl: PipelineFetch;
}): Promise<{ ok: boolean; lyrics: string | null; detail: string }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(input.bytes)], { type: "audio/mpeg" }), "vocal.mp3");
  form.append("model_id", STT_MODEL_ID);
  try {
    const response = await input.fetchImpl(ELEVENLABS_STT_URL, {
      method: "POST",
      headers: { "xi-api-key": input.apiKey },
      body: form,
    });
    if (!response.ok) {
      return { ok: false, lyrics: null, detail: `Transcription skipped (HTTP ${response.status}).` };
    }
    const payload = await response.json().catch(() => null) as { text?: unknown } | null;
    const lyrics = typeof payload?.text === "string" ? cleanTranscribedLyrics(payload.text) : null;
    return {
      ok: true,
      lyrics,
      detail: lyrics ? "Detected sung lyrics from your take." : "Detected melodic hum (no spoken lyrics).",
    };
  } catch {
    return { ok: false, lyrics: null, detail: "Transcription unavailable; continuing with melody." };
  }
}

async function uploadVocalReference(input: {
  bytes: Buffer;
  apiKey: string;
  modelId: string;
  fetchImpl: PipelineFetch;
}): Promise<{ songId: string | null; detail: string }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(input.bytes)], { type: "audio/mpeg" }), "vocal-take.mp3");
  form.append("extract_composition_plan", input.modelId);
  try {
    const response = await input.fetchImpl(ELEVENLABS_MUSIC_UPLOAD_URL, {
      method: "POST",
      headers: { "xi-api-key": input.apiKey },
      body: form,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return { songId: null, detail: friendlyProviderError(response.status, body, "Reference upload skipped").message };
    }
    const payload = await response.json().catch(() => null) as { song_id?: unknown } | null;
    const songId = typeof payload?.song_id === "string" && payload.song_id.trim() ? payload.song_id.trim() : null;
    return { songId, detail: songId ? "Uploaded polished vocal reference for audio conditioning." : "No song_id returned from upload." };
  } catch (error) {
    return { songId: null, detail: error instanceof Error ? error.message : "Reference upload failed." };
  }
}

export function buildVoiceToSongPlan(input: {
  styleKey: string;
  mood: string;
  key: string;
  bpm: number;
  melodySummary: string;
  vocalDirection: string;
  instrumental: boolean;
  lyrics: string | null;
  notes: string | null;
  durationMs: number;
  songId: string | null;
  takeDurationMs: number;
  conditionStrength: "medium" | "high" | "xhigh";
}) {
  const styleTags = STYLE_DESCRIPTORS[input.styleKey] ?? STYLE_DESCRIPTORS.pop!;
  const positiveStyles = [
    ...styleTags,
    `${input.mood} mood`,
    `key of ${input.key}`,
    `${input.bpm} BPM`,
    input.vocalDirection,
    "great production quality",
  ];
  const negativeStyles = input.instrumental
    ? ["vocals", "singing", "spoken words", "amateur recording", "background noise"]
    : ["off-key singing", "amateur phone mic", "room echo", "clipping"];

  const lyricBody = input.instrumental
    ? "[Main Theme]\n{expressive instrumental melody following the recorded contour}"
    : input.lyrics
      ? `[Verse 1]\n${input.lyrics}`
      : input.notes
        ? `[Verse 1]\n${input.notes.slice(0, 400)}`
        : `[Chorus]\n{expressive studio vocal following the recorded melody contour${input.melodySummary ? `: ${input.melodySummary}` : ""}}`;

  const totalMs = clampMusicDurationMs(input.durationMs);
  const refEndMs = Math.max(3000, Math.min(30000, Math.min(totalMs, input.takeDurationMs)));

  const firstChunkDuration = totalMs > 60000 ? Math.round(totalMs / 2) : totalMs;
  const firstChunk: Record<string, unknown> = {
    text: lyricBody,
    duration_ms: firstChunkDuration,
    positive_styles: positiveStyles,
    negative_styles: negativeStyles,
    context_adherence: "high",
  };
  if (input.songId) {
    firstChunk.conditioning_ref = {
      song_id: input.songId,
      range: { start_ms: 0, end_ms: refEndMs },
    };
    firstChunk.condition_strength = input.conditionStrength;
  }

  const chunks: Record<string, unknown>[] = [firstChunk];
  if (totalMs > 60000) {
    chunks.push({
      text: input.instrumental
        ? "[Outro]\n{soaring harmonic resolution and warm fade}"
        : "[Chorus]\n{soaring full-band chorus building on the main melody with rich harmonies}",
      duration_ms: totalMs - firstChunkDuration,
      positive_styles: [...positiveStyles, "elevated chorus energy", "lush layered harmonies"],
      negative_styles: negativeStyles,
      context_adherence: "high",
    });
  }

  return { chunks };
}

export async function generateSongFromVoice(input: VoiceToSongInput): Promise<VoiceToSongResult> {
  const stages: PipelineStage[] = [];
  const apiKey = input.apiKey.trim();
  const styleKey = (input.style ?? "pop").trim().toLowerCase() in STYLE_DESCRIPTORS
    ? (input.style ?? "pop").trim().toLowerCase()
    : "pop";
  const mood = (input.mood ?? "Warm").trim().slice(0, 48) || "Warm";
  const voicePreset = VOICE_TO_SONG_VOICES.find((v) => v.id === input.vocalVoiceId) ?? VOICE_TO_SONG_VOICES[0]!;
  const isInstrumental = voicePreset.id === "instrumental";
  const title = (input.title?.trim() || `${mood} ${styleKey.replace("_", " ").replace(/\b\w/g, (c) => c.toUpperCase())} Take`).slice(0, 80);

  if (!apiKey) {
    return {
      ok: false,
      code: "NO_KEY",
      audioBase64: null,
      mimeType: null,
      polishedTakeBase64: null,
      title,
      detail: "Studio AI music generation is not configured on the server yet.",
      modelId: null,
      analysis: null,
      stages,
    };
  }

  const fetchImpl = input.fetchImpl ?? (globalThis.fetch as unknown as PipelineFetch);
  const transcode = input.transcodeImpl ?? { toMonoWav: transcodeToMonoWav, wavToMp3: polishWavToMp3 };
  const modelId = (input.modelId ?? DEFAULT_ELEVENLABS_MODEL).trim() || DEFAULT_ELEVENLABS_MODEL;
  const autotuneStrength = Math.max(0, Math.min(1, Number.isFinite(input.autotuneStrength ?? 0.8) ? (input.autotuneStrength ?? 0.8) : 0.8));

  // Stage 1: Decode raw upload to mono WAV and validate duration & energy
  let rawWav: Buffer;
  try {
    rawWav = await transcode.toMonoWav(input.bytes, input.filename ?? "take.m4a");
    stages.push({ id: "decode", ok: true, detail: "Decoded audio take." });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Could not decode that audio recording.";
    stages.push({ id: "decode", ok: false, detail: msg });
    return { ok: false, code: "UNPROCESSABLE", audioBase64: null, mimeType: null, polishedTakeBase64: null, title, detail: "Could not read that audio format. Try recording again.", modelId, analysis: null, stages };
  }

  const initialPcm = parseWavPcm(rawWav);
  const takeDurationMs = Math.round((initialPcm.samples.length / initialPcm.sampleRate) * 1000);
  if (takeDurationMs < MIN_TAKE_DURATION_MS) {
    return {
      ok: false,
      code: "TOO_SHORT",
      audioBase64: null,
      mimeType: null,
      polishedTakeBase64: null,
      title,
      detail: "Your recording is too short. Hum or sing for at least 2 seconds.",
      modelId,
      analysis: null,
      stages,
    };
  }
  if (takeDurationMs > MAX_TAKE_DURATION_MS) {
    return {
      ok: false,
      code: "TOO_LONG",
      audioBase64: null,
      mimeType: null,
      polishedTakeBase64: null,
      title,
      detail: "Keep your take under 2 minutes for the cleanest song generation.",
      modelId,
      analysis: null,
      stages,
    };
  }
  let rmsSum = 0;
  for (let i = 0; i < initialPcm.samples.length; i++) rmsSum += initialPcm.samples[i]! * initialPcm.samples[i]!;
  if (Math.sqrt(rmsSum / Math.max(1, initialPcm.samples.length)) < 0.002) {
    return {
      ok: false,
      code: "SILENT",
      audioBase64: null,
      mimeType: null,
      polishedTakeBase64: null,
      title,
      detail: "We couldn't hear your voice in that take. Move closer to the mic and try again.",
      modelId,
      analysis: null,
      stages,
    };
  }

  // Stage 2: ElevenLabs Audio Isolation (clean room noise before pitch tracking)
  let cleanPcm = initialPcm;
  let usedIsolation = false;
  const isolated = await isolateVocalsFromBytes({
    bytes: rawWav,
    filename: "take.wav",
    mimeType: "audio/wav",
    apiKey,
    fetchImpl,
  });
  if (isolated.ok && isolated.audioBase64) {
    try {
      const isoWav = await transcode.toMonoWav(Buffer.from(isolated.audioBase64, "base64"), "isolated.mp3");
      cleanPcm = parseWavPcm(isoWav);
      usedIsolation = true;
      stages.push({ id: "isolate", ok: true, detail: "Cleaned background noise with ElevenLabs Audio Isolation." });
    } catch {
      stages.push({ id: "isolate", ok: false, detail: "Used original vocal take after isolation decode fallback." });
    }
  } else {
    stages.push({ id: "isolate", ok: false, detail: isolated.detail || "Continued with original vocal take." });
  }

  // Stage 3: Pitch detection + Key/BPM analysis + Real Server-Side Autotune
  const tuned = autotuneVocal({
    samples: cleanPcm.samples,
    sampleRate: cleanPcm.sampleRate,
    strength: autotuneStrength,
    keyOverride: input.keyOverride,
  });
  const tunedWav = encodeWavPcm(tuned.samples, tuned.sampleRate);
  let polishedVocalMp3: Buffer;
  try {
    polishedVocalMp3 = await transcode.wavToMp3(tunedWav);
  } catch {
    polishedVocalMp3 = tunedWav;
  }
  stages.push({
    id: "autotune",
    ok: true,
    detail: autotuneStrength > 0.01
      ? `Tuned to ${tuned.key} at ${tuned.bpm} BPM (avg ${tuned.avgCorrectionCents} cents).${tuned.melodySummary ? ` Contour: ${tuned.melodySummary}` : ""}`
      : `Analyzed ${tuned.key} at ${tuned.bpm} BPM (natural pitch).`,
  });

  // Stage 4: Optional ElevenLabs Voice Changer v2 (singing mode)
  let usedVoiceChanger = false;
  if (voicePreset.id !== "keep" && voicePreset.id !== "instrumental") {
    const vc = await applySingingVoiceChanger({
      bytes: polishedVocalMp3,
      voiceId: voicePreset.id,
      apiKey,
      fetchImpl,
    });
    if (vc.ok && vc.bytes) {
      polishedVocalMp3 = vc.bytes;
      usedVoiceChanger = true;
      stages.push({ id: "voice_changer", ok: true, detail: vc.detail });
    } else {
      stages.push({ id: "voice_changer", ok: false, detail: vc.detail });
    }
  }

  // Stage 5: Transcribe sung lyrics via ElevenLabs Scribe v2 (if not instrumental)
  let transcribedLyrics: string | null = null;
  if (!isInstrumental) {
    const stt = await transcribeTakeLyrics({ bytes: polishedVocalMp3, apiKey, fetchImpl });
    transcribedLyrics = stt.lyrics;
    stages.push({ id: "transcribe", ok: stt.ok, detail: stt.detail });
  }

  // Stage 6: Upload polished vocal reference + Compose full commercial song with music_v2_5
  const uploaded = await uploadVocalReference({
    bytes: polishedVocalMp3,
    apiKey,
    modelId,
    fetchImpl,
  });
  const usedAudioReference = Boolean(uploaded.songId);

  const conditionStrength: "medium" | "high" | "xhigh" =
    autotuneStrength >= 0.85 ? "xhigh" : autotuneStrength >= 0.4 ? "high" : "medium";

  const durationMs = clampMusicDurationMs(input.durationMs ?? 30000);
  const plan = buildVoiceToSongPlan({
    styleKey,
    mood,
    key: tuned.key,
    bpm: tuned.bpm,
    melodySummary: tuned.melodySummary,
    vocalDirection: voicePreset.vocalDirection,
    instrumental: isInstrumental,
    lyrics: transcribedLyrics,
    notes: input.notes?.trim() || null,
    durationMs,
    songId: uploaded.songId,
    takeDurationMs: tuned.durationMs,
    conditionStrength,
  });

  try {
    const response = await fetchImpl(ELEVENLABS_MUSIC_URL, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        model_id: modelId,
        composition_plan: plan,
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const mapped = friendlyProviderError(response.status, body, "Song generation failed");
      stages.push({ id: "compose", ok: false, detail: mapped.message });
      return {
        ok: false,
        code: mapped.code,
        audioBase64: null,
        mimeType: null,
        polishedTakeBase64: polishedVocalMp3.toString("base64"),
        title,
        detail: mapped.message,
        modelId,
        analysis: {
          key: tuned.key,
          scale: tuned.scale,
          bpm: tuned.bpm,
          takeDurationMs: tuned.durationMs,
          voicedRatio: tuned.voicedRatio,
          avgCorrectionCents: tuned.avgCorrectionCents,
          melodySummary: tuned.melodySummary,
          transcribedLyrics,
          usedIsolation,
          usedVoiceChanger,
          usedAudioReference,
        },
        stages,
      };
    }

    const audio = await response.arrayBuffer();
    if (!audio.byteLength) {
      stages.push({ id: "compose", ok: false, detail: "ElevenLabs returned empty audio." });
      return {
        ok: false,
        code: "PROVIDER_ERROR",
        audioBase64: null,
        mimeType: null,
        polishedTakeBase64: polishedVocalMp3.toString("base64"),
        title,
        detail: "ElevenLabs returned empty audio. Please try again.",
        modelId,
        analysis: null,
        stages,
      };
    }

    stages.push({
      id: "compose",
      ok: true,
      detail: usedAudioReference
        ? "Composed full track conditioned directly on your tuned vocal take."
        : "Composed full track from your detected key, tempo, and melody contour.",
    });

    return {
      ok: true,
      audioBase64: Buffer.from(audio).toString("base64"),
      mimeType: "audio/mpeg",
      polishedTakeBase64: polishedVocalMp3.toString("base64"),
      title,
      detail: usedAudioReference
        ? `Created in ${tuned.key} (${tuned.bpm} BPM) using your autotuned voice as the audio reference.`
        : `Created in ${tuned.key} (${tuned.bpm} BPM) from your take analysis.`,
      modelId,
      analysis: {
        key: tuned.key,
        scale: tuned.scale,
        bpm: tuned.bpm,
        takeDurationMs: tuned.durationMs,
        voicedRatio: tuned.voicedRatio,
        avgCorrectionCents: tuned.avgCorrectionCents,
        melodySummary: tuned.melodySummary,
        transcribedLyrics,
        usedIsolation,
        usedVoiceChanger,
        usedAudioReference,
      },
      stages,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Song generation request failed.";
    stages.push({ id: "compose", ok: false, detail: message });
    return {
      ok: false,
      code: "PROVIDER_ERROR",
      audioBase64: null,
      mimeType: null,
      polishedTakeBase64: polishedVocalMp3.toString("base64"),
      title,
      detail: message,
      modelId,
      analysis: null,
      stages,
    };
  }
}
