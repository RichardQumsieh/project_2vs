/** ElevenLabs Audio Isolation for cleaning imported vocal takes. */

export const ELEVENLABS_ISOLATION_URL = "https://api.elevenlabs.io/v1/audio-isolation";

export type IsolationFetch = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body?: BodyInit;
}) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
  text: () => Promise<string>;
}>;

export type IsolationResult = {
  ok: boolean;
  audioBase64: string | null;
  mimeType: string | null;
  detail: string;
};

function toBase64(buffer: ArrayBuffer) {
  return Buffer.from(buffer).toString("base64");
}

export function decodeAudioBase64(raw: string): Buffer {
  const clean = raw.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  return Buffer.from(clean, "base64");
}

export async function isolateVocals(input: {
  audioBase64: string;
  filename?: string;
  mimeType?: string;
  apiKey: string;
  fetchImpl?: IsolationFetch;
}): Promise<IsolationResult> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs key is not configured." };
  }
  const bytes = decodeAudioBase64(input.audioBase64);
  if (bytes.byteLength < 64) {
    return { ok: false, audioBase64: null, mimeType: null, detail: "The take is too short to isolate." };
  }
  if (bytes.byteLength > 12 * 1024 * 1024) {
    return { ok: false, audioBase64: null, mimeType: null, detail: "The take is too large to isolate." };
  }
  const filename = (input.filename ?? "take.wav").replace(/[^\w.-]+/g, "_").slice(0, 80) || "take.wav";
  const mimeType = input.mimeType?.trim() || "audio/wav";
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
  const fetchImpl = input.fetchImpl ?? (globalThis.fetch as unknown as IsolationFetch);
  try {
    const response = await fetchImpl(ELEVENLABS_ISOLATION_URL, {
      method: "POST",
      headers: { "xi-api-key": apiKey, Accept: "audio/mpeg" },
      body: form,
    });
    if (!response.ok) {
      const detail = response.status === 401
        ? "ElevenLabs 401: Invalid API key"
        : `ElevenLabs ${response.status}: Audio Isolation failed`;
      return { ok: false, audioBase64: null, mimeType: null, detail };
    }
    const audio = await response.arrayBuffer();
    if (!audio.byteLength) {
      return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs returned empty isolated audio." };
    }
    return { ok: true, audioBase64: toBase64(audio), mimeType: "audio/mpeg", detail: "Isolated with ElevenLabs Audio Isolation." };
  } catch {
    return { ok: false, audioBase64: null, mimeType: null, detail: "Audio Isolation request failed." };
  }
}
