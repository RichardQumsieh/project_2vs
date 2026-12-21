/**
 * Optional commercial neural music renderer. When no provider/key is configured
 * the studio synthesizer remains the playback path and the API says so.
 *
 * ElevenLabs music_v2_5 is the default neural engine. Prompt mode and
 * composition-plan mode are mutually exclusive; music_length_ms and
 * force_instrumental are never sent with a composition_plan.
 */

export const MUSIC_GEN_PROVIDERS = ["elevenlabs", "replicate", "stable_audio", "none"] as const;
export type MusicGenProvider = (typeof MUSIC_GEN_PROVIDERS)[number];

export const ELEVENLABS_MUSIC_MODELS = ["music_v1", "music_v2", "music_v2_5"] as const;
export type ElevenLabsMusicModel = (typeof ELEVENLABS_MUSIC_MODELS)[number];

export const MUSIC_DURATION_MS = [15000, 30000, 60000, 120000] as const;
export type MusicDurationMs = (typeof MUSIC_DURATION_MS)[number];

export const DEFAULT_ELEVENLABS_MODEL: ElevenLabsMusicModel = "music_v2_5";
export const DEFAULT_MUSIC_DURATION_MS: MusicDurationMs = 30000;
export const ELEVENLABS_MUSIC_URL = "https://api.elevenlabs.io/v1/music?output_format=mp3_48000_192";

export type MusicRenderMode = "auto" | "neural" | "studio";

export type NeuralMusicRequest = {
  prompt: string;
  durationSec?: number;
  durationMs?: number;
  instrumental?: boolean;
  lyrics?: string | null;
  vocalStyle?: string | null;
  genre?: string | null;
  bpm?: number | null;
  key?: string | null;
  title?: string | null;
  renderMode?: MusicRenderMode | null;
};

export type NeuralMusicResult = {
  engine: "studio" | "neural";
  provider: MusicGenProvider;
  audioBase64: string | null;
  mimeType: string | null;
  detail: string;
  modelId: string | null;
};

export type NeuralFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;

export type MusicStudioEnv = {
  SOPHIA_MUSIC_GEN_API_KEY?: string | null;
  ELEVENLABS_API_KEY?: string | null;
  SOPHIA_MUSIC_GEN_PROVIDER?: string | null;
  SOPHIA_MUSIC_GEN_MODEL?: string | null;
  SOPHIA_MUSIC_MODEL?: string | null;
  SOPHIA_MODEL_NAME?: string | null;
};

export type ResolvedMusicStudioConfig = {
  apiKey: string;
  provider: MusicGenProvider;
  modelId: string;
  chatModel: string;
};

export type CompositionChunk = {
  text: string;
  duration_ms: number;
  positive_styles: string[];
  negative_styles: string[];
  context_adherence: "high";
};

export type CompositionPlan = { chunks: CompositionChunk[] };

const CACHE_MAX = 48;
const neuralCache = new Map<string, NeuralMusicResult>();

export function isElevenLabsMusicModel(value?: string | null): boolean {
  return /^music_v/i.test((value ?? "").trim());
}

export function resolveMusicChatModelName(musicModel?: string | null, fallbackModel?: string | null): string {
  const fallback = (fallbackModel ?? "").trim() || "grok-4.7";
  const music = (musicModel ?? "").trim();
  if (!music || isElevenLabsMusicModel(music)) return fallback;
  return music;
}

export function resolveMusicApiKey(source: MusicStudioEnv): string {
  return (source.SOPHIA_MUSIC_GEN_API_KEY ?? "").trim() || (source.ELEVENLABS_API_KEY ?? "").trim();
}

export function resolveMusicGenProvider(raw?: string | null): MusicGenProvider {
  const value = (raw ?? "").trim().toLowerCase();
  return (MUSIC_GEN_PROVIDERS as readonly string[]).includes(value) ? value as MusicGenProvider : "none";
}

export function resolveElevenLabsModelId(source: MusicStudioEnv): string {
  const gen = (source.SOPHIA_MUSIC_GEN_MODEL ?? "").trim();
  if (gen) return gen;
  const music = (source.SOPHIA_MUSIC_MODEL ?? "").trim();
  if (isElevenLabsMusicModel(music)) return music;
  return DEFAULT_ELEVENLABS_MODEL;
}

export function resolveMusicStudioProvider(source: MusicStudioEnv, apiKey = resolveMusicApiKey(source)): MusicGenProvider {
  const raw = (source.SOPHIA_MUSIC_GEN_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "elevenlabs" || raw === "replicate" || raw === "stable_audio") return raw;
  if (raw === "none") {
    // Historical default was "none". If a key and a music_v* model are both set,
    // treat that as an ElevenLabs studio rather than silently staying on synth.
    if (apiKey && (isElevenLabsMusicModel(source.SOPHIA_MUSIC_MODEL) || isElevenLabsMusicModel(source.SOPHIA_MUSIC_GEN_MODEL))) {
      return "elevenlabs";
    }
    return "none";
  }
  // unset, empty, auto, or unknown
  return apiKey ? "elevenlabs" : "none";
}

export function resolveMusicStudioConfig(source: MusicStudioEnv): ResolvedMusicStudioConfig {
  const apiKey = resolveMusicApiKey(source);
  return {
    apiKey,
    provider: resolveMusicStudioProvider(source, apiKey),
    modelId: resolveElevenLabsModelId(source),
    chatModel: resolveMusicChatModelName(source.SOPHIA_MUSIC_MODEL, source.SOPHIA_MODEL_NAME),
  };
}

export function neuralMusicConfigured(provider: MusicGenProvider, apiKey?: string | null) {
  return provider !== "none" && Boolean(apiKey && apiKey.trim());
}

export function clampMusicDurationMs(value?: number | null): MusicDurationMs {
  const raw = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_MUSIC_DURATION_MS;
  const clamped = Math.max(15000, Math.min(120000, Math.round(raw)));
  let best: MusicDurationMs = DEFAULT_MUSIC_DURATION_MS;
  let distance = Number.POSITIVE_INFINITY;
  for (const option of MUSIC_DURATION_MS) {
    const next = Math.abs(option - clamped);
    if (next < distance) {
      best = option;
      distance = next;
    }
  }
  return best;
}

export function neuralCacheKey(input: {
  prompt: string;
  lyrics?: string | null;
  durationMs: number;
  instrumental: boolean;
  vocalStyle?: string | null;
  modelId: string;
}): string {
  return [
    input.prompt.trim(),
    (input.lyrics ?? "").trim(),
    String(input.durationMs),
    input.instrumental ? "1" : "0",
    (input.vocalStyle ?? "").trim().toLowerCase(),
    input.modelId,
  ].join("\u001f");
}

export function clearNeuralMusicCache() {
  neuralCache.clear();
}

function rememberNeural(key: string, value: NeuralMusicResult) {
  if (neuralCache.size >= CACHE_MAX) {
    const oldest = neuralCache.keys().next().value;
    if (oldest !== undefined) neuralCache.delete(oldest);
  }
  neuralCache.set(key, value);
}

function studioFallback(provider: MusicGenProvider, detail: string, modelId: string | null = null): NeuralMusicResult {
  return { engine: "studio", provider, audioBase64: null, mimeType: null, detail, modelId };
}

function toBase64(buffer: ArrayBuffer) {
  return Buffer.from(buffer).toString("base64");
}

export function vocalStylePhrase(vocalStyle?: string | null): string {
  const value = (vocalStyle ?? "").trim().toLowerCase();
  if (!value) return "expressive lead vocal";
  if (/soulful.?male|male/.test(value) && !/female|duet/.test(value)) return "soulful male lead vocal";
  if (/warm.?female|female/.test(value) && !/duet/.test(value)) return "warm female lead vocal";
  if (/gospel|satb|choir/.test(value)) return "gospel SATB choir";
  if (/ethereal|harmon/.test(value)) return "ethereal layered vocal harmonies";
  if (/duet/.test(value)) return "male and female vocal duet";
  return vocalStyle!.trim();
}

export function hasSectionMarkers(text: string): boolean {
  return /\[(verse|chorus|bridge|intro|outro|pre-?chorus|hook|refrain)[^\]]*\]/i.test(text);
}

export function shouldUseCompositionPlan(request: NeuralMusicRequest): boolean {
  const lyrics = (request.lyrics ?? "").trim();
  if (lyrics) return true;
  return hasSectionMarkers(request.prompt ?? "");
}

export function buildStudioPrompt(request: NeuralMusicRequest): string {
  const parts = [
    (request.prompt ?? "").trim(),
    request.title ? `Title: ${request.title}` : "",
    request.genre ? `Genre: ${request.genre}` : "",
    typeof request.bpm === "number" ? `${Math.round(request.bpm)} BPM` : "",
    request.key ? `Key: ${request.key}` : "",
    request.instrumental ? "Instrumental arrangement, no lead vocal." : `Vocal direction: ${vocalStylePhrase(request.vocalStyle)}.`,
    (request.lyrics ?? "").trim() ? `Lyrics:\n${request.lyrics!.trim()}` : "",
    "Commercial studio production, wide stereo mix, controlled low end, polished master.",
  ].filter(Boolean);
  return parts.join(". ").replace(/\.\s*\./g, ".").slice(0, 2000) || "Warm original studio arrangement with polished commercial production.";
}

function genreStyles(genre?: string | null, prompt?: string): string[] {
  const text = `${genre ?? ""} ${prompt ?? ""}`.toLowerCase();
  if (/cinematic|film score|orchestr/.test(text)) return ["cinematic score", "orchestral strings", "wide stereo image"];
  if (/r&b|rnb|neo-?soul|soul/.test(text)) return ["dark contemporary R&B", "neo-soul harmony", "warm electric piano"];
  if (/worship|choir|gospel/.test(text)) return ["modern worship", "SATB choir", "uplifting pads"];
  if (/lo-?fi|tape/.test(text)) return ["analog lo-fi tape", "dusty drums", "warm saturation"];
  if (/acoustic|ballad|folk/.test(text)) return ["acoustic ballad", "fingerpicked guitar", "intimate room tone"];
  if (/sleep|soundscape|ambient/.test(text)) return ["deep sleep soundscape", "soft evolving pads", "no percussion"];
  if (/synthwave|electronic|synth/.test(text)) return ["synthwave electronic", "analog synthesizers", "driving drum machine"];
  if (/classical|piano/.test(text)) return ["classical ensemble", "concert piano", "natural hall reverb"];
  return ["modern studio production", "balanced arrangement", "radio-ready mix"];
}

export function firstChunkStyles(request: NeuralMusicRequest): string[] {
  const styles = [
    ...genreStyles(request.genre, request.prompt),
    request.instrumental ? "instrumental, no vocals" : vocalStylePhrase(request.vocalStyle),
    typeof request.bpm === "number" ? `${Math.round(request.bpm)} BPM` : "steady studio tempo",
    request.key ? `${request.key} tonality` : "clear tonal center",
    "great production quality",
  ];
  const unique: string[] = [];
  for (const style of styles) {
    const clean = style.trim();
    if (clean && !unique.includes(clean)) unique.push(clean);
  }
  while (unique.length < 6) unique.push(["studio polish", "controlled dynamics", "wide stereo mix"][unique.length - 3] ?? "great production quality");
  return unique.slice(0, 7);
}

function splitLyricSections(lyrics: string): Array<{ label: string; text: string }> {
  const source = lyrics.trim();
  if (!source) return [{ label: "[Section]", text: source }];
  const marker = /\[(verse|chorus|bridge|intro|outro|pre-?chorus|hook|refrain)[^\]]*\]/gi;
  if (!marker.test(source)) {
    const lines = source.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    if (lines.length <= 4) return [{ label: "[Verse]", text: `[Verse]\n${source}` }];
    const mid = Math.ceil(lines.length / 2);
    return [
      { label: "[Verse]", text: `[Verse]\n${lines.slice(0, mid).join("\n")}` },
      { label: "[Chorus]", text: `[Chorus]\n${lines.slice(mid).join("\n")}` },
    ];
  }
  const parts: Array<{ label: string; text: string }> = [];
  const chunks = source.split(/(?=\[(?:verse|chorus|bridge|intro|outro|pre-?chorus|hook|refrain)[^\]]*\])/i).map((part) => part.trim()).filter(Boolean);
  for (const chunk of chunks) {
    const labelMatch = /^\[([^\]]+)\]/.exec(chunk);
    parts.push({ label: labelMatch ? `[${labelMatch[1]}]` : "[Section]", text: chunk });
  }
  return parts.length ? parts : [{ label: "[Verse]", text: `[Verse]\n${source}` }];
}

function distributeDurations(totalMs: number, count: number): number[] {
  const n = Math.max(1, count);
  const minChunk = 3000;
  const maxChunk = 120000;
  let usable = Math.max(minChunk * n, Math.min(maxChunk * n, totalMs));
  if (n * minChunk > totalMs && totalMs >= minChunk) {
    // Too many sections for the requested length: keep as many 3s chunks as fit.
    const fit = Math.max(1, Math.floor(totalMs / minChunk));
    return distributeDurations(totalMs, Math.min(n, fit));
  }
  const base = Math.floor(usable / n);
  const durations = Array.from({ length: n }, () => Math.max(minChunk, Math.min(maxChunk, base)));
  let drift = usable - durations.reduce((sum, value) => sum + value, 0);
  let index = 0;
  while (drift !== 0 && index < n * 4) {
    const slot = index % n;
    if (drift > 0 && durations[slot]! < maxChunk) {
      durations[slot]! += 1;
      drift -= 1;
    } else if (drift < 0 && durations[slot]! > minChunk) {
      durations[slot]! -= 1;
      drift += 1;
    }
    index += 1;
  }
  return durations;
}

export function buildCompositionPlan(request: NeuralMusicRequest, durationMs: number): CompositionPlan {
  const lyrics = ((request.lyrics ?? "").trim() || request.prompt || "").trim();
  let sections = splitLyricSections(lyrics);
  const maxChunks = Math.max(1, Math.min(30, Math.floor(durationMs / 3000)));
  if (sections.length > maxChunks) sections = sections.slice(0, maxChunks);
  const durations = distributeDurations(durationMs, sections.length);
  if (durations.length < sections.length) sections = sections.slice(0, durations.length);
  const leadStyles = firstChunkStyles(request);
  const followStyles = request.instrumental
    ? ["instrumental continuation", "consistent arrangement", "great production quality"]
    : [vocalStylePhrase(request.vocalStyle), "consistent arrangement", "great production quality"];
  const negative = request.instrumental ? ["vocals", "lyrics", "choir"] : ["lo-fi demo", "karaoke backing"];
  return {
    chunks: sections.map((section, index) => ({
      text: request.instrumental
        ? `${section.label}\n{instrumental arrangement}`
        : section.text.slice(0, 1800),
      duration_ms: durations[index] ?? durations[durations.length - 1] ?? 3000,
      positive_styles: index === 0 ? leadStyles : followStyles,
      negative_styles: negative,
      context_adherence: "high" as const,
    })),
  };
}

export function buildElevenLabsPromptBody(request: NeuralMusicRequest, modelId: string, durationMs: number) {
  return {
    prompt: buildStudioPrompt(request),
    model_id: modelId,
    music_length_ms: durationMs,
    force_instrumental: Boolean(request.instrumental),
  };
}

export function buildElevenLabsPlanBody(request: NeuralMusicRequest, modelId: string, durationMs: number) {
  return {
    composition_plan: buildCompositionPlan(request, durationMs),
    model_id: modelId,
  };
}

function elevenLabsDetail(status: number): string {
  if (status === 401) return "ElevenLabs 401: Invalid API key — using Studio Synth";
  if (status === 402) return "ElevenLabs 402: Music API requires a paid plan or credits — using Studio Synth";
  if (status === 403) return "ElevenLabs 403: Music API access denied — using Studio Synth";
  if (status === 429) return "ElevenLabs 429: Rate limited — using Studio Synth";
  return `ElevenLabs ${status}: Music API request failed — using Studio Synth`;
}

async function readErrorPayload(response: { json: () => Promise<unknown>; text: () => Promise<string> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    try {
      const text = await response.text();
      return text ? JSON.parse(text) as unknown : null;
    } catch {
      return null;
    }
  }
}

export function extractPromptSuggestion(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as Record<string, unknown>;
  const detail = row.detail;
  const buckets: unknown[] = [row, detail];
  if (detail && typeof detail === "object") buckets.push((detail as Record<string, unknown>).data);
  for (const bucket of buckets) {
    if (!bucket || typeof bucket !== "object") continue;
    const item = bucket as Record<string, unknown>;
    const status = typeof item.status === "string" ? item.status : typeof item.code === "string" ? item.code : "";
    const suggestion = item.prompt_suggestion ?? (item.data && typeof item.data === "object" ? (item.data as Record<string, unknown>).prompt_suggestion : undefined);
    if ((status === "bad_prompt" || suggestion) && typeof suggestion === "string" && suggestion.trim()) {
      return suggestion.trim().slice(0, 2000);
    }
  }
  return null;
}

async function postElevenLabs(body: Record<string, unknown>, apiKey: string, fetchImpl: NeuralFetch) {
  return fetchImpl(ELEVENLABS_MUSIC_URL, {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify(body),
  });
}

async function renderElevenLabs(
  request: NeuralMusicRequest,
  apiKey: string,
  modelId: string,
  fetchImpl: NeuralFetch,
): Promise<NeuralMusicResult> {
  const durationMs = clampMusicDurationMs(request.durationMs ?? (typeof request.durationSec === "number" ? request.durationSec * 1000 : DEFAULT_MUSIC_DURATION_MS));
  const planMode = shouldUseCompositionPlan(request);
  let body: Record<string, unknown> = planMode
    ? buildElevenLabsPlanBody(request, modelId, durationMs)
    : buildElevenLabsPromptBody(request, modelId, durationMs);

  let response = await postElevenLabs(body, apiKey, fetchImpl);
  if (!response.ok && (response.status === 400 || response.status === 422)) {
    const payload = await readErrorPayload(response);
    const suggestion = extractPromptSuggestion(payload);
    if (suggestion) {
      body = {
        prompt: suggestion,
        model_id: modelId,
        music_length_ms: durationMs,
        force_instrumental: Boolean(request.instrumental),
      };
      response = await postElevenLabs(body, apiKey, fetchImpl);
    } else {
      return studioFallback("elevenlabs", elevenLabsDetail(response.status), modelId);
    }
  }

  if (!response.ok) return studioFallback("elevenlabs", elevenLabsDetail(response.status), modelId);
  const audio = await response.arrayBuffer();
  if (!audio.byteLength) return studioFallback("elevenlabs", "ElevenLabs returned empty audio — using Studio Synth", modelId);
  return {
    engine: "neural",
    provider: "elevenlabs",
    audioBase64: toBase64(audio),
    mimeType: "audio/mpeg",
    detail: `Rendered with ElevenLabs · ${modelId}`,
    modelId,
  };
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
  return { engine: "neural", provider: "replicate", audioBase64: toBase64(await audio.arrayBuffer()), mimeType: "audio/wav", detail: "Rendered with the Replicate neural music provider.", modelId: null };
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
  return { engine: "neural", provider: "stable_audio", audioBase64: toBase64(audio), mimeType: "audio/mpeg", detail: "Rendered with the Stable Audio neural music provider.", modelId: null };
}

export async function renderNeuralMusic(
  request: NeuralMusicRequest,
  options: {
    provider?: string | null;
    apiKey?: string | null;
    modelId?: string | null;
    fetchImpl?: NeuralFetch;
    env?: MusicStudioEnv;
  } = {},
): Promise<NeuralMusicResult> {
  const resolved = options.env ? resolveMusicStudioConfig(options.env) : null;
  const provider = resolveMusicGenProvider(options.provider ?? resolved?.provider ?? "none");
  const apiKey = (options.apiKey ?? resolved?.apiKey ?? "").trim();
  const modelId = (options.modelId ?? resolved?.modelId ?? DEFAULT_ELEVENLABS_MODEL).trim() || DEFAULT_ELEVENLABS_MODEL;
  if (request.renderMode === "studio") {
    return studioFallback(provider === "none" ? "none" : provider, "Studio draft uses the live studio synthesizer.", modelId);
  }
  if (!neuralMusicConfigured(provider, apiKey)) {
    return studioFallback(provider, "Using the live studio synthesizer. No neural music provider is configured.", modelId);
  }
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as NeuralFetch);
  const durationMs = clampMusicDurationMs(request.durationMs ?? (typeof request.durationSec === "number" ? request.durationSec * 1000 : DEFAULT_MUSIC_DURATION_MS));
  const cacheKey = neuralCacheKey({
    prompt: request.prompt,
    lyrics: request.lyrics,
    durationMs,
    instrumental: Boolean(request.instrumental),
    vocalStyle: request.vocalStyle,
    modelId,
  });
  if (provider === "elevenlabs") {
    const cached = neuralCache.get(cacheKey);
    if (cached?.audioBase64) return cached;
  }
  const prompt = request.prompt.trim().slice(0, 2000) || "warm original studio arrangement";
  try {
    let result: NeuralMusicResult;
    if (provider === "elevenlabs") result = await renderElevenLabs({ ...request, prompt, durationMs }, apiKey, modelId, fetchImpl);
    else if (provider === "replicate") result = await renderReplicate(prompt.slice(0, 400), apiKey, fetchImpl);
    else if (provider === "stable_audio") result = await renderStableAudio(prompt.slice(0, 400), apiKey, fetchImpl);
    else result = studioFallback(provider, "Using the live studio synthesizer.", modelId);
    if (result.engine === "neural" && result.audioBase64 && provider === "elevenlabs") rememberNeural(cacheKey, result);
    return result;
  } catch {
    return studioFallback(provider, "Neural music provider failed; using the live studio synthesizer.", modelId);
  }
}
