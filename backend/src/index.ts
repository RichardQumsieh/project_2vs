import { createHash } from "node:crypto";
import Fastify from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import { authCookieSameSite } from "./auth.js";
import { allowedFrontendOrigins, isAllowedFrontendOrigin } from "./cors-allowlist.js";
import { env, trustProxy } from "./env.js";
import { createLoggerOptions } from "./log-redaction.js";
import { apiSecurityHeaders } from "./security-config.js";
import { sanitizeYoutubeStartSeconds, sanitizeYoutubeVideoId, youtubePlayerHeaders, youtubePlayerHtml, youtubePlayerOrigin } from "./youtube-player.js";
import { prisma } from "./db.js";
import { redis, redisSub } from "./redis.js";
import { authRoutes } from "./routes/auth.js";
import { socialAuthRoutes } from "./routes/social-auth.js";
import { deviceRoutes } from "./routes/devices.js";
import { conversationRoutes } from "./routes/conversations.js";
import { linkPreviewRoutes } from "./routes/link-preview.js";
import { directReceiptRoutes } from "./routes/direct-receipts.js";
import { scheduledMessageRoutes, startScheduledMessageSender } from "./routes/scheduled-messages.js";
import { groupRoutes } from "./routes/groups.js";
import { safetyNumberRoutes } from "./routes/safety-numbers.js";
import { researchRoutes } from "./routes/research.js";
import { urlSafetyRoutes } from "./routes/url-safety.js";
import { registerCallIceServerRoute } from "./call-signaling.js";
import { mediaRoutes } from "./routes/media.js";
import { mediaSimilarRoutes } from "./routes/media-similar.js";
import { discoveryRoutes } from "./routes/discovery.js";
import { blockRoutes } from "./routes/blocks.js";
import { nearbyRoutes, startNearbyCleanup } from "./routes/nearby.js";
import { contactInviteRoutes } from "./routes/contact-invites.js";
import { taskRoutes } from "./routes/tasks.js";
import { aiConsentRoutes } from "./routes/ai-consents.js";
import { accountActivityRoutes } from "./routes/account-activity.js";
import { cloudSophiaRoutes } from "./routes/cloud-sophia.js";
import { chatAssistRoutes } from "./routes/chat-assist.js";
import { sophiaAgentRoutes } from "./routes/sophia-agent.js";
import { sophiaAvatarRoutes } from "./routes/sophia-avatar.js";
import { sophiaChatRoutes } from "./routes/sophia-chat.js";
import { sophiaDocsRoutes } from "./routes/sophia-docs.js";
import { sophiaLibraryRoutes } from "./routes/sophia-library.js";
import { dailyYouRoutes } from "./routes/daily-you.js";
import { legalRoutes } from "./routes/legal.js";
import { sophiaDocumentRoutes, startDocumentCleanupScheduler } from "./routes/sophia-documents.js";
import { sophiaRoutineRoutes } from "./routes/sophia-routines.js";
import { liveRoutineSearchConfig, startRoutineScheduler } from "./sophia-routines.js";
import { sophiaConnectionsRoutes } from "./routes/sophia-connections.js";
import { conciergeRoutes } from "./routes/concierge.js";
import { ConciergeMoneyService } from "./concierge-money.js";
import { createConnectorMailReader, runMoneyEmailSync, startMoneyEmailSyncScheduler } from "./concierge-money-email.js";
import { liveConnectorConfig } from "./routes/sophia-connections.js";
import { integrationCalendarRoutes } from "./routes/integrations-calendar.js";
import { integrationEmailRoutes } from "./routes/integrations-email.js";
import { integrationWorkRoutes } from "./routes/integrations-work.js";
import { integrationCollabRoutes } from "./routes/integrations-collab.js";
import { integrationWriteRoutes } from "./routes/integrations-write.js";
import { dailyBriefRoutes, startDailyBriefScheduler } from "./routes/daily-brief.js";
import { billingWebhookRoutes } from "./routes/billing-webhook.js";
import { getDefaultPlayApiClient, playBillingRoutes } from "./routes/play-billing.js";
import { GooglePlayBillingService, PrismaPlayBillingStore } from "./google-play-billing.js";
import { GOOGLE_PLAY_DEFAULT_PACKAGE_NAME } from "./billing-constants.js";
import { workspaceRoutes } from "./routes/workspaces.js";
import { waitlistRoutes } from "./routes/waitlist.js";
import { registerRealtime } from "./ws.js";
import { avatarRoutes } from "./routes/avatars.js";
import { profileRoutes } from "./routes/profile.js";
import { journeyRoutes } from "./routes/journeys.js";
import { birthdayRoutes } from "./routes/birthdays.js";
import { isSophiaModelConfigured } from "./model-provider.js";
import { isSchemaMissing, describeError, sophiaErrorBody } from "./sophia-errors.js";
import { buildDiagnostics } from "./sophia-diagnostics.js";
import { liveModelConfig } from "./routes/sophia-avatar.js";
import { requireUser } from "./auth.js";
import { themeRoutes } from "./routes/themes.js";
import { livingRoutes } from "./routes/living.js";
import { studioRoutes } from "./routes/studio.js";
import { voiceRoutes } from "./routes/voice.js";
import { dealRoomRoutes } from "./routes/deal-rooms.js";
import { groupPlanRoutes } from "./routes/group-plans.js";
import { meterUsage, usageContext, type UsageContext } from "./usage-meter.js";
import { usageRoutes } from "./routes/usage.js";
import { appReleaseRoutes } from "./routes/app-release.js";
import { telemetryRoutes } from "./routes/telemetry.js";
import { sophiaInterviewRoutes } from "./routes/sophia-interview.js";
import { notificationRoutes } from "./routes/notifications.js";
import { accountMailRoutes } from "./routes/account-mail.js";
import { glowRoutes, startGlowCleanup } from "./routes/glows.js";
import { startEngagementScheduler } from "./engagement-runtime.js";
import { pulseRoutes, startPulseScheduler } from "./routes/pulse.js";
import { placesRoutes } from "./routes/places.js";
import { companionRoutes } from "./routes/companion.js";
import { presenceRoutes } from "./routes/presence.js";
import { musicShareRoutes } from "./routes/music-share.js";
import { listenTogetherRoutes } from "./routes/listen-together.js";
import { chatPlaylistRoutes } from "./routes/chat-playlists.js";
import { messagePinRoutes } from "./routes/message-pins.js";
import { bookmarkRoutes } from "./routes/bookmarks.js";
import { musicProfileRoutes, startWeeklyRecapScheduler } from "./routes/music-profile.js";
import { tasteMatchRoutes } from "./routes/taste-match.js";
import { horizonRoutes, startHorizonScheduler } from "./routes/horizon.js";
import { supportRoutes, startSupportDigestScheduler } from "./routes/support.js";

const app = Fastify({
  logger: createLoggerOptions(),
  trustProxy,
});

const allowedOrigins = allowedFrontendOrigins(env.FRONTEND_ORIGIN);

await app.register(cors, {
  origin(origin, callback) {
    if (!origin) {
      callback(null, false);
      return;
    }
    callback(null, isAllowedFrontendOrigin(origin, allowedOrigins));
  },
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
});
await app.register(cookie);
await app.register(websocket, {
  options: { maxPayload: 96 * 1024 },
});
await app.register(rateLimit, {
  max: 300,
  timeWindow: "1 minute",
  keyGenerator(request) {
    const token = request.cookies?.[env.COOKIE_NAME];
    if (typeof token === "string" && token.length > 0) {
      const hash = createHash("sha256").update(token).digest("hex").slice(0, 20);
      return `u:${hash}`;
    }
    return request.ip;
  },
});

app.addHook("onRequest", async (request, reply) => {
  const path = request.url.split("?")[0];
  // The YouTube player page must send a real Referer and allow the IFrame embed.
  if (path !== "/yt-player") {
    const headers = apiSecurityHeaders(request.protocol, { assumeHttps: env.COOKIE_SECURE });
    for (const [name, value] of Object.entries(headers)) {
      reply.header(name, value);
    }
  }

  if (
    request.method === "GET" ||
    request.method === "HEAD" ||
    request.method === "OPTIONS"
  ) {
    return;
  }

  if (path === "/billing/stripe/webhook" || path === "/billing/paypal/webhook" || path === "/billing/play/rtdn") return;
  // Mail apps POST the RFC 8058 one-click unsubscribe with no Origin. Both routes are authorised by a
  // signed token in the URL, not by a cookie, so the cross-site check adds nothing here.
  if (path === "/email/unsubscribe" || path === "/email/resubscribe") return;

  const requestOrigin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
  if (!isAllowedFrontendOrigin(requestOrigin, allowedOrigins)) {
    return reply.code(403).send({
      error: "Invalid request origin",
    });
  }
});

// A missing table must read as "run prisma db push", not as a bare 500.
// Anything else falls through to Fastify's default error reply.
app.setErrorHandler((error, request, reply) => {
  if (isSchemaMissing(error)) {
    request.log.error({ detail: describeError(error) }, "[sophia] database tables are missing; run npx prisma db push in backend/");
    return reply.code(503).send(sophiaErrorBody("db_schema_missing"));
  }
  return reply.send(error);
});

// An unknown route gets a machine-readable code, so clients can tell "this server
// has no such endpoint" (out of date) from "that chat was not found".
app.setNotFoundHandler((request, reply) => {
  request.log.warn({ method: request.method, url: request.url.split("?")[0] }, "route not found");
  return reply.code(404).send({
    error: "This server doesn't have that endpoint. It may be older than the app: pull the latest code, run npx prisma db push, restart.",
    code: "route_missing",
  });
});

app.get("/yt-player", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
  const query = request.query as { v?: unknown; start?: unknown };
  const videoId = sanitizeYoutubeVideoId(query.v);
  if (!videoId) return reply.code(400).send({ error: "Pass a YouTube video id as v." });
  const startSeconds = sanitizeYoutubeStartSeconds(query.start);
  const origin = youtubePlayerOrigin(env.API_PUBLIC_ORIGIN, request.hostname, request.protocol);
  const headers = youtubePlayerHeaders();
  for (const [name, value] of Object.entries(headers)) reply.header(name, value);
  return reply.send(youtubePlayerHtml(videoId, origin, startSeconds));
});

app.get("/health", async (request) => ({
  ok: true,
  sophiaModelConfigured: isSophiaModelConfigured({
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
  }),
  sophiaKeyPresent: Boolean(env.SOPHIA_MODEL_API_KEY),
  sophiaModel: env.SOPHIA_MODEL_NAME,
  sophiaBaseUrlHost: new URL(env.SOPHIA_MODEL_BASE_URL).host,
  // Live check, tables and fixes: GET /sophia/diagnostics
  // Public deploy probe. No secrets, proxy addresses, or message contents.
  cookieSecure: env.COOKIE_SECURE,
  cookieHttpOnly: true,
  cookieSameSite: authCookieSameSite(),
  groupE2ee: env.GROUP_E2EE_ENABLED,
  // true unless DAILY_BRIEF_ENABLED is exactly "false".
  dailyBrief: env.DAILY_BRIEF_ENABLED,
  billing: env.BILLING_ENABLED ? env.BILLING_PROVIDER : "off",
  // true unless SAFETY_NUMBERS_ENABLED is exactly "false".
  safetyNumbers: env.SAFETY_NUMBERS_ENABLED,
  // true unless SOPHIA_AGENT_ENABLED is exactly "false".
  sophiaAgent: env.SOPHIA_AGENT_ENABLED,
  trustProxy: trustProxy === false ? "disabled" : "restricted",
  hsts: request.protocol === "https" ? "enabled" : "off",
}));

app.get(
  "/sophia/diagnostics",
  { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
  async (request, reply) => {
    // Public in development so you can open it in a browser. In production it
    // needs a signed-in session unless SOPHIA_DIAGNOSTICS_PUBLIC=true.
    if (process.env.NODE_ENV === "production" && !env.SOPHIA_DIAGNOSTICS_PUBLIC) {
      const session = await requireUser(request, reply);
      if (!session) return;
    }
    reply.header("Cache-Control", "no-store");
    const query = request.query as { ping?: string };
    return buildDiagnostics({
      config: liveModelConfig(),
      db: prisma,
      log: request.log,
      ping: query.ping !== "0",
    });
  },
);

app.log.info(
  {
    cookieSecure: env.COOKIE_SECURE,
    cookieSameSite: authCookieSameSite(),
    frontendOrigins: allowedOrigins,
    trustProxy: trustProxy === false ? "disabled" : "restricted",
  },
  "auth cookie mode",
);

if (process.env.NODE_ENV === "production" && trustProxy === false) {
  app.log.warn(
    "TRUST_PROXY is disabled. Forwarded client IPs and HTTPS detection are ignored. Set TRUST_PROXY to the reverse proxy IP or CIDR.",
  );
}

// Usage metering context: getSession() stamps the user; model calls, searches and uploads add to it.
app.addHook("onRequest", (request, _reply, done) => {
  const context: UsageContext = {};
  (request as unknown as { usageContext?: UsageContext }).usageContext = context;
  usageContext.run(context, done);
});
app.addHook("onResponse", (request, reply, done) => {
  try {
    if (request.method === "POST" && request.routeOptions.url === "/conversations/:id/messages" && reply.statusCode < 300) {
      const userId = (request as unknown as { usageContext?: UsageContext }).usageContext?.userId;
      // Metadata only: one message sent. Content is end-to-end encrypted and never read.
      if (userId) meterUsage({ feature: "message:sent", kind: "message", userId });
    }
  } catch {
    // Metering never affects requests.
  }
  done();
});

await app.register(authRoutes);
await app.register(socialAuthRoutes);
await app.register(usageRoutes);
await app.register(appReleaseRoutes);
await app.register(telemetryRoutes);
await app.register(avatarRoutes);
await app.register(profileRoutes);
await app.register(journeyRoutes);
await app.register(birthdayRoutes);
await app.register(deviceRoutes);
await app.register(conversationRoutes);
await app.register(linkPreviewRoutes);
await app.register(directReceiptRoutes);
await app.register(scheduledMessageRoutes);
await app.register(groupRoutes);
await app.register(safetyNumberRoutes);
await app.register(mediaRoutes);
await app.register(mediaSimilarRoutes);
await app.register(discoveryRoutes);
await app.register(blockRoutes);
await app.register(nearbyRoutes);
await app.register(contactInviteRoutes);
await app.register(researchRoutes);
await app.register(urlSafetyRoutes);
await app.register(taskRoutes);
await app.register(aiConsentRoutes);
await app.register(accountActivityRoutes);
await app.register(cloudSophiaRoutes);
await app.register(chatAssistRoutes);
await app.register(sophiaAgentRoutes);
await app.register(sophiaAvatarRoutes);
await app.register(sophiaChatRoutes);
await app.register(sophiaDocsRoutes);
await app.register(sophiaLibraryRoutes);
await app.register(sophiaDocumentRoutes());
await app.register(sophiaRoutineRoutes({
  executionDeps: {
    modelConfig: () => liveModelConfig(),
    searchConfig: () => liveRoutineSearchConfig(),
    log: app.log,
  },
}));
await app.register(sophiaInterviewRoutes);
await app.register(sophiaConnectionsRoutes);
await app.register(conciergeRoutes);
const moneyEmailService = new ConciergeMoneyService();
const moneyEmailReader = createConnectorMailReader({ db: prisma, config: liveConnectorConfig(), key: env.TOTP_ENCRYPTION_KEY });
startMoneyEmailSyncScheduler(
  async (userId) => {
    await runMoneyEmailSync(userId, {
      mailReader: moneyEmailReader,
      getOverview: (uid) => moneyEmailService.getOverview(uid),
    });
  },
  (fields) => app.log.info(fields, "money email sync scheduler"),
);
await app.register(integrationCalendarRoutes);
await app.register(integrationEmailRoutes);
await app.register(integrationWorkRoutes);
await app.register(integrationCollabRoutes);
await app.register(integrationWriteRoutes);
await app.register(dailyBriefRoutes);
await app.register(dailyYouRoutes);
await app.register(legalRoutes);
await app.register(workspaceRoutes);
await app.register(waitlistRoutes);
await app.register(billingWebhookRoutes);
await app.register(playBillingRoutes);
const playBillingSweep = setInterval(() => {
  const svc = new GooglePlayBillingService({
    store: new PrismaPlayBillingStore(prisma),
    playClient: getDefaultPlayApiClient(),
    packageName: env.GOOGLE_PLAY_PACKAGE_NAME ?? GOOGLE_PLAY_DEFAULT_PACKAGE_NAME,
  });
  void svc.runMonthlyGrantSweep().catch((err) => app.log.warn({ err }, "[play-billing] monthly sweep error"));
}, 6 * 60 * 60 * 1000);
playBillingSweep.unref();
await app.register(themeRoutes);
await app.register(livingRoutes);
await app.register(studioRoutes);
await app.register(voiceRoutes);
await app.register(dealRoomRoutes);
await app.register(groupPlanRoutes);
await app.register(notificationRoutes);
await app.register(accountMailRoutes);
await app.register(glowRoutes);
startGlowCleanup((fields) => app.log.info(fields, "glow cleanup"));
startNearbyCleanup((fields) => app.log.info(fields, "nearby cleanup"));
await app.register(pulseRoutes);
startDailyBriefScheduler((fields) => {
  app.log.info(fields, "daily brief scheduler");
});
startScheduledMessageSender((fields) => {
  app.log.info(fields, "scheduled message sender");
});
startEngagementScheduler((fields) => {
  app.log.info(fields, "engagement email scheduler");
});
startPulseScheduler((fields) => {
  app.log.info(fields, "pulse scheduler");
});
await app.register(placesRoutes);
await app.register(horizonRoutes);
await app.register(supportRoutes);
startSupportDigestScheduler((fields) => {
  app.log.info(fields, "support digest");
});
await app.register(companionRoutes);
await app.register(presenceRoutes);
  await app.register(musicShareRoutes);
  await app.register(listenTogetherRoutes);
  await app.register(chatPlaylistRoutes);
  await app.register(messagePinRoutes);
  await app.register(bookmarkRoutes);
  await app.register(musicProfileRoutes);
  await app.register(tasteMatchRoutes);
  startWeeklyRecapScheduler((fields) => {
    app.log.info(fields, "weekly music recap scheduler");
  });
startDocumentCleanupScheduler();
startRoutineScheduler({
  modelConfig: () => liveModelConfig(),
  searchConfig: () => liveRoutineSearchConfig(),
  log: app.log,
});
startHorizonScheduler((fields) => {
  app.log.info(fields, "horizon scheduler");
});
await registerCallIceServerRoute(app);
await registerRealtime(app);

const shutdown = async () => {
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
  redisSub.disconnect();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: env.PORT, host: "0.0.0.0" });
