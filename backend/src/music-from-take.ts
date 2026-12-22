/**
 * Make a full song from a recorded or imported take.
 * Uses ElevenLabs music upload + music_v2_5 composition-plan conditioning when the
 * upload succeeds; otherwise falls back to a composition plan built from the
 * detected key, BPM, melody contour, and user notes.
 */

import {
  DEFAULT_ELEVENLABS_MODEL,
  ELEVENLABS_MUSIC_URL,
  buildCompositionPlan,
  clampMusicDurationMs,
  type NeuralMusicRequest,
} from "./music-neural.js";

export const ELEVENLABS_MUSIC_UPLOAD_URL = "https://api.elevenlabs.io/v1/music/upload";

export type TakeFetch = (url: string, init: {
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

export type FromTakeResult = {
  ok: boolean;
  audioBase64: string | null;
  mimeType: string | null;
  detail: string;
  modelId: string | null;
  usedAudioReference: boolean;
};

function toBase64(buffer: ArrayBuffer) {
  return Buffer.from(buffer).toString("base64");
}

async function readDetail(response: { text: () => Promise<string>; status: number }, fallback: string) {
  const body = await response.text().catch(() => "");
  if (!body.trim()) return `ElevenLabs ${response.status}: ${fallback}`;
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string") return `ElevenLabs ${response.status}: ${parsed.detail}`;
    if (parsed.detail && typeof parsed.detail === "object" && typeof (parsed.detail as { message?: unknown }).message === "string") {
      return `ElevenLabs ${response.status}: ${(parsed.detail as { message: string }).message}`;
    }
  } catch {
    /* raw */
  }
  return `ElevenLabs ${response.status}: ${body.trim().slice(0, 280)}`;
}

export async function uploadMusicReference(input: {
  bytes: Buffer;
  filename: string;
  mimeType: string;
  apiKey: string;
  fetchImpl?: TakeFetch;
}): Promise<{ songId: string | null; detail: string }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(input.bytes)], { type: input.mimeType || "application/octet-stream" }), input.filename);
  form.append("extract_composition_plan", "music_v2_5");
  const fetchImpl = input.fetchImpl ?? (globalThis.fetch as unknown as TakeFetch);
  const response = await fetchImpl(ELEVENLABS_MUSIC_UPLOAD_URL, {
    method: "POST",
    headers: { "xi-api-key": input.apiKey },
    body: form,
  });
  if (!response.ok) {
    return { songId: null, detail: await readDetail(response, "Music upload failed") };
  }
  const payload = await response.json().catch(() => null) as { song_id?: unknown } | null;
  const songId = typeof payload?.song_id === "string" ? payload.song_id : null;
  return { songId, detail: songId ? "Uploaded audio reference." : "ElevenLabs upload returned no song_id." };
}

export function conditionedPlanBody(request: NeuralMusicRequest, songId: string, durationMs: number, modelId: string) {
  const plan = buildCompositionPlan(request, durationMs);
  const rangeEnd = Math.min(30000, Math.max(3000, durationMs));
  return {
    model_id: modelId,
    composition_plan: {
      chunks: plan.chunks.map((chunk, index) => index === 0
        ? {
            ...chunk,
            conditioning_ref: { song_id: songId, range: { start_ms: 0, end_ms: rangeEnd } },
            condition_strength: "high",
          }
        : chunk),
    },
  };
}

export async function composeFromTake(input: {
  bytes: Buffer;
  filename?: string;
  mimeType?: string;
  prompt: string;
  key?: string | null;
  bpm?: number | null;
  notes?: string | null;
  durationMs?: number | null;
  apiKey: string;
  modelId?: string | null;
  fetchImpl?: TakeFetch;
}): Promise<FromTakeResult> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs key is not configured.", modelId: null, usedAudioReference: false };
  const modelId = (input.modelId ?? DEFAULT_ELEVENLABS_MODEL).trim() || DEFAULT_ELEVENLABS_MODEL;
  const durationMs = clampMusicDurationMs(input.durationMs ?? 30000);
  const prompt = [
    input.prompt.trim(),
    input.key ? `Key ${input.key}` : "",
    input.bpm ? `${input.bpm} BPM` : "",
    input.notes?.trim() ?? "",
    "Follow the recorded melody contour. Commercial studio production.",
  ].filter(Boolean).join(". ").slice(0, 2000);
  const request: NeuralMusicRequest = {
    prompt,
    durationMs,
    instrumental: false,
    lyrics: null,
    vocalStyle: "expressive lead vocal",
    genre: null,
    bpm: input.bpm ?? null,
    key: input.key ?? null,
    title: "Take song",
  };
  const fetchImpl = input.fetchImpl ?? (globalThis.fetch as unknown as TakeFetch);
  let usedAudioReference = false;
  let body: Record<string, unknown> = {
    composition_plan: buildCompositionPlan(request, durationMs),
    model_id: modelId,
  };
  try {
    const uploaded = await uploadMusicReference({
      bytes: input.bytes,
      filename: (input.filename ?? "take.wav").replace(/[^\w.-]+/g, "_").slice(0, 80) || "take.wav",
      mimeType: input.mimeType ?? "application/octet-stream",
      apiKey,
      fetchImpl,
    });
    if (uploaded.songId) {
      usedAudioReference = true;
      body = conditionedPlanBody(request, uploaded.songId, durationMs, modelId);
    }
    const response = await fetchImpl(ELEVENLABS_MUSIC_URL, {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return { ok: false, audioBase64: null, mimeType: null, detail: await readDetail(response, "Music generation failed"), modelId, usedAudioReference };
    }
    const audio = await response.arrayBuffer();
    if (!audio.byteLength) {
      return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs returned empty music audio.", modelId, usedAudioReference };
    }
    return {
      ok: true,
      audioBase64: toBase64(audio),
      mimeType: "audio/mpeg",
      detail: usedAudioReference
        ? "Generated with ElevenLabs music_v2_5 using the take as an audio reference."
        : "Generated with ElevenLabs music_v2_5 from the take analysis.",
      modelId,
      usedAudioReference,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Music generation request failed.";
    return { ok: false, audioBase64: null, mimeType: null, detail: message, modelId, usedAudioReference };
  }
}
