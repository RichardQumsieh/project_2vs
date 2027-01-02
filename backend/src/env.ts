import { z } from "zod";
import { cleanApiKey } from "./sophia-errors.js";
import { parseDailyBriefEnabled } from "./daily-brief-flag.js";
import { parseGroupE2eeEnabled } from "./group-e2ee-flag.js";
import { parseSafetyNumbersEnabled } from "./safety-numbers.js";
import { assertProductionCookieSecure, parseTrustProxy } from "./security-config.js";

export function cleanEnvString(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim().replace(/^["'](.*)["']$/, "$1").trim();
  return trimmed === "" ? undefined : trimmed;
}

const optionalEnvironmentValue = z.preprocess(
  (value) => value === "" ? undefined : value,
  z.string().min(1).optional(),
);

const cleanedOptionalEnvironmentValue = z.preprocess(
  cleanEnvString,
  z.string().min(1).optional(),
);

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  TOTP_ENCRYPTION_KEY: z.string().regex(/^[\da-fA-F]{64}$/),
  PORT: z.coerce.number().default(3001),
  FRONTEND_ORIGIN: z.string().url(),
  COOKIE_NAME: z.string().default("messenger_session"),
  /**
   * Comma-separated reverse-proxy IPs or CIDRs. Empty ignores X-Forwarded-*.
   * The value "true" is rejected.
   */
  TRUST_PROXY: optionalEnvironmentValue,
  COOKIE_SECURE: z.enum(["true", "false"])
    .default(process.env.NODE_ENV === "production" ? "true" : "false")
    .transform((value) => value === "true"),
  GMAIL_CLIENT_ID: optionalEnvironmentValue,
  GMAIL_CLIENT_SECRET: optionalEnvironmentValue,
  GMAIL_REFRESH_TOKEN: optionalEnvironmentValue,
  /** Public API origin used to build OAuth redirect_uri (e.g. https://api.example.com). */
  API_PUBLIC_ORIGIN: cleanedOptionalEnvironmentValue,
  GOOGLE_CALENDAR_CLIENT_ID: optionalEnvironmentValue,
  GOOGLE_CALENDAR_CLIENT_SECRET: optionalEnvironmentValue,
  MICROSOFT_CALENDAR_CLIENT_ID: optionalEnvironmentValue,
  MICROSOFT_CALENDAR_CLIENT_SECRET: optionalEnvironmentValue,
  /** Per-user Gmail read OAuth (separate from server GMAIL_* recovery sender). */
  GOOGLE_MAIL_CLIENT_ID: optionalEnvironmentValue,
  GOOGLE_MAIL_CLIENT_SECRET: optionalEnvironmentValue,
  MICROSOFT_MAIL_CLIENT_ID: optionalEnvironmentValue,
  MICROSOFT_MAIL_CLIENT_SECRET: optionalEnvironmentValue,
  GITHUB_OAUTH_CLIENT_ID: optionalEnvironmentValue,
  GITHUB_OAUTH_CLIENT_SECRET: optionalEnvironmentValue,
  LINEAR_OAUTH_CLIENT_ID: optionalEnvironmentValue,
  LINEAR_OAUTH_CLIENT_SECRET: optionalEnvironmentValue,
  SLACK_OAUTH_CLIENT_ID: optionalEnvironmentValue,
  SLACK_OAUTH_CLIENT_SECRET: optionalEnvironmentValue,
  /**
   * Phase 4.2 owner-scoped write APIs (calendar/email/work/slack).
   * Default OFF until provider consoles are upgraded and operators opt in.
   */
  INTEGRATIONS_WRITE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /**
   * Optional dogfood allowlist. When non-empty, writes stay limited to these
   * user ids, usernames, or emails even if the master flag is on.
   * The flag still has to be true; this list never turns writes on by itself.
   */
  INTEGRATIONS_WRITE_ALLOWLIST: z.string().optional().default(""),
  /**
   * Small-group MLS (RFC 9420). On unless the value is exactly "false".
   * The API stores opaque MLS messages only; it cannot decrypt them.
   * See docs/group-e2ee.md.
   */
  GROUP_E2EE_ENABLED: z.preprocess(
    (value) => (parseGroupE2eeEnabled(value) ? "true" : "false"),
    z.enum(["true", "false"]).transform((value) => value === "true"),
  ),
  /**
   * Manager daily brief. On unless the value is exactly "false".
   * Reads connected mail and calendar mirrors only. Suggested sends and
   * calendar changes still require the existing approval path.
   * See docs/daily-brief.md.
   */
  DAILY_BRIEF_ENABLED: z.preprocess(
    (value) => parseDailyBriefEnabled(value),
    z.boolean(),
  ),
  /**
   * Public identity-key directory used for safety numbers. On unless the
   * value is exactly "false". The route returns no private keys and does
   * not consume one-time prekeys.
   */
  SAFETY_NUMBERS_ENABLED: z.preprocess(
    (value) => parseSafetyNumbersEnabled(value),
    z.boolean(),
  ),
  /**
   * Workspace billing. Default off: no checkout and no charge.
   * mock never calls a provider. stripe calls Stripe only when the secret
   * and price ids below are set. paypal calls PayPal Subscriptions when the
   * client id, secret, and plan ids are set. See docs/billing.md.
   */
  BILLING_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  BILLING_PROVIDER: z.enum(["mock", "stripe", "paypal"]).default("mock"),
  STRIPE_SECRET_KEY: optionalEnvironmentValue,
  STRIPE_WEBHOOK_SECRET: optionalEnvironmentValue,
  STRIPE_PRICE_FAMILY_PLUS: optionalEnvironmentValue,
  STRIPE_PRICE_TEAM_SEAT: optionalEnvironmentValue,
  PAYPAL_CLIENT_ID: optionalEnvironmentValue,
  PAYPAL_CLIENT_SECRET: optionalEnvironmentValue,
  PAYPAL_ENV: z.preprocess(
    (value) => value === "" || value === undefined ? "sandbox" : value,
    z.enum(["sandbox", "live"]),
  ),
  PAYPAL_WEBHOOK_ID: optionalEnvironmentValue,
  PAYPAL_PLAN_FAMILY_PLUS: optionalEnvironmentValue,
  PAYPAL_PLAN_TEAM_SEAT: optionalEnvironmentValue,
  /** Google Play Billing (Android subscriptions & credit top-ups). See docs/play/billing-setup.md. */
  GOOGLE_PLAY_PACKAGE_NAME: cleanedOptionalEnvironmentValue,
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: optionalEnvironmentValue,
  PLAY_RTDN_AUDIENCE: cleanedOptionalEnvironmentValue,
  PLAY_RTDN_SERVICE_ACCOUNT_EMAIL: cleanedOptionalEnvironmentValue,
  BRAVE_SEARCH_API_KEY: optionalEnvironmentValue,
  /**
   * Sophia live search (search_x, search_web). auto: xAI's own x_search /
   * web_search when SOPHIA_MODEL_BASE_URL is api.x.ai, Brave for web and news
   * otherwise or as a fallback. xai or brave forces one; off disables search.
   */
  SOPHIA_SEARCH_PROVIDER: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "auto" : value.trim().toLowerCase(),
    z.enum(["auto", "xai", "brave", "off"]).catch("auto"),
  ),
  /** Model used for the nested search call. Defaults to SOPHIA_MODEL_NAME. */
  SOPHIA_SEARCH_MODEL: optionalEnvironmentValue,
  /** Sophia connected apps (per-user mail and calendar). On unless exactly "false". */
  SOPHIA_CONNECTED_APPS_ENABLED: z.preprocess((value) => value === "false" ? false : true, z.boolean()),
  /**
   * Gmail inside Sophia's Connected apps. Off unless exactly "true": the Google button then asks
   * only for Calendar (calendar.events, a sensitive scope). Turn on only after Google has approved
   * the restricted Gmail scopes (verification + annual CASA). See docs/google-oauth-setup.md.
   */
  SOPHIA_GOOGLE_GMAIL_ENABLED: z.preprocess((value) => value === "true", z.boolean()),
  /**
   * "Sign in with Google": comma-separated OAuth client IDs whose ID tokens are accepted
   * (Web first, then Android/iOS). Empty turns Google sign-in off (/auth/google answers 503).
   * See docs/social-sign-in.md.
   */
  GOOGLE_OAUTH_CLIENT_IDS: optionalEnvironmentValue,
  GOOGLE_OAUTH_CLIENT_ID: cleanedOptionalEnvironmentValue,
  GOOGLE_OAUTH_CLIENT_SECRET: cleanedOptionalEnvironmentValue,
  MS_OAUTH_CLIENT_ID: cleanedOptionalEnvironmentValue,
  MS_OAUTH_CLIENT_SECRET: cleanedOptionalEnvironmentValue,
  MS_OAUTH_TENANT: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "common" : value.trim(),
    z.string().regex(/^[A-Za-z0-9.-]{1,80}$/).catch("common"),
  ),
  /** Defaults to ${API_PUBLIC_ORIGIN}/sophia/connections/callback. */
  SOPHIA_OAUTH_REDIRECT_URL: z.preprocess(
    cleanEnvString,
    z.string().url().optional(),
  ),
  /**
   * Sophia agent kill switch. On unless the value is exactly "false".
   * When off, tool execution and model turns for the agent are refused.
   */
  SOPHIA_AGENT_ENABLED: z.preprocess(
    (value) => value === "false" ? false : true,
    z.boolean(),
  ),
  /** Hosted Sophia model. Both key and HTTPS base URL are required before any call. */
  // Trimmed, unquoted, and stripped of a pasted "Bearer " so a stray space or
  // Windows line ending in .env cannot break the Authorization header.
  SOPHIA_MODEL_API_KEY: z.preprocess(
    (value) => typeof value === "string" ? cleanApiKey(value) : value,
    z.string().min(1).optional(),
  ),
  SOPHIA_MODEL_BASE_URL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "https://api.x.ai/v1" : value.trim().replace(/^["']+|["']+$/g, ""),
    z.string().url(),
  ),
  SOPHIA_MODEL_NAME: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "grok-4.7" : value.trim().replace(/^["']+|["']+$/g, ""),
    z.string().min(1),
  ),
  /** Optional higher-rank model for Co-Produce / remix. Defaults to SOPHIA_MODEL_NAME. Values matching /^music_v/i are ElevenLabs music model ids, not chat models. */
  SOPHIA_MUSIC_MODEL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? undefined : value.trim().replace(/^["']+|["']+$/g, ""),
    z.string().min(1).optional(),
  ),
  /** Optional commercial neural music renderer: auto | elevenlabs | replicate | stable_audio | none. Empty/auto selects ElevenLabs when a key is present. */
  SOPHIA_MUSIC_GEN_PROVIDER: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "auto" : value.trim().toLowerCase(),
    z.enum(["auto", "elevenlabs", "replicate", "stable_audio", "none"]).catch("auto"),
  ),
  SOPHIA_MUSIC_GEN_API_KEY: optionalEnvironmentValue,
  /** Official ElevenLabs key. Used when SOPHIA_MUSIC_GEN_API_KEY is unset. */
  ELEVENLABS_API_KEY: optionalEnvironmentValue,
  /** YouTube Data API v3 key for full-song studio search. Empty falls back to iTunes previews. */
  YOUTUBE_API_KEY: optionalEnvironmentValue,
  /** Optional Duffel Air API v2 token for live flight offers and hold orders. Empty falls back to deep-link handoff. */
  DUFFEL_API_TOKEN: cleanedOptionalEnvironmentValue,
  /** Optional Travelpayouts API token for Aviasales cached flight prices (Data API). Used when Duffel is not configured. */
  TRAVELPAYOUTS_TOKEN: cleanedOptionalEnvironmentValue,
  /** Optional Travelpayouts partner ID (marker) appended to Aviasales affiliate links. */
  TRAVELPAYOUTS_MARKER: cleanedOptionalEnvironmentValue,
  /** Optional Travelpayouts project ID (trs) for the partner-links API (links/v1/create). */
  TRAVELPAYOUTS_PROJECT_ID: cleanedOptionalEnvironmentValue,
  /** Optional return URL after Stripe Hosted Checkout for concierge payments. Defaults to FRONTEND_ORIGIN. */
  STRIPE_CONCIERGE_RETURN_URL: z.preprocess(cleanEnvString, z.string().url().optional()),
  /** Optional Plaid read-only bank aggregator keys for Money Overview. */
  PLAID_CLIENT_ID: cleanedOptionalEnvironmentValue,
  PLAID_SECRET: cleanedOptionalEnvironmentValue,
  PLAID_ENV: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "sandbox" : value.trim().toLowerCase(),
    z.enum(["sandbox", "development", "production"]).catch("sandbox"),
  ),
  /** Optional Salt Edge read-only bank aggregator keys (covers MENA / Jordan banks). */
  SALTEDGE_APP_ID: cleanedOptionalEnvironmentValue,
  SALTEDGE_SECRET: cleanedOptionalEnvironmentValue,
  /** ElevenLabs music model id. Defaults to music_v2_5. */
  SOPHIA_MUSIC_GEN_MODEL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? undefined : value.trim().replace(/^["']+|["']+$/g, ""),
    z.string().min(1).optional(),
  ),
  /** Optional image-capable model for Sketch to 3D. Defaults to SOPHIA_MODEL_NAME (Grok 4 models read images). */
  SOPHIA_VISION_MODEL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? undefined : value.trim().replace(/^["']+|["']+$/g, ""),
    z.string().min(1).optional(),
  ),
  /** Grok 4.3+ thinks at "high" by default, which is slow. low keeps replies quick. off sends nothing. */
  SOPHIA_MODEL_REASONING_EFFORT: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "low" : value.trim().toLowerCase(),
    z.enum(["low", "medium", "high", "xhigh", "off"]).catch("low"),
  ),
  /** Comma-separated user ids allowed to see everyone's usage at GET /admin/usage. Empty = nobody. */
  SOPHIA_ADMIN_USER_IDS: z.preprocess(
    (value) => typeof value === "string" ? value.trim() : "",
    z.string(),
  ),
  /** In production the diagnostics URL needs a signed-in session unless this is "true". */
  SOPHIA_DIAGNOSTICS_PUBLIC: z.preprocess(
    (value) => value === "true",
    z.boolean(),
  ),
  /**
   * Sophia image and video generation. The key and base URL default to the
   * SOPHIA_MODEL_* values (xAI serves both). SOPHIA_MEDIA_ENABLED=false turns it off.
   */
  SOPHIA_MEDIA_ENABLED: z.preprocess((value) => value === "false" ? false : true, z.boolean()),
  SOPHIA_MEDIA_API_KEY: z.preprocess(
    (value) => typeof value === "string" ? cleanApiKey(value) : value,
    z.string().min(1).optional(),
  ),
  SOPHIA_MEDIA_BASE_URL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? undefined : value.trim().replace(/^["']+|["']+$/g, ""),
    z.string().url().optional(),
  ),
  SOPHIA_IMAGE_MODEL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "grok-imagine-image-2.0" : value.trim(),
    z.string().min(1),
  ),
  SOPHIA_VIDEO_MODEL: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "grok-imagine-video-1.5" : value.trim(),
    z.string().min(1),
  ),
  SOPHIA_VIDEO_RESOLUTION: z.preprocess(
    (value) => typeof value !== "string" || value.trim() === "" ? "480p" : value.trim().toLowerCase(),
    z.enum(["480p", "720p", "1080p"]).catch("480p"),
  ),
  /** Temporary folder for generated media. Defaults to the OS temp dir. */
  SOPHIA_MEDIA_DIR: optionalEnvironmentValue,
  SAFE_BROWSING_API_KEY: optionalEnvironmentValue,
  TURN_URLS: optionalEnvironmentValue,
  TURN_SHARED_SECRET: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().min(32).optional(),
  ),
    /**
     * Web Push (VAPID). Set all three or leave all empty.
     * The public key is safe to expose to the browser. The private key is not.
     */
  VAPID_PUBLIC_KEY: optionalEnvironmentValue,
  VAPID_PRIVATE_KEY: optionalEnvironmentValue,
  VAPID_SUBJECT: optionalEnvironmentValue,
  GMAIL_SENDER: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().email().optional(),
  ),
  B2_ENDPOINT: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().url().optional(),
  ),
  B2_REGION: optionalEnvironmentValue,
  B2_BUCKET: optionalEnvironmentValue,
  B2_KEY_ID: optionalEnvironmentValue,
  B2_APPLICATION_KEY: optionalEnvironmentValue,
  /** S3-compatible media vault (Backblaze B2, Cloudflare R2, AWS S3) for long videos. Falls back to local disk when unset. */
  MEDIA_S3_ENDPOINT: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().url().optional(),
  ),
  MEDIA_S3_REGION: optionalEnvironmentValue,
  MEDIA_S3_BUCKET: optionalEnvironmentValue,
  MEDIA_S3_KEY_ID: optionalEnvironmentValue,
  MEDIA_S3_SECRET: optionalEnvironmentValue,
  MEDIA_PUBLIC_BASE: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().url().optional(),
  ),
  /** Optional Google Places API (New) key. When unset, Places search uses OpenStreetMap (Overpass + Photon/Nominatim). */
  GOOGLE_PLACES_API_KEY: cleanedOptionalEnvironmentValue,
  /** Horizon daily events & activities feed. On unless explicitly "false". */
  HORIZON_ENABLED: z.preprocess((value) => value === "false" ? false : true, z.boolean()),
  /** Semicolon-separated city keys to pre-warm daily (e.g. "Amman,JO"). */
  HORIZON_DEFAULT_CITIES: z.preprocess(
    (value) => typeof value === "string" && value.trim() ? value.trim() : "Amman,JO",
    z.string(),
  ),
}).superRefine((values, context) => {
  const gmailValues = [
    values.GMAIL_CLIENT_ID,
    values.GMAIL_CLIENT_SECRET,
    values.GMAIL_REFRESH_TOKEN,
    values.GMAIL_SENDER,
  ];
  const configuredCount = gmailValues.filter(Boolean).length;

  if (configuredCount !== 0 && configuredCount !== gmailValues.length) {
    context.addIssue({
      code: "custom",
      message: "Set all Gmail API variables or leave all of them empty",
      path: ["GMAIL_CLIENT_ID"],
    });
  }

  const b2Values = [
    values.B2_ENDPOINT,
    values.B2_REGION,
    values.B2_BUCKET,
    values.B2_KEY_ID,
    values.B2_APPLICATION_KEY,
  ];
  const b2ConfiguredCount = b2Values.filter(Boolean).length;

  if (b2ConfiguredCount !== 0 && b2ConfiguredCount !== b2Values.length) {
    context.addIssue({
      code: "custom",
      message: "Set all Backblaze B2 variables or leave all of them empty",
      path: ["B2_BUCKET"],
    });
  }

  if (Boolean(values.TURN_URLS) !== Boolean(values.TURN_SHARED_SECRET)) {
    context.addIssue({
      code: "custom",
      message: "Set both TURN_URLS and TURN_SHARED_SECRET, or leave both empty",
      path: ["TURN_URLS"],
    });
  }
    const vapidValues = [
    values.VAPID_PUBLIC_KEY,
    values.VAPID_PRIVATE_KEY,
    values.VAPID_SUBJECT,
  ];
  const vapidCount = vapidValues.filter(Boolean).length;

  if (vapidCount !== 0 && vapidCount !== 3) {
    context.addIssue({
      code: "custom",
      message: "Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT together, or leave all empty",
      path: ["VAPID_PUBLIC_KEY"],
    });
  }

  if (
    values.VAPID_SUBJECT &&
    !/^mailto:[^\s@]+@[^\s@]+$/.test(values.VAPID_SUBJECT) &&
    !values.VAPID_SUBJECT.startsWith("https://")
  ) {
    context.addIssue({
      code: "custom",
      message: "VAPID_SUBJECT must be a mailto: address or an https URL",
      path: ["VAPID_SUBJECT"],
    });
  }

  const googleCalendarPair = [
    values.GOOGLE_CALENDAR_CLIENT_ID,
    values.GOOGLE_CALENDAR_CLIENT_SECRET,
  ];
  const googleCalendarCount = googleCalendarPair.filter(Boolean).length;
  if (googleCalendarCount !== 0 && googleCalendarCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET, or leave both empty",
      path: ["GOOGLE_CALENDAR_CLIENT_ID"],
    });
  }

  const microsoftCalendarPair = [
    values.MICROSOFT_CALENDAR_CLIENT_ID,
    values.MICROSOFT_CALENDAR_CLIENT_SECRET,
  ];
  const microsoftCalendarCount = microsoftCalendarPair.filter(Boolean).length;
  if (microsoftCalendarCount !== 0 && microsoftCalendarCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both MICROSOFT_CALENDAR_CLIENT_ID and MICROSOFT_CALENDAR_CLIENT_SECRET, or leave both empty",
      path: ["MICROSOFT_CALENDAR_CLIENT_ID"],
    });
  }

  const googleMailPair = [
    values.GOOGLE_MAIL_CLIENT_ID,
    values.GOOGLE_MAIL_CLIENT_SECRET,
  ];
  const googleMailCount = googleMailPair.filter(Boolean).length;
  if (googleMailCount !== 0 && googleMailCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both GOOGLE_MAIL_CLIENT_ID and GOOGLE_MAIL_CLIENT_SECRET, or leave both empty",
      path: ["GOOGLE_MAIL_CLIENT_ID"],
    });
  }

  const microsoftMailPair = [
    values.MICROSOFT_MAIL_CLIENT_ID,
    values.MICROSOFT_MAIL_CLIENT_SECRET,
  ];
  const microsoftMailCount = microsoftMailPair.filter(Boolean).length;
  if (microsoftMailCount !== 0 && microsoftMailCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both MICROSOFT_MAIL_CLIENT_ID and MICROSOFT_MAIL_CLIENT_SECRET, or leave both empty",
      path: ["MICROSOFT_MAIL_CLIENT_ID"],
    });
  }

  const githubPair = [
    values.GITHUB_OAUTH_CLIENT_ID,
    values.GITHUB_OAUTH_CLIENT_SECRET,
  ];
  const githubCount = githubPair.filter(Boolean).length;
  if (githubCount !== 0 && githubCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET, or leave both empty",
      path: ["GITHUB_OAUTH_CLIENT_ID"],
    });
  }

  const linearPair = [
    values.LINEAR_OAUTH_CLIENT_ID,
    values.LINEAR_OAUTH_CLIENT_SECRET,
  ];
  const linearCount = linearPair.filter(Boolean).length;
  if (linearCount !== 0 && linearCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET, or leave both empty",
      path: ["LINEAR_OAUTH_CLIENT_ID"],
    });
  }

  const paypalPair = [values.PAYPAL_CLIENT_ID, values.PAYPAL_CLIENT_SECRET];
  const paypalCount = paypalPair.filter(Boolean).length;
  if (paypalCount !== 0 && paypalCount !== 2) {
    context.addIssue({
      code: "custom",
      message: "Set both PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET, or leave both empty",
      path: ["PAYPAL_CLIENT_ID"],
    });
  }

  const slackPair = [
    values.SLACK_OAUTH_CLIENT_ID,
    values.SLACK_OAUTH_CLIENT_SECRET,
  ];
  const slackCount = slackPair.filter(Boolean).length;
  if (slackCount !== 0 && slackCount !== 2) {
    context.addIssue({
      code: "custom",
      message:
        "Set both SLACK_OAUTH_CLIENT_ID and SLACK_OAUTH_CLIENT_SECRET, or leave both empty",
      path: ["SLACK_OAUTH_CLIENT_ID"],
    });
  }

  if (values.SOPHIA_MODEL_BASE_URL) {
    const base = new URL(values.SOPHIA_MODEL_BASE_URL);
    if (base.protocol !== "https:" || base.username || base.password) {
      context.addIssue({
        code: "custom",
        message: "SOPHIA_MODEL_BASE_URL must be an https URL without credentials",
        path: ["SOPHIA_MODEL_BASE_URL"],
      });
    }
  }

  if (
    values.TURN_URLS &&
    values.TURN_URLS.split(",").some((url) => !/^turns?:[^\s,]+$/i.test(url.trim()))
  ) {
    context.addIssue({
      code: "custom",
      message: "TURN_URLS must be a comma-separated list of turn: or turns: URLs",
      path: ["TURN_URLS"],
    });
  }
});

const parsedEnv = envSchema.parse(process.env);
assertProductionCookieSecure(process.env.NODE_ENV, parsedEnv.COOKIE_SECURE);

export const env = parsedEnv;

/** `false`, or a comma-separated list of proxy addresses Fastify may trust. */
export const trustProxy = parseTrustProxy(env.TRUST_PROXY);

export const gmailConfigured = Boolean(
  env.GMAIL_CLIENT_ID &&
  env.GMAIL_CLIENT_SECRET &&
  env.GMAIL_REFRESH_TOKEN &&
  env.GMAIL_SENDER,
);

export const b2Configured = Boolean(
  env.B2_ENDPOINT &&
  env.B2_REGION &&
  env.B2_BUCKET &&
  env.B2_KEY_ID &&
  env.B2_APPLICATION_KEY,
);

export const mediaS3Configured = Boolean(
  env.MEDIA_S3_ENDPOINT &&
  env.MEDIA_S3_REGION &&
  env.MEDIA_S3_BUCKET &&
  env.MEDIA_S3_KEY_ID &&
  env.MEDIA_S3_SECRET,
);

export const googleCalendarOAuthConfigured = Boolean(
  env.GOOGLE_CALENDAR_CLIENT_ID &&
  env.GOOGLE_CALENDAR_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

export const microsoftCalendarOAuthConfigured = Boolean(
  env.MICROSOFT_CALENDAR_CLIENT_ID &&
  env.MICROSOFT_CALENDAR_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

export const gmailOAuthConfigured = Boolean(
  env.GOOGLE_MAIL_CLIENT_ID &&
  env.GOOGLE_MAIL_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

export const microsoftMailOAuthConfigured = Boolean(
  env.MICROSOFT_MAIL_CLIENT_ID &&
  env.MICROSOFT_MAIL_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

export const githubOAuthConfigured = Boolean(
  env.GITHUB_OAUTH_CLIENT_ID &&
  env.GITHUB_OAUTH_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

export const linearOAuthConfigured = Boolean(
  env.LINEAR_OAUTH_CLIENT_ID &&
  env.LINEAR_OAUTH_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

export const slackOAuthConfigured = Boolean(
  env.SLACK_OAUTH_CLIENT_ID &&
  env.SLACK_OAUTH_CLIENT_SECRET &&
  env.API_PUBLIC_ORIGIN,
);

/** Master feature flag for Phase 4.2 provider write routes (default false). */
export const integrationsWriteEnabled = env.INTEGRATIONS_WRITE_ENABLED;

/** Lowercased user ids, usernames, or emails. Empty means every account, once the flag is on. */
export const integrationsWriteAllowlist = env.INTEGRATIONS_WRITE_ALLOWLIST
  .split(",")
  .map((entry) => entry.trim().toLowerCase())
  .filter((entry) => entry.length > 0);

/** Small-group MLS delivery. On unless GROUP_E2EE_ENABLED is exactly "false". */
export const groupE2eeEnabled = env.GROUP_E2EE_ENABLED;

/** Manager daily brief. On unless DAILY_BRIEF_ENABLED is exactly "false". */
export const dailyBriefEnabled = env.DAILY_BRIEF_ENABLED;

/** Safety-number identity directory. On unless SAFETY_NUMBERS_ENABLED is "false". */
export const safetyNumbersEnabled = env.SAFETY_NUMBERS_ENABLED;

/** Sophia agent. On unless SOPHIA_AGENT_ENABLED is exactly "false". */
export const sophiaAgentEnabled = env.SOPHIA_AGENT_ENABLED;

/** Workspace charges. Off unless BILLING_ENABLED is exactly "true". */
export const billingEnabled = env.BILLING_ENABLED;
