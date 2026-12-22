/** ElevenLabs Audio Isolation for cleaning imported vocal takes. */

export const ELEVENLABS_ISOLATION_URL = "https://api.elevenlabs.io/v1/audio-isolation";
export const ISOLATION_MAX_BYTES = 25 * 1024 * 1024;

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

export function elevenLabsErrorDetail(status: number, body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return `ElevenLabs ${status}: Audio Isolation failed`;
  try {
    const parsed = JSON.parse(trimmed) as { detail?: unknown; message?: unknown };
    const detail = parsed.detail;
    if (typeof detail === "string" && detail.trim()) return `ElevenLabs ${status}: ${detail.trim()}`;
    if (detail && typeof detail === "object") {
      const row = detail as { message?: unknown; status?: unknown };
      if (typeof row.message === "string" && row.message.trim()) return `ElevenLabs ${status}: ${row.message.trim()}`;
    }
    if (typeof parsed.message === "string" && parsed.message.trim()) return `ElevenLabs ${status}: ${parsed.message.trim()}`;
  } catch {
    /* use the raw body */
  }
  return `ElevenLabs ${status}: ${trimmed.slice(0, 280)}`;
}

export async function isolateVocalsFromBytes(input: {
  bytes: Buffer;
  filename?: string;
  mimeType?: string;
  apiKey: string;
  fetchImpl?: IsolationFetch;
}): Promise<IsolationResult> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs key is not configured." };
  }
  if (input.bytes.byteLength < 64) {
    return { ok: false, audioBase64: null, mimeType: null, detail: "The take is too short to isolate." };
  }
  if (input.bytes.byteLength > ISOLATION_MAX_BYTES) {
    return { ok: false, audioBase64: null, mimeType: null, detail: "The take is too large to isolate." };
  }
  const filename = (input.filename ?? "take.wav").replace(/[^\w.-]+/g, "_").slice(0, 80) || "take.wav";
  const mimeType = input.mimeType?.trim() || "application/octet-stream";
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(input.bytes)], { type: mimeType }), filename);
  const fetchImpl = input.fetchImpl ?? (globalThis.fetch as unknown as IsolationFetch);
  try {
    const response = await fetchImpl(ELEVENLABS_ISOLATION_URL, {
      method: "POST",
      headers: { "xi-api-key": apiKey, Accept: "audio/mpeg" },
      body: form,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return { ok: false, audioBase64: null, mimeType: null, detail: elevenLabsErrorDetail(response.status, body) };
    }
    const audio = await response.arrayBuffer();
    if (!audio.byteLength) {
      return { ok: false, audioBase64: null, mimeType: null, detail: "ElevenLabs returned empty isolated audio." };
    }
    return { ok: true, audioBase64: toBase64(audio), mimeType: "audio/mpeg", detail: "Isolated with ElevenLabs Audio Isolation." };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Audio Isolation request failed.";
    return { ok: false, audioBase64: null, mimeType: null, detail: message };
  }
}

export async function isolateVocals(input: {
  audioBase64: string;
  filename?: string;
  mimeType?: string;
  apiKey: string;
  fetchImpl?: IsolationFetch;
}): Promise<IsolationResult> {
  return isolateVocalsFromBytes({
    bytes: decodeAudioBase64(input.audioBase64),
    filename: input.filename,
    mimeType: input.mimeType,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl,
  });
}
