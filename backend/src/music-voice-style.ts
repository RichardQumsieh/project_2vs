/** ElevenLabs voice changer for a recorded take. */

export const ELEVENLABS_VOICE_CHANGER_URL = "https://api.elevenlabs.io/v1/voice-changer";
export const DEFAULT_VOICE_STYLE_ID = "EXAVITQu4vr4xnSDxMaL";

export const VOICE_STYLES = [
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Warm female" },
  { id: "JBFqnCBsd6RMkjVDRZzb", label: "Clear male" },
  { id: "onwK4e9ZLuTAKqWW03F9", label: "Deep narrator" },
] as const;

export type VoiceStyleFetch = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body?: BodyInit;
}) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
  text: () => Promise<string>;
}>;

export async function applyVoiceStyle(input: {
  bytes: Buffer;
  filename?: string;
  mimeType?: string;
  voiceId?: string | null;
  apiKey: string;
  fetchImpl?: VoiceStyleFetch;
}): Promise<{ ok: boolean; audioBase64: string | null; mimeType: string | null; detail: string }> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs key is not configured." };
  if (input.bytes.byteLength < 64) return { ok: false, audioBase64: null, mimeType: null, detail: "The take is too short to restyle." };
  const voiceId = (input.voiceId ?? DEFAULT_VOICE_STYLE_ID).replace(/[^\w-]+/g, "") || DEFAULT_VOICE_STYLE_ID;
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(input.bytes)], { type: input.mimeType || "application/octet-stream" }), input.filename || "take.wav");
  form.append("model_id", "eleven_multilingual_sts_v2");
  form.append("remove_background_noise", "true");
  const fetchImpl = input.fetchImpl ?? (globalThis.fetch as unknown as VoiceStyleFetch);
  try {
    const response = await fetchImpl(`${ELEVENLABS_VOICE_CHANGER_URL}/${voiceId}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": apiKey, Accept: "audio/mpeg" },
      body: form,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return { ok: false, audioBase64: null, mimeType: null, detail: `ElevenLabs ${response.status}: ${body.trim().slice(0, 280) || "Voice style failed"}` };
    }
    const audio = await response.arrayBuffer();
    if (!audio.byteLength) return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs returned empty voice-style audio." };
    return { ok: true, audioBase64: Buffer.from(audio).toString("base64"), mimeType: "audio/mpeg", detail: "Applied ElevenLabs voice style." };
  } catch (error) {
    return { ok: false, audioBase64: null, mimeType: null, detail: error instanceof Error ? error.message : "Voice style request failed." };
  }
}
