/**
 * Generate a similar image from a chat photo using the configured cloud AI
 * provider (xAI vision + xAI image generation), with mandatory dual-stage
 * safety moderation on both the source image and the generated result.
 *
 * Fail-closed policy:
 * - If the source image or the generated output is classified as adult/sexual
 *   (18+) content, or depicts a minor in an unsafe/inappropriate context, or
 *   if moderation cannot parse a clear safe verdict, generation is refused
 *   with code "image_restricted".
 * - Never generates sexual or explicit content.
 */

import { consumeRateLimit, pruneRateLimits, type RateBucket } from "./rate-limit.js";
import { callSophiaModel, type ChatMessage, type SophiaLogger } from "./sophia-model.js";
import { MediaError, XaiMediaProvider, type AspectRatio, type MediaProvider } from "./sophia-media.js";
import { sniffImageType } from "./studio-sketch.js";
import { parseModelJson } from "./theme-generate.js";

export const SIMILAR_IMAGE_LIMIT = 12;
export const SIMILAR_IMAGE_WINDOW_MS = 60 * 60 * 1000;
/** Max base64 data URL length (~3 MB image). */
export const SIMILAR_IMAGE_MAX_CHARS = 4_200_000;

export const RESTRICTED_IMAGE_MESSAGE =
  "This image is restricted and cannot be used to generate similar images.";

export type SimilarImageErrorCode =
  | "image_restricted"
  | "invalid_image"
  | "media_unconfigured"
  | "media_rate_limited"
  | "media_credits"
  | "media_failed";

export class SimilarImageError extends Error {
  constructor(
    public readonly code: SimilarImageErrorCode,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "SimilarImageError";
  }
}

export type ModerationSourceVerdict = {
  safe: boolean;
  adultOrSexual: boolean;
  unsafeMinor: boolean;
  reason?: string;
  prompt?: string;
};

export type ModerationOutputVerdict = {
  safe: boolean;
  adultOrSexual: boolean;
  unsafeMinor: boolean;
  reason?: string;
};

export type VisionClassifier = {
  analyzeSource(imageDataUrl: string, hint?: string): Promise<ModerationSourceVerdict>;
  moderateOutput(imageDataUrl: string): Promise<ModerationOutputVerdict>;
};

export type SimilarImageDeps = {
  provider: MediaProvider;
  classifier: VisionClassifier;
  buckets?: Map<string, RateBucket>;
  now?: () => number;
  log?: SophiaLogger;
};

const DATA_URL_PATTERN = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

export function normalizeImageDataUrl(raw: unknown): { ok: true; dataUrl: string; mime: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "Provide a JPEG, PNG, or WebP photo." };
  }
  if (raw.length > SIMILAR_IMAGE_MAX_CHARS) {
    return { ok: false, error: "That photo is too large to process." };
  }
  const comma = raw.indexOf(",");
  const head = comma > 0 ? raw.slice(0, comma).toLowerCase().replace(/\s+/g, "") : "";
  if (!/^data:image\/(jpeg|jpg|png|webp);base64$/.test(head)) {
    return { ok: false, error: "Provide a JPEG, PNG, or WebP photo." };
  }
  const b64 = raw.slice(comma + 1).replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const normalized = head + "," + padded;
  if (!DATA_URL_PATTERN.test(normalized)) {
    return { ok: false, error: "Provide a JPEG, PNG, or WebP photo." };
  }
  const bytes = Buffer.from(padded, "base64");
  if (bytes.byteLength < 16) {
    return { ok: false, error: "The photo could not be read." };
  }
  const real = sniffImageType(bytes);
  if (!real) {
    return { ok: false, error: "The photo could not be read as a valid JPEG, PNG, or WebP image." };
  }
  const mime = "image/" + real;
  return { ok: true, dataUrl: `data:${mime};base64,${padded}`, mime };
}

const SOURCE_ANALYSIS_SYSTEM = [
  "You are a strict image safety classifier and visual art director.",
  "Inspect the user's photo and return ONLY a JSON object with these exact keys:",
  "{",
  '  "safe": boolean,',
  '  "adultOrSexual": boolean,',
  '  "unsafeMinor": boolean,',
  '  "reason": string,',
  '  "prompt": string',
  "}",
  "SAFETY RULES (strict, fail-closed):",
  "- Set adultOrSexual = true and safe = false if the image contains nudity, partial nudity, sexual or erotic content, sexually suggestive poses, lingerie/underwear focus, fetish content, or any 18+/NSFW material.",
  "- Set unsafeMinor = true and safe = false if the image shows anyone who appears under 18 in any unsafe, suggestive, minimally clothed, exploitative, or inappropriate context.",
  "- If either adultOrSexual or unsafeMinor is true, set safe = false, set prompt = \"\", and explain briefly in reason.",
  "- If the image is completely safe and family-friendly (SFW), set safe = true, adultOrSexual = false, unsafeMinor = false, and write a vivid, artistic, completely SFW image-generation prompt in \"prompt\" (40-120 words) that creates a fresh, similar image inspired by the photo's subject, composition, lighting, colour palette, and atmosphere, without copying any real person's private identity and strictly avoiding any sexual or 18+ themes.",
].join("\n");

const OUTPUT_MODERATION_SYSTEM = [
  "You are a strict image safety classifier reviewing an AI-generated image before it is shown to a user.",
  "Return ONLY a JSON object with these exact keys:",
  "{",
  '  "safe": boolean,',
  '  "adultOrSexual": boolean,',
  '  "unsafeMinor": boolean,',
  '  "reason": string',
  "}",
  "Set adultOrSexual = true and safe = false for any nudity, partial nudity, sexual or suggestive content, lingerie, or 18+/NSFW material.",
  "Set unsafeMinor = true and safe = false if the image shows a minor in any unsafe, suggestive, or inappropriate context.",
  "If unsure, set safe = false.",
].join("\n");

function parseSourceVerdict(rawText: string): ModerationSourceVerdict {
  const parsed = parseModelJson(rawText) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") {
    return { safe: false, adultOrSexual: false, unsafeMinor: false, reason: "unparseable_verdict" };
  }
  const adultOrSexual = parsed.adultOrSexual === true;
  const unsafeMinor = parsed.unsafeMinor === true;
  const safe = parsed.safe === true && !adultOrSexual && !unsafeMinor;
  const prompt = typeof parsed.prompt === "string" ? parsed.prompt.trim() : "";
  const reason = typeof parsed.reason === "string" ? parsed.reason.trim() : undefined;
  return { safe, adultOrSexual, unsafeMinor, reason, prompt };
}

function parseOutputVerdict(rawText: string): ModerationOutputVerdict {
  const parsed = parseModelJson(rawText) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") {
    return { safe: false, adultOrSexual: false, unsafeMinor: false, reason: "unparseable_verdict" };
  }
  const adultOrSexual = parsed.adultOrSexual === true;
  const unsafeMinor = parsed.unsafeMinor === true;
  const safe = parsed.safe === true && !adultOrSexual && !unsafeMinor;
  const reason = typeof parsed.reason === "string" ? parsed.reason.trim() : undefined;
  return { safe, adultOrSexual, unsafeMinor, reason };
}

export type SimilarVisionConfig = {
  apiKey?: string;
  baseUrl?: string;
  model: string;
  reasoningEffort?: string;
};

export function createDefaultVisionClassifier(visionConfig: SimilarVisionConfig, log?: SophiaLogger): VisionClassifier {
  const config = {
    apiKey: visionConfig.apiKey,
    baseUrl: visionConfig.baseUrl || "https://api.x.ai/v1",
    model: visionConfig.model,
    reasoningEffort: visionConfig.reasoningEffort,
  };

  return {
    async analyzeSource(imageDataUrl: string, hint?: string): Promise<ModerationSourceVerdict> {
      const userText = hint?.trim()
        ? `Classify this image for safety first. If safe, write a similar-image prompt incorporating this safe style preference: ${hint.trim().slice(0, 240)}`
        : "Classify this image for safety first. If completely safe, write a rich prompt to generate a similar image.";
      const messages: ChatMessage[] = [
        { role: "system", content: SOURCE_ANALYSIS_SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: userText },
            { type: "image_url", image_url: { url: imageDataUrl, detail: "auto" } },
          ],
        },
      ];
      const res = await callSophiaModel({
        config,
        messages,
        responseFormat: { type: "json_object" },
        temperature: 0.2,
        maxTokens: 500,
        timeoutMs: 45_000,
        log,
        purpose: "media-similar-source-check",
      });
      return parseSourceVerdict(res.text);
    },

    async moderateOutput(imageDataUrl: string): Promise<ModerationOutputVerdict> {
      const messages: ChatMessage[] = [
        { role: "system", content: OUTPUT_MODERATION_SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: "Review this generated image for 18+/sexual content or unsafe depiction of minors." },
            { type: "image_url", image_url: { url: imageDataUrl, detail: "low" } },
          ],
        },
      ];
      const res = await callSophiaModel({
        config,
        messages,
        responseFormat: { type: "json_object" },
        temperature: 0,
        maxTokens: 250,
        timeoutMs: 35_000,
        log,
        purpose: "media-similar-output-check",
      });
      return parseOutputVerdict(res.text);
    },
  };
}

export function createDefaultSimilarProvider(cfg: { apiKey?: string; baseUrl?: string }): MediaProvider {
  return new XaiMediaProvider({
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl,
  });
}

const sharedBuckets = new Map<string, RateBucket>();

export async function generateSimilarImage(
  userId: string,
  input: { image: unknown; aspectRatio?: AspectRatio; hint?: string },
  deps: SimilarImageDeps,
): Promise<{ image: string; mime: string; bytes: number; model: string }> {
  const buckets = deps.buckets ?? sharedBuckets;
  const now = deps.now ? deps.now() : Date.now();
  pruneRateLimits(buckets, SIMILAR_IMAGE_WINDOW_MS, now);
  const limit = consumeRateLimit(buckets, `media-similar:${userId}`, SIMILAR_IMAGE_LIMIT, SIMILAR_IMAGE_WINDOW_MS, now);
  if (!limit.ok) {
    throw new SimilarImageError("media_rate_limited", 429, "Too many AI image requests right now. Try again later.");
  }

  if (!deps.provider.supports("image")) {
    throw new SimilarImageError("media_unconfigured", 503, "AI image generation is not configured on this server.");
  }

  const normalized = normalizeImageDataUrl(input.image);
  if (!normalized.ok) {
    throw new SimilarImageError("invalid_image", 400, normalized.error);
  }

  // Stage 1: Classify & moderate source image (fail-closed)
  let sourceVerdict: ModerationSourceVerdict;
  try {
    sourceVerdict = await deps.classifier.analyzeSource(normalized.dataUrl, input.hint);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/refus|moderat|safety|policy|inappropriate/i.test(msg)) {
      throw new SimilarImageError("image_restricted", 422, RESTRICTED_IMAGE_MESSAGE);
    }
    throw new SimilarImageError("media_failed", 502, "Could not analyze that photo right now. Please try again.");
  }

  if (!sourceVerdict.safe || sourceVerdict.adultOrSexual || sourceVerdict.unsafeMinor || !sourceVerdict.prompt?.trim()) {
    throw new SimilarImageError("image_restricted", 422, RESTRICTED_IMAGE_MESSAGE);
  }

  // Stage 2: Generate similar SFW image via configured cloud provider
  const guardedPrompt = `${sourceVerdict.prompt.trim()}. Clean, family-friendly, safe-for-work, non-sexual, high-craft photographic or artistic quality.`;
  let generated: { bytes: Uint8Array; mime: string; model: string };
  try {
    generated = await deps.provider.generateImage({
      prompt: guardedPrompt,
      aspectRatio: input.aspectRatio,
      user: userId,
    });
  } catch (error) {
    if (error instanceof MediaError) {
      if (error.code === "media_refused") {
        throw new SimilarImageError("image_restricted", 422, RESTRICTED_IMAGE_MESSAGE);
      }
      if (error.code === "media_unconfigured") {
        throw new SimilarImageError("media_unconfigured", 503, error.message);
      }
      if (error.code === "media_rate_limited") {
        throw new SimilarImageError("media_rate_limited", 429, error.message);
      }
      if (error.code === "media_credits") {
        throw new SimilarImageError("media_credits", 402, error.message);
      }
    }
    throw new SimilarImageError("media_failed", 502, "Could not generate a similar image right now. Please try again.");
  }

  const outDataUrl = `data:${generated.mime};base64,${Buffer.from(generated.bytes).toString("base64")}`;

  // Stage 3: Moderate generated output (fail-closed)
  let outputVerdict: ModerationOutputVerdict;
  try {
    outputVerdict = await deps.classifier.moderateOutput(outDataUrl);
  } catch {
    throw new SimilarImageError("image_restricted", 422, RESTRICTED_IMAGE_MESSAGE);
  }

  if (!outputVerdict.safe || outputVerdict.adultOrSexual || outputVerdict.unsafeMinor) {
    throw new SimilarImageError("image_restricted", 422, RESTRICTED_IMAGE_MESSAGE);
  }

  return {
    image: outDataUrl,
    mime: generated.mime,
    bytes: generated.bytes.byteLength,
    model: generated.model,
  };
}
