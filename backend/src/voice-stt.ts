import { meterUsage } from "./usage-meter.js";

/**
 * Cloud Speech-to-Text for Sophia & Oscar voice conversations.
 *
 * Providers (pluggable via env, zero fake fallback):
 *  - "elevenlabs": POST https://api.elevenlabs.io/v1/speech-to-text (Scribe v1/v2; reuses ELEVENLABS_API_KEY)
 *  - "openai":     POST {base}/audio/transcriptions (Whisper / gpt-4o-mini-transcribe compatible)
 *  - "off":        disabled (returns honest 503 stt_unconfigured)
 */

export type SttProviderId = "elevenlabs" | "openai" | "off";

export type SttConfig = {
  provider: SttProviderId;
  apiKey?: string;
  baseUrl: string;
  model: string;
  /** Audio seconds a single user may transcribe per UTC day. */
  dailySeconds: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type SttRequest = {
  /** Base64-encoded audio bytes (m4a, mp3, wav, webm, ogg, mp4). */
  audio: string;
  mime?: string;
  language?: string;
};

export type SttResult = {
  text: string;
  language: string | null;
  provider: SttProviderId;
  durationSeconds?: number;
};

export type DailySttBudget = Map<string, { day: string; seconds: number }>;

export class SttError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

export const MAX_STT_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

const DEFAULTS = {
  elevenlabs: { baseUrl: "https://api.elevenlabs.io/v1", model: "scribe_v1" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "whisper-1" },
} as const;

function clean(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().replace(/^["']+|["']+$/g, "").replace(/^Bearer\s+/i, "");
  return trimmed || undefined;
}

export function resolveSttConfig(values: Record<string, string | undefined>): SttConfig {
  const requested = clean(values.SOPHIA_STT_PROVIDER)?.toLowerCase();
  const elevenKey = clean(values.SOPHIA_STT_API_KEY) ?? clean(values.ELEVENLABS_API_KEY) ?? clean(values.SOPHIA_MUSIC_GEN_API_KEY);
  const openaiKey = clean(values.SOPHIA_STT_API_KEY) ?? clean(values.OPENAI_API_KEY);
  const daily = Number(clean(values.SOPHIA_STT_DAILY_SECONDS) ?? "");
  const dailySeconds = Number.isFinite(daily) && daily > 0 ? Math.floor(daily) : 1_800;

  if (requested === "off") {
    return { provider: "off", apiKey: undefined, baseUrl: DEFAULTS.elevenlabs.baseUrl, model: "", dailySeconds };
  }

  let provider: SttProviderId;
  if (requested === "openai" || requested === "elevenlabs") {
    provider = requested;
  } else if (elevenKey) {
    provider = "elevenlabs";
  } else if (openaiKey) {
    provider = "openai";
  } else {
    provider = "elevenlabs";
  }

  const defaults = provider === "openai" ? DEFAULTS.openai : DEFAULTS.elevenlabs;
  const apiKey = provider === "openai" ? openaiKey : elevenKey;
  const baseUrl = (clean(values.SOPHIA_STT_BASE_URL) ?? defaults.baseUrl).replace(/\/+$/, "");
  const model = clean(values.SOPHIA_STT_MODEL) ?? defaults.model;

  return { provider, apiKey, baseUrl, model, dailySeconds };
}

export function sttAvailable(config: SttConfig): boolean {
  return config.provider !== "off" && Boolean(config.apiKey) && config.baseUrl.startsWith("https://");
}

function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("wav")) return "wav";
  if (lower.includes("webm")) return "webm";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("mp4") || lower.includes("m4a") || lower.includes("aac")) return "m4a";
  return "m4a";
}

function normalizeLanguageCode(lang?: string): string | undefined {
  if (!lang) return undefined;
  const code = lang.trim().toLowerCase().split(/[-_]/)[0];
  return code && /^[a-z]{2,3}$/.test(code) ? code : undefined;
}

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function checkAndAddBudget(budget: DailySttBudget, userId: string, estimatedSeconds: number, limit: number, now: Date) {
  const day = utcDay(now);
  const current = budget.get(userId);
  const used = current && current.day === day ? current.seconds : 0;
  if (used + estimatedSeconds > limit) {
    throw new SttError("Daily voice transcription limit reached. Try again tomorrow or type your message.", 429, "stt_budget");
  }
  budget.set(userId, { day, seconds: used + estimatedSeconds });
}

function mapProviderFailure(status: number): never {
  if (status === 401 || status === 403) throw new SttError("Voice transcription key was rejected.", 502, "stt_auth");
  if (status === 429) throw new SttError("Voice transcription is busy. Try again in a moment.", 503, "stt_busy");
  throw new SttError(`Voice transcription failed (${status}).`, 502, "stt_failed");
}

export async function transcribeSpeech(input: SttRequest & {
  userId: string;
  config: SttConfig;
  budget: DailySttBudget;
  now?: Date;
}): Promise<SttResult> {
  const { config, budget, userId } = input;
  if (!sttAvailable(config) || !config.apiKey) {
    throw new SttError("Cloud voice transcription isn't configured on this server yet.", 503, "stt_unconfigured");
  }

  const rawBase64 = input.audio.replace(/^data:[^;]+;base64,/, "").trim();
  if (!rawBase64) {
    throw new SttError("No audio was recorded.", 400, "stt_bad_request");
  }
  const bytes = Buffer.from(rawBase64, "base64");
  if (bytes.length < 16) {
    throw new SttError("Recording was too short to transcribe.", 400, "stt_bad_request");
  }
  if (bytes.length > MAX_STT_AUDIO_BYTES) {
    throw new SttError("Voice recording is too long (10 MB max).", 413, "stt_too_large");
  }

  // Rough conservative estimate (~16 KB/sec for compressed m4a/aac, min 1s)
  const estimatedSeconds = Math.max(1, Math.min(600, Math.ceil(bytes.length / 16_000)));
  const now = input.now ?? new Date();
  checkAndAddBudget(budget, userId, estimatedSeconds, config.dailySeconds, now);

  const mime = (input.mime && /^audio\/[a-z0-9.+-]+$/i.test(input.mime.trim())) ? input.mime.trim() : "audio/m4a";
  const ext = extensionForMime(mime);
  const lang = normalizeLanguageCode(input.language);
  const fetchImpl = config.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 25_000);

  try {
    const form = new FormData();
    const blob = new Blob([bytes], { type: mime });
    form.append("file", blob, `voice.${ext}`);

    let response: Response;
    if (config.provider === "elevenlabs") {
      form.append("model_id", config.model || DEFAULTS.elevenlabs.model);
      if (lang) form.append("language_code", lang);
      response = await fetchImpl(`${config.baseUrl}/speech-to-text`, {
        method: "POST",
        headers: { "xi-api-key": config.apiKey },
        body: form,
        signal: controller.signal,
      });
    } else {
      form.append("model", config.model || DEFAULTS.openai.model);
      if (lang) form.append("language", lang);
      response = await fetchImpl(`${config.baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}` },
        body: form,
        signal: controller.signal,
      });
    }

    if (!response.ok) mapProviderFailure(response.status);
    const body = (await response.json().catch(() => ({}))) as {
      text?: unknown;
      language_code?: unknown;
      language?: unknown;
      duration?: unknown;
    };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const detectedLanguage =
      typeof body.language_code === "string" ? body.language_code
      : typeof body.language === "string" ? body.language
      : lang ?? null;
    const durationSeconds = typeof body.duration === "number" && Number.isFinite(body.duration) ? body.duration : undefined;

    meterUsage({
      feature: "voice:stt",
      kind: "ai",
      calls: 1,
      inputTokens: Math.ceil((durationSeconds ?? estimatedSeconds) * 25),
      outputTokens: Math.ceil(text.length / 4),
      estimated: true,
    });

    return { text, language: detectedLanguage, provider: config.provider, ...(durationSeconds !== undefined ? { durationSeconds } : {}) };
  } catch (error) {
    if (error instanceof SttError) throw error;
    throw new SttError("Voice transcription service didn't answer.", 502, "stt_unreachable");
  } finally {
    clearTimeout(timer);
  }
}
