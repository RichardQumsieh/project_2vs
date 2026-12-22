import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { ensureHorizonEdition } from "../horizon-service.js";
import { prismaHorizonRepository } from "../horizon-store.js";
import { isSophiaModelConfigured } from "../model-provider.js";
import { createPlacesService } from "../places-service.js";
import { callSophiaModel } from "../sophia-model.js";
import { prismaProfileStore } from "../sophia-profile-store.js";
import { decryptMemoryText, encryptMemoryText } from "../sophia-memory.js";
import type { CompanionModelFn } from "../companion-service.js";
import {
  ACTIVITY_CREATE_DAILY_LIMIT,
  AMBIENT_SOUNDSCAPES,
  CHECK_IN_DAILY_LIMIT,
  DailyQuota,
  RELIEF_KIT_DAILY_LIMIT,
  TtlCache,
  VOICE_TURN_DAILY_LIMIT,
  buildCheckIn,
  buildReliefKit,
  capsuleCountdownMs,
  capsuleLocked,
  detectReliefIntent,
  generateVoiceTurn,
  isActivityKind,
  isStudioWidget,
  snapshotHorizonPlaces,
  tallyVotes,
  type HorizonPlaceSource,
  type RealPlace,
} from "../presence-service.js";
import { prismaPresenceStore, type ActivityRow, type PresenceStore } from "../presence-store.js";
import {
  MUSIC_DAILY_LIMIT,
  generateMusicComposition,
  isMusicStyle,
  musicPreset,
  type MusicComposition,
  type MusicStyle,
} from "../music-service.js";
import {
  COPRODUCE_DAILY_LIMIT,
  generateCoproduce,
  isMusicArrangement,
  localCoproduce,
  type CoproduceResult,
  type MusicArrangement,
  type MusicGenre,
} from "../music-coproduce.js";
import { parseMusicAction, serializeMusicPreferences, type MusicPreferenceHint } from "../music-intent.js";
import {
  HUM_DAILY_LIMIT,
  generateHumToMusic,
  isHarmonyGenre,
  isHarmonyScale,
  localHumToMusic,
  sanitizeMelody,
  type HumToMusicResult,
} from "../music-hum.js";
import { renderNeuralMusic, resolveMusicStudioConfig, type MusicRenderMode } from "../music-neural.js";
import { searchItunesReference } from "../music-reference.js";
import { searchStudioMusic } from "../music-youtube.js";
import { inspireFromReference } from "../music-inspire.js";
import { isolateVocals, isolateVocalsFromBytes } from "../music-isolate.js";
import { composeFromTake } from "../music-from-take.js";
import { applyVoiceStyle } from "../music-voice-style.js";
import { multipartField, parseMultipartAudio, STUDIO_AUDIO_MAX_BYTES } from "../multipart-audio.js";
import { writeStudioLyrics } from "../music-lyrics.js";
import { resolveMusicApiKey, resolveElevenLabsModelId } from "../music-neural.js";

export type PresenceRouteOptions = {
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
  store?: PresenceStore;
  model?: CompanionModelFn | null;
  loadPlaces?: (input: { city?: string; lat?: number; lng?: number; lang: "en" | "ar" }) => Promise<{ places: RealPlace[]; needsLocation: boolean }>;
  loadMemory?: (userId: string) => Promise<string | null>;
  loadMusicPrefs?: (userId: string) => Promise<Record<string, unknown> | null>;
  saveMusicPrefs?: (userId: string, prefs: Record<string, unknown>) => Promise<void>;
  loadMusicSongs?: (userId: string) => Promise<unknown[]>;
  saveMusicSongs?: (userId: string, songs: unknown[]) => Promise<void>;
  searchReference?: (query: string) => Promise<unknown>;
  searchMusic?: (query: string, pageToken?: string | null) => Promise<unknown>;
  inspireMusic?: (input: { title: string; channel?: string; lang?: "en" | "ar" }) => Promise<unknown>;
  isolateAudio?: (input: { audioBase64: string; filename?: string; mimeType?: string; bytes?: Buffer }) => Promise<unknown>;
  composeTake?: (input: { bytes: Buffer; filename?: string; mimeType?: string; prompt: string; key?: string | null; bpm?: number | null; notes?: string | null; durationMs?: number | null }) => Promise<unknown>;
  voiceStyle?: (input: { bytes: Buffer; filename?: string; mimeType?: string; voiceId?: string | null }) => Promise<unknown>;
  writeLyrics?: (input: { idea: string; genre?: string | null; vocalStyle?: string | null; lang: "en" | "ar" }) => Promise<unknown>;
  renderNeural?: (input: string | {
    prompt: string;
    durationMs?: number;
    instrumental?: boolean;
    lyrics?: string | null;
    vocalStyle?: string | null;
    genre?: string | null;
    bpm?: number | null;
    key?: string | null;
    title?: string | null;
    renderMode?: MusicRenderMode | null;
  }) => Promise<unknown>;
  now?: () => Date;
  encryptionKey?: string;
};

function multipartText(body: Buffer, contentType: string, field: string): string | null {
  const value = multipartField(body, contentType, field);
  return value && value.trim() ? value.trim() : null;
}

function defaultModel(): CompanionModelFn | null {
  const music = resolveMusicStudioConfig(env);
  const cfg = {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: music.chatModel,
  };
  if (!isSophiaModelConfigured(cfg)) return null;
  return async ({ purpose, system, user, maxTokens }) => {
    const res = await callSophiaModel({
      config: { ...cfg, reasoningEffort: "low" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      maxTokens,
      temperature: 0.6,
      timeoutMs: 16_000,
      purpose,
    });
    return res.text;
  };
}

async function defaultLoadPlaces(input: { city?: string; lat?: number; lng?: number; lang: "en" | "ar" }) {
  const hasPoint = typeof input.lat === "number" && typeof input.lng === "number";
  if (!hasPoint && !input.city) return { places: [] as RealPlace[], needsLocation: true };
  try {
    const placesService = createPlacesService({
      googleApiKey: env.GOOGLE_PLACES_API_KEY,
      photoSigningSecret: env.JWT_SECRET,
      publicOrigin: env.API_PUBLIC_ORIGIN,
    });
    const { edition } = await ensureHorizonEdition(
      { repo: prismaHorizonRepository(), placesService, model: null },
      { city: input.city, lat: input.lat, lng: input.lng },
    );
    return { places: snapshotHorizonPlaces(edition.document.items as HorizonPlaceSource[], input.lang, 8), needsLocation: false };
  } catch {
    return { places: [] as RealPlace[], needsLocation: !hasPoint && !input.city };
  }
}

async function defaultLoadMemory(userId: string) {
  try {
    const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
    const facts = await store.listFacts(userId);
    const pick = facts.find((fact) => fact.value.length >= 4 && fact.value.length <= 140);
    return pick?.value ?? null;
  } catch {
    return null;
  }
}

const MUSIC_PREF_KEY = "preferences.music_audio";
const MUSIC_SONGS_KEY = "preferences.music_songs";

async function defaultLoadMusicPrefs(userId: string): Promise<Record<string, unknown> | null> {
  try {
    const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
    const facts = await store.listFacts(userId);
    const row = facts.find((fact) => fact.key === MUSIC_PREF_KEY);
    if (!row) return null;
    const parsed = JSON.parse(row.value) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function defaultLoadMusicSongs(userId: string): Promise<unknown[]> {
  try {
    const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
    const facts = await store.listFacts(userId);
    const row = facts.find((fact) => fact.key === MUSIC_SONGS_KEY);
    if (!row) return [];
    const parsed = JSON.parse(row.value) as unknown;
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

async function defaultSaveMusicSongs(userId: string, songs: unknown[]) {
  const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
  await store.upsertFacts(userId, [{
    key: MUSIC_SONGS_KEY,
    category: "preferences",
    value: JSON.stringify(songs).slice(0, 24000),
    question: null,
    confidence: 0.9,
    source: "chat",
    share: "private",
    shareForDiscovery: false,
  }]);
}

async function defaultSaveMusicPrefs(userId: string, prefs: Record<string, unknown>) {
  const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
  await store.upsertFacts(userId, [{
    key: MUSIC_PREF_KEY,
    category: "preferences",
    value: serializeMusicPreferences(prefs),
    question: null,
    confidence: 0.9,
    source: "chat",
    share: "private",
    shareForDiscovery: false,
  }]);
}

function preferenceHint(raw: Record<string, unknown> | null): MusicPreferenceHint | null {
  if (!raw) return null;
  const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 8) : undefined;
  return {
    favoriteMoods: list(raw.favoriteMoods),
    favoriteInstruments: list(raw.favoriteInstruments),
    favoriteStyles: list(raw.favoriteStyles),
    disliked: list(raw.disliked),
  };
}

function serializeActivity(row: ActivityRow, userId: string) {
  const payload = (row.payload && typeof row.payload === "object" ? row.payload : {}) as Record<string, unknown>;
  const places = Array.isArray(payload.places) ? payload.places as Array<{ id: string }> : [];
  const placeIds = places.map((place) => place.id).filter(Boolean);
  return {
    id: row.id,
    conversationId: row.conversationId,
    createdByUserId: row.createdByUserId,
    kind: row.kind,
    status: row.status,
    title: row.title,
    payload,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    votes: row.votes,
    tally: row.kind === "place_vote" ? tallyVotes(row.votes, placeIds) : null,
    myVote: row.votes.find((vote) => vote.userId === userId)?.choice ?? null,
  };
}

const langSchema = z.enum(["en", "ar"]).default("en");

const voiceBody = z.object({
  message: z.string().trim().min(1).max(800),
  lang: langSchema,
  history: z.array(z.object({ role: z.enum(["user", "sophia"]), text: z.string().max(400) })).max(8).optional(),
}).strict();

const reliefBody = z.object({
  text: z.string().trim().max(800).optional(),
  intent: z.enum(["lonely", "stress", "overwhelm", "bored", "none"]).optional(),
  lang: langSchema,
  city: z.string().max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
}).strict();

const placesQuery = z.object({
  lang: langSchema,
  city: z.string().max(80).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

const createActivityBody = z.object({
  kind: z.enum(["place_vote", "day_plan", "studio"]),
  title: z.string().trim().min(1).max(160).optional(),
  lang: langSchema,
  city: z.string().max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  widget: z.enum(["breathing", "journal", "tictactoe", "checkin"]).optional(),
  stops: z.array(z.object({
    id: z.string().min(1).max(80),
    title: z.string().min(1).max(120),
    neighborhood: z.string().max(80).optional(),
    costLabel: z.string().max(80).optional(),
  })).max(8).optional(),
}).strict();

const voteBody = z.object({ choice: z.string().trim().min(1).max(80) }).strict();

const patchActivityBody = z.object({
  status: z.enum(["open", "closed"]).optional(),
  note: z.string().trim().min(1).max(280).optional(),
  widgetState: z.record(z.string(), z.unknown()).optional(),
  stops: z.array(z.object({
    id: z.string().min(1).max(80),
    title: z.string().min(1).max(120),
    neighborhood: z.string().max(80).optional(),
    costLabel: z.string().max(80).optional(),
  })).max(8).optional(),
}).strict();

const capsuleBody = z.object({
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(2000),
  unlockAt: z.string().datetime(),
}).strict();

const musicBody = z.object({
  style: z.enum(["humming", "piano", "lofi", "acoustic", "choir"]).optional(),
  prompt: z.string().trim().max(240).optional(),
  lang: langSchema,
}).strict();

const coproduceBody = z.object({
  prompt: z.string().trim().max(2000).optional(),
  message: z.string().trim().max(2000).optional(),
  lang: langSchema,
  genre: z.enum(["classical", "cinematic", "modern", "acoustic", "synth"]).optional(),
  arrangement: z.unknown().optional(),
  history: z.array(z.object({ role: z.enum(["user", "sophia"]), text: z.string().max(400) })).max(8).optional(),
  preferences: z.unknown().optional(),
  durationMs: z.union([z.literal(15000), z.literal(30000), z.literal(60000), z.literal(120000)]).optional(),
  instrumental: z.boolean().optional(),
  lyrics: z.string().trim().max(4000).optional(),
  vocalStyle: z.string().trim().max(80).optional(),
  renderMode: z.enum(["auto", "neural", "studio"]).optional(),
}).strict();

const musicPrefsBody = z.object({
  audioEnabled: z.boolean().optional(),
  roomAmbienceEnabled: z.boolean().optional(),
  autoResumeMusic: z.boolean().optional(),
  autoRecallOnOpen: z.boolean().optional(),
  room: z.enum(["fireplace", "loft", "lounge", "observatory"]).optional(),
  ambienceVolume: z.number().min(0).max(0.28).optional(),
  favoriteMoods: z.array(z.string().max(40)).max(8).optional(),
  favoriteInstruments: z.array(z.string().max(40)).max(8).optional(),
  favoriteStyles: z.array(z.string().max(40)).max(8).optional(),
  disliked: z.array(z.string().max(40)).max(8).optional(),
  favoriteSongIds: z.array(z.string().max(80)).max(12).optional(),
  vocal: z.record(z.string(), z.unknown()).optional(),
  aiPitchAuto: z.boolean().optional(),
}).strict();

const humBody = z.object({
  melody: z.array(z.object({
    midi: z.number(),
    startBeat: z.number(),
    durationBeats: z.number(),
    velocity: z.number().optional(),
  })).max(64),
  key: z.string().trim().min(1).max(24),
  scale: z.enum(["major", "minor", "harmonic", "dorian", "phrygian", "cinematic", "pentatonic"]),
  bpm: z.number(),
  genre: z.enum(["classical", "cinematic", "modern", "acoustic", "synth"]).optional(),
  style: z.enum(["classical", "cinematic", "modern", "acoustic", "synth"]).optional(),
  room: z.enum(["fireplace", "loft", "lounge", "observatory"]).optional(),
  lang: langSchema,
}).strict();

export async function presenceRoutes(app: FastifyInstance, options: PresenceRouteOptions = {}) {
  const auth = options.authenticate ?? requireUser;
  const store = options.store ?? prismaPresenceStore();
  const getModel = () => (options.model !== undefined ? options.model : defaultModel());
  const loadPlaces = options.loadPlaces ?? defaultLoadPlaces;
  const loadMemory = options.loadMemory ?? defaultLoadMemory;
  const loadMusicPrefs = options.loadMusicPrefs ?? defaultLoadMusicPrefs;
  const saveMusicPrefs = options.saveMusicPrefs ?? defaultSaveMusicPrefs;
  const loadMusicSongs = options.loadMusicSongs ?? defaultLoadMusicSongs;
  const saveMusicSongs = options.saveMusicSongs ?? defaultSaveMusicSongs;
  const now = options.now ?? (() => new Date());
  const encryptionKey = options.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;

  const voiceQuota = new DailyQuota(VOICE_TURN_DAILY_LIMIT);
  const checkInQuota = new DailyQuota(CHECK_IN_DAILY_LIMIT);
  const reliefQuota = new DailyQuota(RELIEF_KIT_DAILY_LIMIT);
  const activityQuota = new DailyQuota(ACTIVITY_CREATE_DAILY_LIMIT);
  const musicQuota = new DailyQuota(MUSIC_DAILY_LIMIT);
  const coproduceQuota = new DailyQuota(COPRODUCE_DAILY_LIMIT);
  const humQuota = new DailyQuota(HUM_DAILY_LIMIT);
  const checkInCache = new TtlCache<ReturnType<typeof buildCheckIn>>(400);
  const reliefCache = new TtlCache<ReturnType<typeof buildReliefKit>>(300);
  const musicCache = new TtlCache<MusicComposition>(300);
  const coproduceCache = new TtlCache<CoproduceResult & { neural?: unknown; engine?: string }>(200);
  const humCache = new TtlCache<HumToMusicResult>(200);

  app.get("/companion/ambient", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    return {
      soundscapes: AMBIENT_SOUNDSCAPES,
      tokenCost: 0,
      spatial: ["stereo", "wide"] as const,
      musicStyles: ["humming", "piano", "lofi", "acoustic", "choir"] as const,
      rooms: ["fireplace", "loft", "lounge", "observatory"] as const,
      genres: ["classical", "cinematic", "modern", "acoustic", "synth"] as const,
    };
  });

  app.post("/companion/music", { bodyLimit: 4 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = musicBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Pick a mood or write a short music prompt." });
    const style: MusicStyle | undefined = parsed.data.style && isMusicStyle(parsed.data.style) ? parsed.data.style : undefined;
    const prompt = parsed.data.prompt ?? "";
    const cacheKey = `${session.sub}:${parsed.data.lang}:${style ?? ""}:${prompt.toLowerCase()}`;
    const cached = musicCache.get(cacheKey, now().getTime());
    if (cached) {
      return { composition: cached, cached: true, remainingToday: musicQuota.remaining(session.sub, now()), dailyLimit: MUSIC_DAILY_LIMIT, tokenCost: cached.source === "model" ? 1 : 0 };
    }
    const quota = musicQuota.consume(session.sub, now());
    const model = quota.allowed ? getModel() : null;
    const composition = quota.allowed
      ? await generateMusicComposition({ style, prompt, lang: parsed.data.lang }, model)
      : musicPreset({ style, prompt, lang: parsed.data.lang });
    musicCache.set(cacheKey, composition, 30 * 60 * 1000, now().getTime());
    return {
      composition,
      cached: false,
      remainingToday: quota.allowed ? quota.remaining : 0,
      dailyLimit: quota.limit,
      capped: !quota.allowed,
      tokenCost: composition.source === "model" ? 1 : 0,
    };
  });

  app.post("/companion/music/coproduce", { bodyLimit: 256 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = coproduceBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Tell Sophia what you want to make together." });
    const prompt = (parsed.data.message ?? parsed.data.prompt ?? "").trim();
    const current = isMusicArrangement(parsed.data.arrangement) ? parsed.data.arrangement as MusicArrangement : null;
    const genre: MusicGenre | undefined = parsed.data.genre;
    const durationMs = parsed.data.durationMs ?? 30000;
    const instrumental = Boolean(parsed.data.instrumental);
    const lyrics = parsed.data.lyrics?.trim() || "";
    const vocalStyle = parsed.data.vocalStyle?.trim() || "";
    const renderMode: MusicRenderMode = parsed.data.renderMode ?? "auto";
    const cacheKey = `${session.sub}:${parsed.data.lang}:${genre ?? ""}:${prompt.toLowerCase()}:${current?.title ?? ""}:${current?.bpm ?? ""}:${durationMs}:${instrumental ? 1 : 0}:${lyrics}:${vocalStyle}:${renderMode}`;
    const cached = coproduceCache.get(cacheKey, now().getTime());
    if (cached) {
      return { ...cached, cached: true, remainingToday: coproduceQuota.remaining(session.sub, now()), dailyLimit: COPRODUCE_DAILY_LIMIT, tokenCost: cached.arrangement.source === "model" ? 1 : 0 };
    }
    const stored = preferenceHint(await loadMusicPrefs(session.sub));
    const incoming = preferenceHint(parsed.data.preferences && typeof parsed.data.preferences === "object" ? parsed.data.preferences as Record<string, unknown> : null);
    const preferences = { ...stored, ...incoming };
    const quota = coproduceQuota.consume(session.sub, now());
    const model = quota.allowed ? getModel() : null;
    const result = quota.allowed
      ? await generateCoproduce({ prompt, lang: parsed.data.lang, genre, current, history: parsed.data.history, preferences }, model)
      : localCoproduce({ prompt, lang: parsed.data.lang, genre, current, preferences });
    const neuralRequest = {
      prompt: prompt || result.arrangement.title,
      durationMs,
      instrumental,
      lyrics: lyrics || null,
      vocalStyle,
      genre: result.arrangement.genre,
      bpm: result.arrangement.bpm,
      key: result.arrangement.key,
      title: result.arrangement.title,
      renderMode,
    };
    const studio = resolveMusicStudioConfig(env);
    const neural = options.renderNeural
      ? await options.renderNeural(neuralRequest)
      : await renderNeuralMusic(neuralRequest, { env, provider: studio.provider, apiKey: studio.apiKey, modelId: studio.modelId });
    const payload = { ...result, neural };
    coproduceCache.set(cacheKey, payload, 30 * 60 * 1000, now().getTime());
    return {
      reply: result.reply,
      arrangement: result.arrangement,
      neural,
      engine: "neural",
      cached: false,
      remainingToday: quota.allowed ? quota.remaining : 0,
      dailyLimit: quota.limit,
      capped: !quota.allowed,
      tokenCost: result.arrangement.source === "model" ? 1 : 0,
    };
  });

  app.get("/companion/music/reference", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const query = typeof (request.query as { q?: string }).q === "string" ? (request.query as { q?: string }).q!.trim() : "";
    if (!query) return reply.code(400).send({ error: "Search for a song, artist, or film score." });
    const result = options.searchReference ? await options.searchReference(query) : await searchItunesReference(query);
    return { ...(result as object), tokenCost: 0 };
  });

  app.get("/companion/music/search", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const query = typeof (request.query as { q?: string }).q === "string" ? (request.query as { q?: string }).q!.trim() : "";
    const pageToken = typeof (request.query as { pageToken?: string }).pageToken === "string" ? (request.query as { pageToken?: string }).pageToken!.trim() : "";
    if (!query) return reply.code(400).send({ error: "Search for a song, artist, or film score." });
    const result = options.searchMusic
      ? await options.searchMusic(query, pageToken || null)
      : await searchStudioMusic(query, { youtubeApiKey: env.YOUTUBE_API_KEY, pageToken: pageToken || null });
    return { ...(result as object), tokenCost: 0 };
  });

  app.post("/companion/music/inspire", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const body = (request.body ?? {}) as { title?: string; channel?: string; lang?: "en" | "ar" };
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return reply.code(400).send({ error: "Send a track title to inspire an original song." });
    const channel = typeof body.channel === "string" ? body.channel.trim() : "";
    const lang = body.lang === "ar" ? "ar" : "en";
    const model = getModel();
    const result = options.inspireMusic
      ? await options.inspireMusic({ title, channel, lang })
      : await inspireFromReference({ title, channel, lang }, model ? async (prompt) => model({
        purpose: "studio-inspire",
        system: "Return ONLY compact JSON with keys idea, genre, mood, era, instrumental, bpm. Write a style-inspired original song description. Never copy lyrics. Never claim to be the original artist.",
        user: prompt,
        maxTokens: 400,
      }) : null);
    return { ...(result as object), tokenCost: 0 };
  });

  app.post("/companion/music/isolate", { bodyLimit: STUDIO_AUDIO_MAX_BYTES + 1024 * 1024, config: { rateLimit: { max: 8, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const contentType = String(request.headers["content-type"] ?? "");
    let audioBase64 = "";
    let filename = "take.wav";
    let mimeType = "application/octet-stream";
    let bytes: Buffer | null = null;
    if (contentType.includes("multipart/form-data")) {
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.from([]);
      const parsed = parseMultipartAudio(raw, contentType);
      if (!parsed || parsed.bytes.byteLength < 64) return reply.code(400).send({ error: "Send an audio take to isolate." });
      if (parsed.bytes.byteLength > STUDIO_AUDIO_MAX_BYTES) return reply.code(413).send({ error: "The take is larger than 25 MB." });
      bytes = parsed.bytes;
      filename = parsed.filename;
      mimeType = parsed.mimeType;
      audioBase64 = parsed.bytes.toString("base64");
    } else {
      const body = request.body && typeof request.body === "object" ? request.body as { audioBase64?: unknown; filename?: unknown; mimeType?: unknown } : {};
      audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      if (audioBase64.length < 32) return reply.code(400).send({ error: "Send an audio take to isolate." });
      filename = typeof body.filename === "string" ? body.filename : "take.wav";
      mimeType = typeof body.mimeType === "string" ? body.mimeType : "audio/wav";
    }
    const result = options.isolateAudio
      ? await options.isolateAudio({ audioBase64, filename, mimeType, bytes: bytes ?? undefined })
      : bytes
        ? await isolateVocalsFromBytes({ bytes, filename, mimeType, apiKey: resolveMusicApiKey(env) })
        : await isolateVocals({ audioBase64, filename, mimeType, apiKey: resolveMusicApiKey(env) });
    const payload = result as { ok?: boolean; detail?: string };
    if (payload.ok === false) return reply.code(502).send({ error: payload.detail || "Audio Isolation failed", ...(result as object), tokenCost: 0 });
    return { ...(result as object), tokenCost: 0 };
  });

  app.post("/companion/music/from-take", { bodyLimit: STUDIO_AUDIO_MAX_BYTES + 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const contentType = String(request.headers["content-type"] ?? "");
    if (!contentType.includes("multipart/form-data") || !Buffer.isBuffer(request.body)) {
      return reply.code(400).send({ error: "Upload the take as multipart audio." });
    }
    const parsed = parseMultipartAudio(request.body, contentType);
    if (!parsed || parsed.bytes.byteLength < 64) return reply.code(400).send({ error: "Send an audio take to turn into a song." });
    if (parsed.bytes.byteLength > STUDIO_AUDIO_MAX_BYTES) return reply.code(413).send({ error: "The take is larger than 25 MB." });
    const prompt = multipartText(request.body, contentType, "prompt") || "Original song following the recorded take";
    const key = multipartText(request.body, contentType, "key");
    const notes = multipartText(request.body, contentType, "notes");
    const bpmRaw = multipartText(request.body, contentType, "bpm");
    const durationRaw = multipartText(request.body, contentType, "durationMs");
    const bpm = bpmRaw && Number.isFinite(Number(bpmRaw)) ? Number(bpmRaw) : null;
    const durationMs = durationRaw && Number.isFinite(Number(durationRaw)) ? Number(durationRaw) : 30000;
    const studio = resolveMusicStudioConfig(env);
    const result = options.composeTake
      ? await options.composeTake({ bytes: parsed.bytes, filename: parsed.filename, mimeType: parsed.mimeType, prompt, key, bpm, notes, durationMs })
      : await composeFromTake({
        bytes: parsed.bytes,
        filename: parsed.filename,
        mimeType: parsed.mimeType,
        prompt,
        key,
        bpm,
        notes,
        durationMs,
        apiKey: resolveMusicApiKey(env),
        modelId: resolveElevenLabsModelId(env) || studio.modelId,
      });
    const payload = result as { ok?: boolean; detail?: string };
    if (payload.ok === false) return reply.code(502).send({ error: payload.detail || "Music generation failed", ...(result as object), tokenCost: 0 });
    return { ...(result as object), tokenCost: 0 };
  });

  app.post("/companion/music/voice-style", { bodyLimit: STUDIO_AUDIO_MAX_BYTES + 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const contentType = String(request.headers["content-type"] ?? "");
    if (!contentType.includes("multipart/form-data") || !Buffer.isBuffer(request.body)) {
      return reply.code(400).send({ error: "Upload the take as multipart audio." });
    }
    const parsed = parseMultipartAudio(request.body, contentType);
    if (!parsed || parsed.bytes.byteLength < 64) return reply.code(400).send({ error: "Send an audio take to restyle." });
    const voiceId = multipartText(request.body, contentType, "voiceId");
    const result = options.voiceStyle
      ? await options.voiceStyle({ bytes: parsed.bytes, filename: parsed.filename, mimeType: parsed.mimeType, voiceId })
      : await applyVoiceStyle({
        bytes: parsed.bytes,
        filename: parsed.filename,
        mimeType: parsed.mimeType,
        voiceId,
        apiKey: resolveMusicApiKey(env),
      });
    const payload = result as { ok?: boolean; detail?: string };
    if (payload.ok === false) return reply.code(502).send({ error: payload.detail || "Voice style failed", ...(result as object), tokenCost: 0 });
    return { ...(result as object), tokenCost: 0 };
  });

  app.post("/companion/music/lyrics", { bodyLimit: 8 * 1024, config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const body = request.body && typeof request.body === "object" ? request.body as { idea?: unknown; genre?: unknown; vocalStyle?: unknown; lang?: unknown } : {};
    const idea = typeof body.idea === "string" ? body.idea.trim() : "";
    if (!idea) return reply.code(400).send({ error: "Describe the song so lyrics can be written." });
    const lang = body.lang === "ar" ? "ar" : "en";
    const genre = typeof body.genre === "string" ? body.genre : null;
    const vocalStyle = typeof body.vocalStyle === "string" ? body.vocalStyle : null;
    const result = options.writeLyrics
      ? await options.writeLyrics({ idea, genre, vocalStyle, lang })
      : await writeStudioLyrics({ idea, genre, vocalStyle, lang }, getModel());
    return { ...(result as object), tokenCost: 0 };
  });

  app.get("/companion/music/songs", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    return { songs: await loadMusicSongs(session.sub), tokenCost: 0 };
  });

  app.put("/companion/music/songs", { bodyLimit: 48 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const body = request.body && typeof request.body === "object" ? request.body as { songs?: unknown } : {};
    const songs = Array.isArray(body.songs) ? body.songs.slice(0, 40) : [];
    await saveMusicSongs(session.sub, songs);
    return { ok: true, songs, tokenCost: 0 };
  });

  app.delete("/companion/music/songs/:id", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const id = String((request.params as { id?: string }).id ?? "");
    const songs = (await loadMusicSongs(session.sub)).filter((row) => !(row && typeof row === "object" && (row as { id?: string }).id === id));
    await saveMusicSongs(session.sub, songs);
    return { ok: true, songs, tokenCost: 0 };
  });

  app.post("/companion/music/hum-to-music", { bodyLimit: 24 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = humBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Hum a short melody so Sophia can harmonize it." });
    const melody = sanitizeMelody(parsed.data.melody);
    if (melody.length < 1) return reply.code(400).send({ error: "Hum a short melody so Sophia can harmonize it." });
    const genreRaw = parsed.data.genre ?? parsed.data.style ?? "modern";
    const genre = isHarmonyGenre(genreRaw) ? genreRaw : "modern";
    const scale = isHarmonyScale(parsed.data.scale) ? parsed.data.scale : "minor";
    const bpm = Math.max(64, Math.min(136, Math.round(parsed.data.bpm)));
    const key = parsed.data.key.replace(/\s+(major|minor|harmonic|dorian|phrygian|cinematic|pentatonic).*$/i, "").trim() || "A";
    const input = { melody, key, scale, bpm, genre, room: parsed.data.room, lang: parsed.data.lang };
    const cacheKey = `${session.sub}:${parsed.data.lang}:${genre}:${scale}:${key}:${bpm}:${melody.map((note) => `${note.midi}:${note.startBeat}:${note.durationBeats}`).join(",")}`;
    const cached = humCache.get(cacheKey, now().getTime());
    if (cached) {
      return { ...cached, cached: true, remainingToday: humQuota.remaining(session.sub, now()), dailyLimit: HUM_DAILY_LIMIT, tokenCost: cached.arrangement.source === "model" ? 1 : 0 };
    }
    const quota = humQuota.consume(session.sub, now());
    const model = quota.allowed ? getModel() : null;
    const result = quota.allowed ? await generateHumToMusic(input, model) : localHumToMusic(input);
    humCache.set(cacheKey, result, 30 * 60 * 1000, now().getTime());
    return {
      reply: result.reply,
      arrangement: result.arrangement,
      detected: result.detected,
      cached: false,
      remainingToday: quota.allowed ? quota.remaining : 0,
      dailyLimit: quota.limit,
      capped: !quota.allowed,
      tokenCost: result.arrangement.source === "model" ? 1 : 0,
    };
  });

  app.post("/companion/voice-turn", { bodyLimit: 8 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = voiceBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Say a short line to Sophia." });
    const quota = voiceQuota.consume(session.sub, now());
    if (!quota.allowed) {
      return reply.code(429).send({ error: "Voice turns for today are used up. Ambient co-presence is still free.", remainingToday: 0, dailyLimit: quota.limit });
    }
    const result = await generateVoiceTurn(parsed.data, getModel());
    return { ...result, remainingToday: quota.remaining, dailyLimit: quota.limit, intent: detectReliefIntent(parsed.data.message), musicAction: parseMusicAction(parsed.data.message) };
  });

  app.get("/companion/music/preferences", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const prefs = await loadMusicPrefs(session.sub);
    return {
      preferences: prefs ?? {
        audioEnabled: false,
        roomAmbienceEnabled: false,
        autoResumeMusic: false,
        autoRecallOnOpen: false,
        ambienceVolume: 0.12,
        aiPitchAuto: true,
      },
      tokenCost: 0,
    };
  });

  app.put("/companion/music/preferences", { bodyLimit: 8 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = musicPrefsBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Those music preferences aren't valid." });
    const current = (await loadMusicPrefs(session.sub)) ?? {};
    const next = { ...current, ...parsed.data };
    await saveMusicPrefs(session.sub, next);
    return { ok: true, preferences: next, tokenCost: 0 };
  });

  app.get("/companion/check-in", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const lang = langSchema.parse((request.query as { lang?: string }).lang ?? "en");
    const day = now().toISOString().slice(0, 10);
    const cacheKey = `${session.sub}:${day}:${lang}`;
    const cached = checkInCache.get(cacheKey, now().getTime());
    if (cached) return { ...cached, cached: true, remainingToday: checkInQuota.remaining(session.sub, now()), dailyLimit: CHECK_IN_DAILY_LIMIT };
    const quota = checkInQuota.consume(session.sub, now());
    if (!quota.allowed) {
      const fallback = buildCheckIn({ lang, remembered: await loadMemory(session.sub) });
      return { ...fallback, cached: true, remainingToday: 0, dailyLimit: quota.limit, limitReached: true };
    }
    const card = buildCheckIn({ lang, remembered: await loadMemory(session.sub) });
    checkInCache.set(cacheKey, card, 6 * 60 * 60 * 1000, now().getTime());
    return { ...card, cached: false, remainingToday: quota.remaining, dailyLimit: quota.limit };
  });

  app.post("/companion/relief-kit", { bodyLimit: 8 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = reliefBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "That Relief Kit request isn't valid." });
    const intent = parsed.data.intent && parsed.data.intent !== "none" ? parsed.data.intent : detectReliefIntent(parsed.data.text ?? "");
    const cacheKey = `${session.sub}:${intent}:${parsed.data.lang}:${parsed.data.city ?? ""}:${parsed.data.lat ?? ""}:${parsed.data.lng ?? ""}`;
    const cached = reliefCache.get(cacheKey, now().getTime());
    if (cached) return { ...cached, cached: true, remainingToday: reliefQuota.remaining(session.sub, now()), dailyLimit: RELIEF_KIT_DAILY_LIMIT };
    const quota = reliefQuota.consume(session.sub, now());
    if (!quota.allowed) return reply.code(429).send({ error: "Relief Kits for today are used up.", remainingToday: 0, dailyLimit: quota.limit });
    const loaded = await loadPlaces({ city: parsed.data.city, lat: parsed.data.lat, lng: parsed.data.lng, lang: parsed.data.lang });
    const kit = buildReliefKit({ intent, lang: parsed.data.lang, places: loaded.places, needsLocation: loaded.needsLocation });
    reliefCache.set(cacheKey, kit, 30 * 60 * 1000, now().getTime());
    return { ...kit, cached: false, remainingToday: quota.remaining, dailyLimit: quota.limit };
  });

  app.get("/horizon/activity-places", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = placesQuery.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid places query" });
    const loaded = await loadPlaces(parsed.data);
    return loaded;
  });

  app.get("/conversations/:id/activities", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const id = (request.params as { id: string }).id;
    if (!(await store.isMember(id, session.sub))) return reply.code(404).send({ error: "Conversation not found." });
    const rows = await store.listActivities(id);
    return { activities: rows.map((row) => serializeActivity(row, session.sub)) };
  });

  app.post("/conversations/:id/activities", { bodyLimit: 16 * 1024, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const id = (request.params as { id: string }).id;
    if (!(await store.isMember(id, session.sub))) return reply.code(404).send({ error: "Conversation not found." });
    const parsed = createActivityBody.safeParse(request.body);
    if (!parsed.success || !isActivityKind(parsed.data.kind)) return reply.code(400).send({ error: "That activity isn't valid." });
    const quota = activityQuota.consume(session.sub, now());
    if (!quota.allowed) return reply.code(429).send({ error: "Activity limit reached for today.", remainingToday: 0 });

    let payload: Record<string, unknown> = {};
    let title = parsed.data.title?.trim() || "";
    if (parsed.data.kind === "place_vote" || parsed.data.kind === "day_plan") {
      const loaded = await loadPlaces({ city: parsed.data.city, lat: parsed.data.lat, lng: parsed.data.lng, lang: parsed.data.lang });
      if (loaded.places.length === 0) {
        return reply.code(409).send({
          error: loaded.needsLocation ? "Share a location first so Sophia can use real nearby places." : "No real places are available yet.",
          needsLocation: loaded.needsLocation,
          places: [],
        });
      }
      if (parsed.data.kind === "place_vote") {
        payload = { places: loaded.places.slice(0, 6) };
        title = title || (parsed.data.lang === "ar" ? "إلى أين نذهب؟" : "Where should we go?");
      } else {
        const allowed = new Map(loaded.places.map((place) => [place.id, place]));
        const requested = (parsed.data.stops ?? []).map((stop) => allowed.get(stop.id)).filter((place): place is RealPlace => Boolean(place));
        const stops = (requested.length ? requested : loaded.places.slice(0, 4)).map((place) => ({
          id: place.id,
          title: place.title,
          neighborhood: place.neighborhood,
          costLabel: place.costLabel,
          mapsUrl: place.mapsUrl,
        }));
        payload = { stops, notes: [] };
        title = title || (parsed.data.lang === "ar" ? "خطة يوم مشتركة" : "Shared day plan");
      }
    } else {
      const widget = parsed.data.widget && isStudioWidget(parsed.data.widget) ? parsed.data.widget : "breathing";
      payload = { widget, state: widget === "tictactoe" ? { board: Array(9).fill(""), turn: "X" } : { step: 0, notes: [] } };
      title = title || (parsed.data.lang === "ar" ? "نشاط استوديو سريع" : "Quick Studio activity");
    }

    const row = await store.createActivity({
      conversationId: id,
      createdByUserId: session.sub,
      kind: parsed.data.kind,
      title,
      payload,
    });
    return { activity: serializeActivity(row, session.sub) };
  });

  app.get("/conversations/:id/activities/:activityId", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const { id, activityId } = request.params as { id: string; activityId: string };
    if (!(await store.isMember(id, session.sub))) return reply.code(404).send({ error: "Conversation not found." });
    const row = await store.getActivity(activityId);
    if (!row || row.conversationId !== id) return reply.code(404).send({ error: "Activity not found." });
    return { activity: serializeActivity(row, session.sub) };
  });

  app.post("/conversations/:id/activities/:activityId/vote", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const { id, activityId } = request.params as { id: string; activityId: string };
    if (!(await store.isMember(id, session.sub))) return reply.code(404).send({ error: "Conversation not found." });
    const parsed = voteBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Pick one place." });
    const row = await store.getActivity(activityId);
    if (!row || row.conversationId !== id || row.kind !== "place_vote") return reply.code(404).send({ error: "Activity not found." });
    const payload = row.payload as { places?: Array<{ id: string }> };
    const allowed = new Set((payload.places ?? []).map((place) => place.id));
    if (!allowed.has(parsed.data.choice)) return reply.code(400).send({ error: "Vote for a real place from this list." });
    const next = await store.upsertVote(activityId, session.sub, parsed.data.choice);
    return { activity: serializeActivity(next, session.sub) };
  });

  app.patch("/conversations/:id/activities/:activityId", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const { id, activityId } = request.params as { id: string; activityId: string };
    if (!(await store.isMember(id, session.sub))) return reply.code(404).send({ error: "Conversation not found." });
    const parsed = patchActivityBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "That update isn't valid." });
    const row = await store.getActivity(activityId);
    if (!row || row.conversationId !== id) return reply.code(404).send({ error: "Activity not found." });
    const payload = { ...(row.payload as Record<string, unknown>) };
    if (parsed.data.note && row.kind === "day_plan") {
      const notes = Array.isArray(payload.notes) ? [...payload.notes as unknown[]] : [];
      notes.push({ userId: session.sub, text: parsed.data.note, at: now().toISOString() });
      payload.notes = notes.slice(-40);
    }
    if (parsed.data.stops && row.kind === "day_plan") {
      const current = Array.isArray(payload.stops) ? payload.stops as Array<{ id: string }> : [];
      const allowed = new Set(current.map((stop) => stop.id));
      if (!parsed.data.stops.every((stop) => allowed.has(stop.id))) {
        return reply.code(400).send({ error: "Day plans can only keep real places already on the plan." });
      }
      payload.stops = parsed.data.stops;
    }
    if (parsed.data.widgetState && row.kind === "studio") payload.state = parsed.data.widgetState;
    const next = await store.updateActivity(activityId, { status: parsed.data.status, payload });
    return { activity: serializeActivity(next, session.sub) };
  });

  app.get("/capsules", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const rows = await store.listCapsules(session.sub);
    const at = now();
    return {
      capsules: rows.map((row) => {
        const locked = capsuleLocked(row.unlockAt, at);
        return {
          id: row.id,
          title: row.title,
          unlockAt: row.unlockAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          openedAt: row.openedAt?.toISOString() ?? null,
          locked,
          countdownMs: capsuleCountdownMs(row.unlockAt, at),
          body: locked ? null : safeDecrypt(row.ciphertext, encryptionKey),
        };
      }),
    };
  });

  app.post("/capsules", { bodyLimit: 8 * 1024 }, async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const parsed = capsuleBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Write a short note and pick an unlock time." });
    const unlockAt = new Date(parsed.data.unlockAt);
    if (Number.isNaN(unlockAt.getTime()) || unlockAt.getTime() < now().getTime() + 60_000) {
      return reply.code(400).send({ error: "Pick an unlock time at least a minute from now." });
    }
    const row = await store.createCapsule({
      userId: session.sub,
      title: parsed.data.title,
      ciphertext: encryptMemoryText(parsed.data.body, encryptionKey),
      unlockAt,
    });
    return {
      capsule: {
        id: row.id,
        title: row.title,
        unlockAt: row.unlockAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        openedAt: null,
        locked: true,
        countdownMs: capsuleCountdownMs(row.unlockAt, now()),
        body: null,
      },
    };
  });

  app.post("/capsules/:id/open", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const id = (request.params as { id: string }).id;
    const row = await store.getCapsule(id, session.sub);
    if (!row) return reply.code(404).send({ error: "Capsule not found." });
    if (capsuleLocked(row.unlockAt, now())) {
      return reply.code(423).send({ error: "This capsule is still sealed.", countdownMs: capsuleCountdownMs(row.unlockAt, now()), unlockAt: row.unlockAt.toISOString() });
    }
    const opened = await store.markCapsuleOpened(id, session.sub, now());
    return {
      capsule: {
        id: row.id,
        title: row.title,
        unlockAt: row.unlockAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        openedAt: opened?.openedAt?.toISOString() ?? now().toISOString(),
        locked: false,
        countdownMs: 0,
        body: safeDecrypt(row.ciphertext, encryptionKey),
      },
    };
  });

  app.delete("/capsules/:id", async (request, reply) => {
    const session = await auth(request, reply);
    if (!session) return;
    const id = (request.params as { id: string }).id;
    const ok = await store.deleteCapsule(id, session.sub);
    if (!ok) return reply.code(404).send({ error: "Capsule not found." });
    return { deleted: true };
  });
}

function safeDecrypt(ciphertext: string, key: string) {
  try {
    return decryptMemoryText(ciphertext, key);
  } catch {
    return null;
  }
}
