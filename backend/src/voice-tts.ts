import { createHash } from "node:crypto";
import { estimateTokens, meterUsage } from "./usage-meter.js";

/**
 * Sophia's speaking voice: cloud neural text-to-speech served through the backend.
 *
 * The phone sends one sentence (or a few) at a time; the server shapes the text for the ear
 * (no markdown, emoji or URLs, natural contractions, pauses where a person would breathe),
 * picks a delivery from the content (warm, cheerful, empathetic, excited, calm), and asks the
 * provider for expressive speech in the right language and a voice that matches the avatar.
 *
 * Providers are pluggable via env (see docs/voice.md):
 *  - "xai":    POST {base}/tts on the same xAI key as the chat model (natural, Arabic + English,
 *              inline speech tags, per-character timestamps for real lip sync).
 *  - "openai": any OpenAI-compatible POST {base}/audio/speech (instructions steer the delivery).
 *  - "off":    no cloud voice; the phone uses its on-device voice.
 */

export type TtsProviderId = "xai" | "openai" | "off";
export type VoicePersona = "masculine" | "feminine";
export type SpeechStyle = "warm" | "cheerful" | "empathetic" | "excited" | "calm";

export type TtsConfig = {
  provider: TtsProviderId;
  apiKey?: string;
  baseUrl: string;
  /** Voice for the masculine avatar (the default persona). */
  voice: string;
  /** Voice for a feminine avatar. */
  voiceFeminine: string;
  /** Model name, OpenAI-compatible providers only. */
  model: string;
  /** BCP-47-ish language sent for Arabic text. */
  arabicLanguage: string;
  /** Characters a single user may synthesize per UTC day (cache hits are free). */
  dailyChars: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type TtsRequest = {
  text: string;
  language?: string;
  persona?: VoicePersona;
  emotion?: string;
};

export type TtsAudio = {
  audio: Buffer;
  mime: string;
  /** Spoken text, one entry per grapheme, when the provider reports timing. */
  chars?: string[];
  /** Start time in seconds of each entry in chars. */
  times?: number[];
  duration?: number;
  voice: string;
  language: string;
  style: SpeechStyle;
  provider: TtsProviderId;
};

export class TtsError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

const DEFAULTS = {
  xai: { baseUrl: "https://api.x.ai/v1", voice: "rex", voiceFeminine: "ara", model: "" },
  openai: { baseUrl: "https://api.openai.com/v1", voice: "ash", voiceFeminine: "coral", model: "gpt-4o-mini-tts" },
} as const;

function clean(value: string | undefined) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().replace(/^["']+|["']+$/g, "").replace(/^Bearer\s+/i, "");
  return trimmed || undefined;
}

/** Resolve the voice config from env-like values. The model key is reused unless a TTS key is set. */
export function resolveTtsConfig(values: Record<string, string | undefined>): TtsConfig {
  const requested = clean(values.SOPHIA_TTS_PROVIDER)?.toLowerCase();
  const provider: TtsProviderId = requested === "off" || requested === "openai" || requested === "xai" ? requested : "xai";
  const defaults = provider === "openai" ? DEFAULTS.openai : DEFAULTS.xai;
  const ownKey = clean(values.SOPHIA_TTS_API_KEY);
  const modelBase = clean(values.SOPHIA_MODEL_BASE_URL);
  const modelIsXai = !modelBase || /(^|\.)x\.ai$/i.test(safeHost(modelBase));
  // The chat model key only fits the xAI voice when the chat model itself is on xAI.
  const apiKey = ownKey ?? (provider === "xai" && modelIsXai ? clean(values.SOPHIA_MODEL_API_KEY) : undefined);
  const baseUrl = (clean(values.SOPHIA_TTS_BASE_URL) ?? defaults.baseUrl).replace(/\/+$/, "");
  const daily = Number(clean(values.SOPHIA_TTS_DAILY_CHARS) ?? "");
  return {
    provider,
    apiKey,
    baseUrl,
    voice: clean(values.SOPHIA_TTS_VOICE) ?? defaults.voice,
    voiceFeminine: clean(values.SOPHIA_TTS_VOICE_FEMININE) ?? defaults.voiceFeminine,
    model: clean(values.SOPHIA_TTS_MODEL) ?? defaults.model,
    arabicLanguage: clean(values.SOPHIA_TTS_ARABIC_LANGUAGE) ?? "ar-SA",
    dailyChars: Number.isFinite(daily) && daily > 0 ? Math.floor(daily) : 60_000,
  };
}

function safeHost(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function ttsAvailable(config: TtsConfig) {
  return config.provider !== "off" && Boolean(config.apiKey) && config.baseUrl.startsWith("https://");
}

// ---------------------------------------------------------------------------------------------
// Text shaped for the ear

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

export function detectLanguage(text: string, requested: string | undefined, arabicLanguage: string) {
  const asked = (requested ?? "").trim();
  if (asked && asked.toLowerCase() !== "auto") {
    if (/^ar\b/i.test(asked)) return /^ar-[A-Z]{2}$/i.test(asked) ? asked : arabicLanguage;
    return asked.slice(0, 12);
  }
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (!letters) return "en";
  const arabic = [...letters].filter((c) => ARABIC.test(c)).length;
  return arabic / [...letters].length >= 0.3 ? arabicLanguage : "en";
}

const CONTRACTIONS: [RegExp, string][] = [
  [/\bI am\b/g, "I'm"],
  [/\bI will\b/g, "I'll"],
  [/\bI would\b/g, "I'd"],
  [/\bI have (?=(been|got|done|seen|made|found|heard|had|never|always|just|already)\b)/g, "I've "],
  [/\byou are\b/gi, "you're"],
  [/\bwe are\b/gi, "we're"],
  [/\bthey are\b/gi, "they're"],
  [/\byou will\b/gi, "you'll"],
  [/\bwe will\b/gi, "we'll"],
  [/\bit is\b/gi, "it's"],
  [/\bthat is\b/gi, "that's"],
  [/\bthere is\b/gi, "there's"],
  [/\bwhat is\b/gi, "what's"],
  [/\blet us\b/gi, "let's"],
  [/\bdo not\b/gi, "don't"],
  [/\bdoes not\b/gi, "doesn't"],
  [/\bdid not\b/gi, "didn't"],
  [/\bis not\b/gi, "isn't"],
  [/\bare not\b/gi, "aren't"],
  [/\bwas not\b/gi, "wasn't"],
  [/\bcannot\b/gi, "can't"],
  [/\bcould not\b/gi, "couldn't"],
  [/\bwould not\b/gi, "wouldn't"],
  [/\bshould not\b/gi, "shouldn't"],
  [/\bwill not\b/gi, "won't"],
  [/\bhave not\b/gi, "haven't"],
];

function keepCase(match: string, replacement: string) {
  return /^[A-Z]/.test(match) ? replacement.charAt(0).toUpperCase() + replacement.slice(1) : replacement;
}

/**
 * Turn a chat reply into something a person would say out loud. Never invents content: it only
 * removes what can't be spoken (markdown, emoji, links, code) and softens written stiffness.
 */
export function speakableText(input: string, language = "en") {
  let text = input
    .replace(/\u0060\u0060\u0060[\s\S]*?\u0060\u0060\u0060/g, " ")
    .replace(/\u0060([^\u0060]*)\u0060/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/www\.\S+/gi, " ")
    .replace(/<[^>]{1,40}>/g, " ")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+•]|\d+[.)])[ \t]+(.*)$/gm, (_m, item: string) => (/[.!?…؟]$/.test(item.trim()) ? item : item + "."))
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?]|$)/g, "$1$2")
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu, " ")
    .replace(/[\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, "")
    .replace(/[|~^#*_\\]/g, " ")
    .replace(/\s*&\s*/g, language.startsWith("ar") ? " و " : " and ")
    .replace(/(\d)\s*%/g, language.startsWith("ar") ? "$1 بالمئة" : "$1 percent")
    .replace(/\s*—\s*|\s+–\s+/g, ", ")
    .replace(/\s*\n{2,}\s*/g, ". ")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+([,.!?;:؟،])/g, "$1")
    .replace(/([.!?])\.+(?=\s|$)/g, "$1")
    .replace(/,\s*\./g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!language.startsWith("ar")) {
    for (const [pattern, replacement] of CONTRACTIONS) text = text.replace(pattern, (m) => keepCase(m, replacement));
  }
  return text.replace(/^[,.;:\s]+/, "").trim();
}

const EMOTION_STYLE: Record<string, SpeechStyle> = {
  happy: "cheerful",
  joy: "cheerful",
  cheerful: "cheerful",
  playful: "cheerful",
  amused: "cheerful",
  excited: "excited",
  proud: "excited",
  surprised: "excited",
  celebrate: "excited",
  sad: "empathetic",
  concerned: "empathetic",
  empathetic: "empathetic",
  sorry: "empathetic",
  worried: "empathetic",
  caring: "empathetic",
  calm: "calm",
  thoughtful: "calm",
  thinking: "calm",
  serious: "calm",
  neutral: "warm",
  warm: "warm",
  friendly: "warm",
};

const EMPATHY = /\b(sorry|that's (hard|tough|rough)|i understand|i hear you|must be|it's okay|take care|loss|grief|stress(ed|ful)?|anxious|worried|hurt|sad|lonely|tired|overwhelm\w*)\b|آسف|أنا آسف|معك|الله يصبرك|حزين|صعب|سلامتك/i;
const EXCITED = /\b(congrat\w*|amazing|awesome|incredible|fantastic|huge|you did it|let's go|woo+|wow|yay)\b|مبروك|رائع|ممتاز|واو|يا سلام/i;
const CHEERFUL = /\b(great|glad|happy|love|fun|nice|perfect|good news|of course|sure thing|haha|lol)\b|تمام|حلو|أكيد|يسعدني|بكل سرور|هه+/i;
const CALM = /\b(step|first|then|next|here's how|note that|make sure|remember)\b|أولا|ثم|بعدين|خطوة/i;

/** Pick a delivery: the avatar's emotion when it has one, otherwise read the content. */
export function pickStyle(text: string, emotion?: string): SpeechStyle {
  const named = emotion ? EMOTION_STYLE[emotion.trim().toLowerCase()] : undefined;
  if (named && named !== "warm") return named;
  if (EMPATHY.test(text)) return "empathetic";
  const bangs = (text.match(/!/g) ?? []).length;
  if (EXCITED.test(text) && bangs > 0) return "excited";
  if (EXCITED.test(text) || CHEERFUL.test(text) || bangs > 0) return "cheerful";
  if (CALM.test(text)) return "calm";
  return named ?? "warm";
}

const STYLE_SPEED: Record<SpeechStyle, number> = {
  warm: 1.0,
  cheerful: 1.04,
  excited: 1.08,
  empathetic: 0.93,
  calm: 0.96,
};

const STYLE_INSTRUCTIONS: Record<SpeechStyle, string> = {
  warm: "Speak like a warm, kind friend who genuinely means every word. Natural, relaxed, smiling slightly.",
  cheerful: "Speak with bright, genuine cheer and a light smile in your voice, like good news between friends.",
  excited: "Speak with real excitement and energy, celebrating with the listener, without shouting.",
  empathetic: "Speak softly and gently, slower, with real care and understanding, like comforting a close friend.",
  calm: "Speak calmly and clearly, steady and reassuring, like explaining something to a friend.",
};

export function styleSpeed(style: SpeechStyle) {
  return STYLE_SPEED[style];
}

/**
 * xAI speech tags: a breath where the writer paused, a laugh where they laughed, and a soft
 * delivery for comfort. Only well-known tags are used so nothing is read out literally.
 */
export function xaiTagged(text: string, style: SpeechStyle) {
  let tagged = text
    .replace(/(\.\.\.|…)\s*/g, " [pause] ")
    .replace(/\b(ha(ha)+|lol|hehe)\b[.!]?/gi, "[laugh]")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (style === "empathetic") tagged = "<soft>" + tagged + "</soft>";
  return tagged;
}

// ---------------------------------------------------------------------------------------------
// Cache

export function ttsCacheKey(parts: { provider: string; voice: string; language: string; style: string; text: string; model?: string }) {
  return createHash("sha256")
    .update([parts.provider, parts.model ?? "", parts.voice, parts.language, parts.style, parts.text].join("\u0000"))
    .digest("hex");
}

/** Small in-process LRU by total audio bytes. Repeated lines (greetings, interview questions) cost nothing. */
export class TtsCache {
  private entries = new Map<string, TtsAudio>();
  private bytes = 0;
  constructor(private readonly maxBytes = 48 * 1024 * 1024) {}

  get(key: string) {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(key: string, value: TtsAudio) {
    if (value.audio.length > this.maxBytes / 4) return;
    const old = this.entries.get(key);
    if (old) {
      this.bytes -= old.audio.length;
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    this.bytes += value.audio.length;
    for (const [oldest, entry] of this.entries) {
      if (this.bytes <= this.maxBytes) break;
      this.entries.delete(oldest);
      this.bytes -= entry.audio.length;
    }
  }

  get size() {
    return this.entries.size;
  }
}

// ---------------------------------------------------------------------------------------------
// Providers

type Prepared = { spoken: string; language: string; style: SpeechStyle; voice: string; speed: number };

export function prepareSpeech(config: TtsConfig, input: TtsRequest): Prepared {
  const language = detectLanguage(input.text, input.language, config.arabicLanguage);
  const spoken = speakableText(input.text, language);
  const style = pickStyle(spoken, input.emotion);
  const voice = input.persona === "feminine" ? config.voiceFeminine : config.voice;
  return { spoken, language, style, voice, speed: styleSpeed(style) };
}

async function fetchWithTimeout(config: TtsConfig, url: string, init: RequestInit) {
  const doFetch = config.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 20_000);
  try {
    return await doFetch(url, { ...init, signal: controller.signal });
  } catch {
    throw new TtsError("Sophia's voice service didn't answer.", 502, "tts_unreachable");
  } finally {
    clearTimeout(timer);
  }
}

async function failure(response: Response): Promise<never> {
  const status = response.status;
  await response.text().catch(() => "");
  if (status === 401 || status === 403) throw new TtsError("Sophia's voice key was rejected.", 502, "tts_auth");
  if (status === 429) throw new TtsError("Sophia's voice is busy. Try again in a moment.", 503, "tts_busy");
  throw new TtsError("Sophia's voice service failed (" + status + ").", 502, "tts_failed");
}

type TimestampEnvelope = {
  audio?: string;
  audio_timestamps?: { graph_chars?: unknown; graph_times?: unknown };
  duration?: unknown;
};

/** xAI's JSON envelope: base64 audio plus per-grapheme start/end times. */
export function parseXaiTimestamps(body: TimestampEnvelope) {
  const audio = typeof body.audio === "string" ? Buffer.from(body.audio, "base64") : undefined;
  const chars = Array.isArray(body.audio_timestamps?.graph_chars) ? (body.audio_timestamps!.graph_chars as unknown[]) : [];
  const spans = Array.isArray(body.audio_timestamps?.graph_times) ? (body.audio_timestamps!.graph_times as unknown[]) : [];
  const okChars: string[] = [];
  const okTimes: number[] = [];
  for (let i = 0; i < Math.min(chars.length, spans.length); i += 1) {
    const span = spans[i];
    const start = Array.isArray(span) ? Number(span[0]) : Number(span);
    if (typeof chars[i] !== "string" || !Number.isFinite(start)) continue;
    okChars.push(chars[i] as string);
    okTimes.push(Math.max(0, start));
  }
  const duration = Number(body.duration);
  return {
    audio,
    chars: okChars.length ? okChars : undefined,
    times: okChars.length ? okTimes : undefined,
    duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
  };
}

async function synthesizeXai(config: TtsConfig, p: Prepared): Promise<Omit<TtsAudio, "voice" | "language" | "style" | "provider">> {
  const body = (withTimestamps: boolean) => JSON.stringify({
    text: xaiTagged(p.spoken, p.style),
    voice_id: p.voice,
    language: p.language,
    speed: p.speed,
    output_format: { codec: "mp3", sample_rate: 24000, bit_rate: 64000 },
    text_normalization: true,
    ...(withTimestamps ? { with_timestamps: true } : {}),
  });
  const headers = { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json" };
  let response = await fetchWithTimeout(config, config.baseUrl + "/tts", { method: "POST", headers, body: body(true) });
  if (response.status === 400 || response.status === 422) {
    // Older deployments may not know with_timestamps: plain audio still beats the robot voice.
    await response.text().catch(() => "");
    response = await fetchWithTimeout(config, config.baseUrl + "/tts", { method: "POST", headers, body: body(false) });
  }
  if (!response.ok) return failure(response);
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("json")) {
    const parsed = parseXaiTimestamps((await response.json().catch(() => ({}))) as TimestampEnvelope);
    if (!parsed.audio?.length) throw new TtsError("Sophia's voice came back empty.", 502, "tts_empty");
    return { audio: parsed.audio, mime: "audio/mpeg", chars: parsed.chars, times: parsed.times, duration: parsed.duration };
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new TtsError("Sophia's voice came back empty.", 502, "tts_empty");
  return { audio, mime: type.startsWith("audio/") ? type.split(";")[0] : "audio/mpeg" };
}

async function synthesizeOpenAi(config: TtsConfig, p: Prepared): Promise<Omit<TtsAudio, "voice" | "language" | "style" | "provider">> {
  const language = p.language.startsWith("ar") ? " Speak in natural Arabic." : "";
  const response = await fetchWithTimeout(config, config.baseUrl + "/audio/speech", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      voice: p.voice,
      input: p.spoken,
      instructions: STYLE_INSTRUCTIONS[p.style] + language,
      response_format: "mp3",
      speed: p.speed,
    }),
  });
  if (!response.ok) return failure(response);
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new TtsError("Sophia's voice came back empty.", 502, "tts_empty");
  return { audio, mime: "audio/mpeg" };
}

// ---------------------------------------------------------------------------------------------
// Synthesis with cache, daily budget and metering

export type DailyBudget = Map<string, { day: string; chars: number }>;

export async function synthesizeSpeech(input: TtsRequest & {
  userId: string;
  config: TtsConfig;
  cache: TtsCache;
  budget: DailyBudget;
  now?: Date;
}): Promise<TtsAudio & { cached: boolean }> {
  const { config } = input;
  if (!ttsAvailable(config)) throw new TtsError("Sophia's cloud voice isn't set up on this server.", 503, "tts_unavailable");
  const p = prepareSpeech(config, input);
  if (!p.spoken.replace(/[\p{P}\s]/gu, "")) throw new TtsError("Nothing to say.", 400, "tts_empty_text");
  const key = ttsCacheKey({ provider: config.provider, model: config.model, voice: p.voice, language: p.language, style: p.style, text: p.spoken });
  const hit = input.cache.get(key);
  if (hit) return { ...hit, cached: true };

  const day = (input.now ?? new Date()).toISOString().slice(0, 10);
  const used = input.budget.get(input.userId);
  const spent = used && used.day === day ? used.chars : 0;
  if (spent + p.spoken.length > config.dailyChars) {
    throw new TtsError("Sophia's voice has talked a lot today. She'll use the phone's voice until tomorrow.", 429, "tts_daily_limit");
  }

  const result = config.provider === "openai" ? await synthesizeOpenAi(config, p) : await synthesizeXai(config, p);
  input.budget.set(input.userId, { day, chars: spent + p.spoken.length });
  if (input.budget.size > 20_000) {
    for (const [user, entry] of input.budget) if (entry.day !== day) input.budget.delete(user);
  }
  meterUsage({
    feature: "voice:tts",
    kind: "ai",
    calls: 1,
    inputTokens: estimateTokens(p.spoken.length),
    estimated: true,
    bytes: result.audio.length,
    userId: input.userId,
  });
  const audio: TtsAudio = { ...result, voice: p.voice, language: p.language, style: p.style, provider: config.provider };
  input.cache.set(key, audio);
  return { ...audio, cached: false };
}
