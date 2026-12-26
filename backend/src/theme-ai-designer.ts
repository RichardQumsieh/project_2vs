/**
 * AI Theme Designer for Sophia's Themes Studio.
 *
 * Synthesizes:
 * - Parametric animated live wallpaper specs (rendered by mobile's 60fps Reanimated engine)
 * - Harmonious light/dark chat bubble & accent colour palettes
 * - Matched Android launcher icon variants
 * - Optional AI-generated static wallpapers (9:16) and icon emblems (1:1) via XaiMediaProvider,
 *   stored in Backblaze B2 through media-storage.ts and served via HMAC-signed redirect tokens.
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { b2Configured, env } from "./env.js";
import { createMediaDownloadUrl, putMediaObject } from "./media-storage.js";
import type { ModelClientConfig } from "./model-provider.js";
import type { RateBucket } from "./rate-limit.js";
import { MediaError, XaiMediaProvider, type MediaProvider } from "./sophia-media.js";
import { generateThemeForUser } from "./theme-generate.js";
import type { GeneratedTheme } from "./theme-tokens.js";
import { meterUsage } from "./usage-meter.js";

export type AiDesignKind = "full" | "live-wallpaper" | "static-wallpaper" | "icon" | "colors";
export type LiveWallpaperStyle = "aurora" | "waves" | "particles" | "bokeh" | "silk";
export type LauncherIconId = "default" | "obsidian" | "aurora" | "rose" | "emerald" | "gold";

export type ParametricLiveWallpaper = {
  id: string;
  name: string;
  subtitle: string;
  style: LiveWallpaperStyle;
  dark: readonly [string, string, string, string];
  light: readonly [string, string, string, string];
  periodMs: number;
  intensity: number;
};

export type DesignedChatColors = {
  outgoingLight: string;
  outgoingLightEnd: string;
  outgoingDark: string;
  outgoingDarkEnd: string;
  incomingLight: string;
  incomingDark: string;
  accentLight: string;
  accentDark: string;
  bubbleStyle: "rounded" | "soft" | "square" | "cloud";
};

export type AiDesignRequest = {
  userId: string;
  prompt: string;
  kind: AiDesignKind;
  refine?: string;
  previous?: unknown;
};

export type AiDesignResult = {
  name: string;
  summary: string;
  source: string;
  notice?: string;
  imageNotice?: string;
  theme: GeneratedTheme;
  liveWallpaper: ParametricLiveWallpaper;
  chatColors: DesignedChatColors;
  matchedLauncherIcon: LauncherIconId;
  staticWallpaperPath?: string;
  iconAssetPath?: string;
};

export type ThemeAssetStorage = {
  put(objectKey: string, bytes: Uint8Array, contentType: string): Promise<void>;
  signedDownloadUrl(objectKey: string): Promise<string>;
};

const ASSET_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const aiThemeModelBuckets = new Map<string, RateBucket>();

export function signThemeAssetToken(objectKey: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const payload = Buffer.from(JSON.stringify({ k: objectKey, exp: nowSec + ASSET_TTL_SECONDS })).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyThemeAssetToken(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): string | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot >= token.length - 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { k?: unknown; exp?: unknown };
    if (typeof parsed.k !== "string" || !parsed.k.startsWith("themes/")) return null;
    if (typeof parsed.exp !== "number" || parsed.exp <= nowSec) return null;
    return parsed.k;
  } catch {
    return null;
  }
}

export function inferLiveStyle(prompt: string, refine?: string): LiveWallpaperStyle {
  const text = `${prompt} ${refine ?? ""}`.toLowerCase();
  if (/star|space|galaxy|cosmos|rain|snow|firefl|sparkle|neon rain|night sky|particle/.test(text)) return "particles";
  if (/ocean|sea|wave|water|tide|river|surf|liquid|velvet/.test(text)) return "waves";
  if (/bokeh|bubble|orb|nebula|cloud|dream|lantern|champagne|golden/.test(text)) return "bokeh";
  if (/silk|minimal|glass|marble|prism|iridescent|chrome|metallic|satin|obsidian/.test(text)) return "silk";
  return "aurora";
}

/**
 * Sophia, the app's 3D character, as she appears in the Avatar Studio: long, wavy
 * golden-blonde hair with a centre parting, light freckles, warm hazel-brown eyes,
 * a coral-orange knit sweater. Every AI icon features her.
 */
export const SOPHIA_ICON_APPEARANCE =
  "Sophia, the app's character: a young woman with long wavy golden-blonde hair parted in the middle, soft light freckles, warm hazel-brown eyes, wearing a coral-orange knit sweater";

/** Prompt for the AI icon emblem. Sophia is always the subject; the user's idea sets the style and mood around her. */
export function buildIconArtPrompt(prompt: string, refine?: string): string {
  const idea = `${prompt}${refine ? `, ${refine}` : ""}`.trim();
  return (
    `Premium mobile app icon in a clean, modern app-icon style. The main subject is ${SOPHIA_ICON_APPEARANCE}. ` +
    `Show her as a centred head-and-shoulders portrait, facing forward with a calm, friendly expression, clearly recognisable and fully inside the central safe area of the square. ` +
    `Design the background, lighting and colour mood around her to match this idea: ${idea}. ` +
    `Polished semi-realistic 3D illustration, soft cinematic lighting, rich smooth gradients, crisp edges, simple uncluttered background that reads well at small sizes, no text, no letters, no logo, no watermark.`
  );
}

export function inferLauncherIcon(prompt: string, accentHex: string): LauncherIconId {
  const text = prompt.toLowerCase();
  if (/gold|amber|sunset|desert|bronze|champagne|solar|warm/.test(text)) return "gold";
  if (/rose|pink|blush|cherry|sakura|berry|magenta|coral/.test(text)) return "rose";
  if (/emerald|forest|jade|mint|sage|botanical|green|nature/.test(text)) return "emerald";
  if (/aurora|ocean|cyan|teal|arctic|aqua|sky|ice/.test(text)) return "aurora";
  if (/obsidian|dark|midnight|black|noir|mono|graphite|slate/.test(text)) return "obsidian";
  // Fallback based on RGB channels of accentHex
  const r = parseInt(accentHex.slice(1, 3), 16) || 109;
  const g = parseInt(accentHex.slice(3, 5), 16) || 85;
  const b = parseInt(accentHex.slice(5, 7), 16) || 165;
  if (g > r + 25 && g > b) return "emerald";
  if (r > g + 30 && b > g + 20) return "rose";
  if (r > 180 && g > 120 && b < 90) return "gold";
  if (b > r + 25 && g > 130) return "aurora";
  return "default";
}

export function buildParametricLiveSpec(
  theme: GeneratedTheme,
  prompt: string,
  refine?: string,
): ParametricLiveWallpaper {
  const style = inferLiveStyle(prompt, refine);
  const refineLower = (refine ?? "").toLowerCase();
  let periodMs = style === "particles" ? 5800 : style === "silk" ? 6000 : 5000;
  let intensity = 1;
  if (/fast|energetic|lively|dynamic/.test(refineLower)) {
    periodMs = Math.max(3600, periodMs - 1400);
    intensity = 1.2;
  } else if (/calm|slow|gentle|subtle|soft/.test(refineLower)) {
    periodMs = Math.min(7600, periodMs + 1400);
    intensity = 0.82;
  } else if (/vibrant|bold|dramatic/.test(refineLower)) {
    intensity = 1.25;
  }
  const wpColors = theme.wallpaper.colors;
  const d1 = wpColors[0] ?? theme.dark.primary;
  const d2 = wpColors[1] ?? theme.dark.accent;
  const d3 = wpColors[2] ?? theme.dark.secondary;
  return {
    id: `ai-${randomUUID().slice(0, 8)}`,
    name: theme.name,
    subtitle: `AI ${style} wallpaper`,
    style,
    dark: [theme.dark.background, d1, d2, d3],
    light: [theme.light.background, theme.light.primary, theme.light.accent, theme.light.secondary],
    periodMs,
    intensity,
  };
}

export function buildDesignedChatColors(theme: GeneratedTheme): DesignedChatColors {
  return {
    outgoingLight: theme.light.bubbleMine,
    outgoingLightEnd: theme.light.primary,
    outgoingDark: theme.dark.bubbleMine,
    outgoingDarkEnd: theme.dark.primary,
    incomingLight: theme.light.bubbleTheirs,
    incomingDark: theme.dark.bubbleTheirs,
    accentLight: theme.light.accent,
    accentDark: theme.dark.accent,
    bubbleStyle: theme.bubbleStyle,
  };
}

function defaultMediaProvider(): MediaProvider | null {
  if (!env.SOPHIA_MEDIA_ENABLED) return null;
  const apiKey = env.SOPHIA_MEDIA_API_KEY || env.SOPHIA_MODEL_API_KEY;
  if (!apiKey) return null;
  return new XaiMediaProvider({
    apiKey,
    baseUrl: env.SOPHIA_MEDIA_BASE_URL || env.SOPHIA_MODEL_BASE_URL,
    imageModel: env.SOPHIA_IMAGE_MODEL,
    videoModel: env.SOPHIA_VIDEO_MODEL,
    videoResolution: env.SOPHIA_VIDEO_RESOLUTION,
  });
}

function defaultAssetStorage(): ThemeAssetStorage | null {
  if (!b2Configured) return null;
  return {
    put: putMediaObject,
    signedDownloadUrl: createMediaDownloadUrl,
  };
}

function extFromMime(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "jpg";
}

export async function designThemeWithAi(
  input: AiDesignRequest,
  opts: {
    modelConfig?: ModelClientConfig;
    mediaProvider?: MediaProvider | null;
    storage?: ThemeAssetStorage | null;
    signingSecret?: string;
  } = {},
): Promise<AiDesignResult> {
  const generated = await generateThemeForUser(
    {
      userId: input.userId,
      prompt: input.prompt,
      tweak: input.refine,
      previous: input.previous,
      now: Date.now(),
      buckets: aiThemeModelBuckets,
      config: opts.modelConfig,
    },
  );
  if (!generated.ok) {
    throw new Error(generated.error);
  }

  meterUsage({
    userId: input.userId,
    feature: `theme_ai_${input.kind}`,
    kind: "ai",
    calls: 1,
    estimated: true,
    inputTokens: Math.ceil((input.prompt.length + (input.refine?.length ?? 0)) / 4),
    outputTokens: 320,
  });

  const liveWallpaper = buildParametricLiveSpec(generated.theme, input.prompt, input.refine);
  const chatColors = buildDesignedChatColors(generated.theme);
  const matchedLauncherIcon = inferLauncherIcon(input.prompt, generated.theme.dark.accent);

  const result: AiDesignResult = {
    name: generated.theme.name,
    summary: `Designed ${generated.theme.name} with ${liveWallpaper.style} motion and matched light/dark chat colours.`,
    source: generated.source,
    ...(generated.notice ? { notice: generated.notice } : {}),
    theme: generated.theme,
    liveWallpaper,
    chatColors,
    matchedLauncherIcon,
  };

  const wantsImage = input.kind === "static-wallpaper" || input.kind === "icon" || input.kind === "full";
  if (!wantsImage) return result;

  const provider = opts.mediaProvider !== undefined ? opts.mediaProvider : defaultMediaProvider();
  const storage = opts.storage !== undefined ? opts.storage : defaultAssetStorage();
  const secret = opts.signingSecret ?? env.JWT_SECRET;

  if (!provider) {
    result.imageNotice = "Image generation is not configured on this server (SOPHIA_MEDIA_API_KEY / SOPHIA_MODEL_API_KEY). Live animated wallpaper and colours are ready.";
    return result;
  }
  if (!storage) {
    result.imageNotice = "Media bucket storage (Backblaze B2) is not configured on this server. Live animated wallpaper and colours are ready.";
    return result;
  }

  try {
    const isIcon = input.kind === "icon";
    const artPrompt = isIcon
      ? buildIconArtPrompt(input.prompt, input.refine)
      : `Atmospheric mobile chat wallpaper background inspired by: ${input.prompt}${input.refine ? `, ${input.refine}` : ""}. Smooth organic lighting, rich depth, clean negative space for chat message readability, zero text, no letters, no watermark.`;

    const image = await provider.generateImage({
      prompt: artPrompt,
      aspectRatio: isIcon ? "1:1" : "9:16",
      user: input.userId,
    });

    const ext = extFromMime(image.mime);
    const objectKey = `themes/${input.userId}/${randomUUID()}.${ext}`;
    await storage.put(objectKey, image.bytes, image.mime);
    const token = signThemeAssetToken(objectKey, secret);
    const assetPath = `/themes/assets?token=${encodeURIComponent(token)}`;

    meterUsage({
      userId: input.userId,
      feature: isIcon ? "theme_ai_icon" : "theme_ai_wallpaper",
      kind: "media",
      calls: 1,
      bytes: image.bytes.byteLength,
    });

    if (isIcon) result.iconAssetPath = assetPath;
    else result.staticWallpaperPath = assetPath;
  } catch (error) {
    if (error instanceof MediaError) {
      result.imageNotice = error.message;
    } else {
      result.imageNotice = "Could not generate the custom image right now. Live animated wallpaper and colours are ready.";
    }
  }

  return result;
}
