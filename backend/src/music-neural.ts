/**
 * Optional commercial neural music renderer. When no provider/key is configured
 * the studio synthesizer remains the playback path and the API says so.
 */

export const MUSIC_GEN_PROVIDERS = ["elevenlabs", "replicate", "stable_audio", "none"] as const;
export type MusicGenProvider = (typeof MUSIC_GEN_PROVIDERS)[number];

export type NeuralMusicRequest = {
  prompt: string;
  durationSec?: number;
};

export type NeuralMusicResult = {
  engine: "studio" | "neural";
  provider: MusicGenProvider;
  audioBase64: string | null;
  mimeType: string | null;
  detail: string;
};

export type NeuralFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;

export function resolveMusicGenProvider(raw?: string | null): MusicGenProvider {
  const value = (raw ?? "").trim().toLowerCase();
  return (MUSIC_GEN_PROVIDERS as readonly string[]).includes(value) ? value as MusicGenProvider : "none";
}

export function neuralMusicConfigured(provider: MusicGenProvider, apiKey?: string | null) {
  return provider !== "none" && Boolean(apiKey && apiKey.trim());
}

function studioFallback(provider: MusicGenProvider, detail: string): NeuralMusicResult {
  return { engine: "studio", provider, audioBase64: null, mimeType: null, detail };
}

function toBase64(buffer: ArrayBuffer) {
  return Buffer.from(buffer).toString("base64");
}

async function renderElevenLabs(prompt: string, apiKey: string, fetchImpl: NeuralFetch): Promise<NeuralMusicResult> {
  const response = await fetchImpl("https://api.elevenlabs.io/v1/music", {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({ prompt, music_length_ms: 15000 }),
  });
  if (!response.ok) return studioFallback("elevenlabs", `ElevenLabs returned ${response.status}; using the live studio synthesizer.`);
  const audio = await response.arrayBuffer();
  if (!audio.byteLength) return studioFallback("elevenlabs", "ElevenLabs returned empty audio; using the live studio synthesizer.");
  return { engine: "neural", provider: "elevenlabs", audioBase64: toBase64(audio), mimeType: "audio/mpeg", detail: "Rendered with the ElevenLabs neural music provider." };
}

async function renderReplicate(prompt: string, apiKey: string, fetchImpl: NeuralFetch): Promise<NeuralMusicResult> {
  const started = await fetchImpl("https://api.replicate.com/v1/models/meta/musicgen/predictions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ input: { prompt, duration: 12 } }),
  });
  if (!started.ok) return studioFallback("replicate", `Replicate returned ${started.status}; using the live studio synthesizer.`);
  const payload = await started.json() as { output?: unknown; error?: unknown };
  const output = typeof payload.output === "string" ? payload.output : Array.isArray(payload.output) ? String(payload.output[0] ?? "") : "";
  if (!output.startsWith("http")) return studioFallback("replicate", "Replicate did not return an audio URL; using the live studio synthesizer.");
  const audio = await fetchImpl(output, { method: "GET", headers: {} });
  if (!audio.ok) return studioFallback("replicate", "Replicate audio download failed; using the live studio synthesizer.");
  return { engine: "neural", provider: "replicate", audioBase64: toBase64(await audio.arrayBuffer()), mimeType: "audio/wav", detail: "Rendered with the Replicate neural music provider." };
}

async function renderStableAudio(prompt: string, apiKey: string, fetchImpl: NeuralFetch): Promise<NeuralMusicResult> {
  const response = await fetchImpl("https://api.stability.ai/v2beta/audio/stable-audio-2/text-to-audio", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "audio/mpeg" },
    body: JSON.stringify({ prompt, duration: 15, output_format: "mp3" }),
  });
  if (!response.ok) return studioFallback("stable_audio", `Stable Audio returned ${response.status}; using the live studio synthesizer.`);
  const audio = await response.arrayBuffer();
  if (!audio.byteLength) return studioFallback("stable_audio", "Stable Audio returned empty audio; using the live studio synthesizer.");
  return { engine: "neural", provider: "stable_audio", audioBase64: toBase64(audio), mimeType: "audio/mpeg", detail: "Rendered with the Stable Audio neural music provider." };
}

export async function renderNeuralMusic(
  request: NeuralMusicRequest,
  options: { provider?: string | null; apiKey?: string | null; fetchImpl?: NeuralFetch } = {},
): Promise<NeuralMusicResult> {
  const provider = resolveMusicGenProvider(options.provider);
  const apiKey = options.apiKey?.trim() ?? "";
  if (!neuralMusicConfigured(provider, apiKey)) {
    return studioFallback(provider, "Using the live studio synthesizer. No neural music provider is configured.");
  }
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as NeuralFetch);
  const prompt = request.prompt.trim().slice(0, 400) || "warm original studio arrangement";
  try {
    if (provider === "elevenlabs") return await renderElevenLabs(prompt, apiKey, fetchImpl);
    if (provider === "replicate") return await renderReplicate(prompt, apiKey, fetchImpl);
    if (provider === "stable_audio") return await renderStableAudio(prompt, apiKey, fetchImpl);
  } catch {
    return studioFallback(provider, "Neural music provider failed; using the live studio synthesizer.");
  }
  return studioFallback(provider, "Using the live studio synthesizer.");
}
