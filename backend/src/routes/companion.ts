import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { prisma } from "../db.js";
import { env } from "../env.js";
import {
  generateCompanyReply,
  generateLittleWinsReflection,
  type CompanionModelFn,
} from "../companion-service.js";
import { ensureHorizonEdition } from "../horizon-service.js";
import { prismaHorizonRepository } from "../horizon-store.js";
import { isSophiaModelConfigured } from "../model-provider.js";
import { createPlacesService } from "../places-service.js";
import { callSophiaModel } from "../sophia-model.js";
import { prismaProfileStore } from "../sophia-profile-store.js";

export type CompanionRouteOptions = {
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
  model?: CompanionModelFn | null;
};

function defaultCompanionModel(): CompanionModelFn | null {
  const cfg = {
    apiKey: env.SOPHIA_MODEL_API_KEY,
    baseUrl: env.SOPHIA_MODEL_BASE_URL,
    model: env.SOPHIA_MODEL_NAME,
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
      temperature: 0.7,
      timeoutMs: 18_000,
      purpose,
    });
    return res.text;
  };
}

const companyBodySchema = z.object({
  activity: z.enum(["walking", "eating", "working", "unwinding"]).default("unwinding"),
  message: z.string().trim().min(1).max(800),
  lang: z.enum(["en", "ar"]).default("en"),
});

const reflectBodySchema = z.object({
  wins: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(280),
        mood: z.string().trim().max(40).default("quiet"),
        date: z.string().trim().max(40).default(""),
      }),
    )
    .max(20),
  lang: z.enum(["en", "ar"]).default("en"),
});

const welcomeQuerySchema = z.object({
  city: z.string().max(100).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  lang: z.enum(["en", "ar"]).default("en"),
});

export async function companionRoutes(app: FastifyInstance, options: CompanionRouteOptions = {}) {
  const auth = options.authenticate ?? requireUser;
  const getModel = () => (options.model !== undefined ? options.model : defaultCompanionModel());

  app.get(
    "/companion/welcome-back",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = welcomeQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid welcome-back query" });

      const { city, lat, lng, lang } = parsed.data;
      const user = await prisma.user.findUnique({
        where: { id: session.sub },
        select: { displayName: true },
      }).catch(() => null);

      let rememberedFact: string | null = null;
      try {
        const store = prismaProfileStore(env.TOTP_ENCRYPTION_KEY);
        const facts = await store.listFacts(session.sub);
        const pick = facts.find(
          (f) =>
            (f.category === "preferences" || f.category === "life" || f.category === "goals") &&
            f.value.length >= 4 &&
            f.value.length <= 120,
        );
        rememberedFact = pick?.value ?? null;
      } catch {
        rememberedFact = null;
      }

      let nudge: {
        id: string;
        title: string;
        neighborhood: string;
        costLabel: string;
        firstStep: string;
        photoUrl: string | null;
        lat: number | null;
        lng: number | null;
        googlePlaceId: string | null;
        mapsUrl: string | null;
      } | null = null;

      try {
        const host = (request.headers["x-forwarded-host"] ?? request.headers.host ?? "") as string;
        const firstHost = host.split(",")[0]?.trim();
        const proto = ((request.headers["x-forwarded-proto"] ?? "") as string).split(",")[0]?.trim() || "https";
        const publicOrigin = env.API_PUBLIC_ORIGIN || (firstHost ? `${proto}://${firstHost}` : null);
        const placesService = createPlacesService({
          googleApiKey: env.GOOGLE_PLACES_API_KEY,
          photoSigningSecret: env.JWT_SECRET,
          publicOrigin,
        });
        const { edition } = await ensureHorizonEdition(
          { repo: prismaHorizonRepository(), placesService, model: null },
          { city, lat, lng, publicOrigin },
        );
        const affordable = [...edition.document.items]
          .filter((it) => it.scope === "city")
          .sort((a, b) => (a.costs.totalMin - b.costs.totalMin) || ((a.distanceMeters ?? 9999) - (b.distanceMeters ?? 9999)));
        const pick = affordable[0];
        if (pick) {
          const copy = lang === "ar" ? pick.ar : pick.en;
          nudge = {
            id: pick.id,
            title: copy.title,
            neighborhood: copy.neighborhood,
            costLabel: lang === "ar" ? pick.costs.labelAr : pick.costs.labelEn,
            firstStep:
              (lang === "ar" ? pick.firstStep?.ar : pick.firstStep?.en) ||
              (lang === "ar"
                ? "خطوة صغيرة: اخرج لـ ٢٠ دقيقة فقط وخذ استراحة هادئة هناك."
                : "Easy first step: step out for just 20 minutes — no big plan needed."),
            photoUrl: pick.photoUrl ?? null,
            lat: pick.lat,
            lng: pick.lng,
            googlePlaceId: pick.googlePlaceId ?? null,
            mapsUrl: pick.mapsUrl,
          };
        }
      } catch {
        // Welcome-back still works gracefully without a nudge
      }

      const firstName = user?.displayName?.split(/\s+/)[0] || "";
      const greeting =
        lang === "ar"
          ? firstName ? `أهلاً بعودتك، ${firstName}` : "أهلاً بعودتك"
          : firstName ? `Good to see you, ${firstName}` : "Good to see you";

      const note = rememberedFact
        ? lang === "ar"
          ? `تذكّرت شيئاً عنك: ${rememberedFact}. أنا هنا معك اليوم بأي وتيرة تناسبك.`
          : `I remembered this about you: ${rememberedFact}. I'm right here today — whatever pace you need.`
        : lang === "ar"
          ? "لا حاجة لأن يكون اليوم مثالياً. أنا هنا إن أردت الجلوس معي بهدوء، أو أخذ خطوة صغيرة للخارج."
          : "Today doesn't have to be big or perfect. I'm right here if you want quiet company, or one easy step out the door.";

      return {
        greeting,
        note,
        remembered: rememberedFact,
        nudge,
      };
    },
  );

  app.post(
    "/companion/company-reply",
    { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = companyBodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Please enter a short message" });
      const user = await prisma.user.findUnique({ where: { id: session.sub }, select: { displayName: true } }).catch(() => null);
      return await generateCompanyReply(
        { ...parsed.data, userName: user?.displayName ?? null },
        getModel(),
      );
    },
  );

  app.post(
    "/companion/reflect",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = reflectBodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid little wins payload" });
      const user = await prisma.user.findUnique({ where: { id: session.sub }, select: { displayName: true } }).catch(() => null);
      return await generateLittleWinsReflection(
        { ...parsed.data, userName: user?.displayName ?? null },
        getModel(),
      );
    },
  );
}
