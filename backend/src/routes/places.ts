import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { isPlaceHidden, type HiddenHorizonPlace } from "../horizon-service.js";
import {
  PLACE_CATEGORIES,
  createPlacesService,
  isValidGooglePhotoRef,
  verifyGooglePhotoSignature,
  type PlaceCategory,
  type PlacesServiceDeps,
} from "../places-service.js";

export type PlacesRouteOptions = {
  deps?: PlacesServiceDeps;
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
  photoSigningSecret?: string;
  publicOrigin?: string | null;
  listHidden?: (userId: string) => Promise<HiddenHorizonPlace[]>;
};

const searchQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  q: z.string().max(120).optional(),
  area: z.string().max(120).optional(),
  category: z.enum(PLACE_CATEGORIES as unknown as [PlaceCategory, ...PlaceCategory[]]).optional(),
  sort: z.enum(["relevance", "distance", "rating"]).optional(),
  radius: z.coerce.number().min(300).max(25_000).optional(),
  lang: z.enum(["en", "ar"]).default("en"),
  limit: z.coerce.number().int().min(1).max(40).optional(),
});

const geocodeQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  lang: z.enum(["en", "ar"]).default("en"),
});

// Google Places API (New) and legacy photo references routinely exceed 300 chars.
const photoQuerySchema = z.object({
  ref: z.string().min(10).max(1200),
  w: z.coerce.number().int().min(200).max(1200).default(800),
  sig: z.string().min(16).max(64).optional(),
});

function resolveRequestOrigin(request: FastifyRequest, configured?: string | null): string | null {
  const clean = (configured ?? "").trim().replace(/\/$/, "");
  if (clean && /^https?:\/\//i.test(clean)) return clean;
  const host = (request.headers["x-forwarded-host"] ?? request.headers.host ?? "") as string;
  const firstHost = host.split(",")[0]?.trim();
  if (!firstHost || firstHost.startsWith("localhost") && !request.headers["x-forwarded-proto"]) {
    if (!firstHost) return null;
  }
  const protoHeader = (request.headers["x-forwarded-proto"] ?? "") as string;
  const proto = protoHeader.split(",")[0]?.trim() || (firstHost.startsWith("localhost") || firstHost.startsWith("127.") ? "http" : "https");
  return firstHost ? `${proto}://${firstHost}` : null;
}

export async function placesRoutes(app: FastifyInstance, options: PlacesRouteOptions = {}) {
  const auth = options.authenticate ?? requireUser;
  const signingSecret = options.photoSigningSecret ?? env.JWT_SECRET;
  const defaultOrigin = options.publicOrigin !== undefined ? options.publicOrigin : (env.API_PUBLIC_ORIGIN ?? null);
  const service = createPlacesService(
    options.deps
      ? { photoSigningSecret: signingSecret, publicOrigin: defaultOrigin, ...options.deps }
      : {
          googleApiKey: env.GOOGLE_PLACES_API_KEY,
          photoSigningSecret: signingSecret,
          publicOrigin: defaultOrigin,
        },
  );

  app.get(
    "/places/search",
    { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = searchQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid places search parameters", details: parsed.error.flatten() });
      }
      const { lat, lng, q, area, category, sort, radius, lang, limit } = parsed.data;
      const publicOrigin = resolveRequestOrigin(request, defaultOrigin);
      const [result, hiddenPlaces] = await Promise.all([
        service.search({
        lat,
        lng,
        query: q,
        area,
        category,
        sort,
        radiusMeters: radius,
        lang,
        limit,
        publicOrigin,
      }),
        options.listHidden
          ? options.listHidden(session.sub).catch(() => [] as HiddenHorizonPlace[])
          : import("../horizon-store.js")
              .then((m) => m.prismaHorizonRepository().listHidden?.(session.sub) ?? [])
              .catch(() => [] as HiddenHorizonPlace[]),
      ]);
      if (hiddenPlaces.length > 0) {
        return {
          ...result,
          places: result.places.filter((p) => !isPlaceHidden(p, hiddenPlaces)),
        };
      }
      return result;
    },
  );

  app.get(
    "/places/geocode",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await auth(request, reply);
      if (!session) return;
      const parsed = geocodeQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Provide at least 2 characters to search an area" });
      }
      const results = await service.geocode(parsed.data.q, parsed.data.lang);
      return { results };
    },
  );

  /**
   * Proxies Google Places photo media (both New API and Legacy API) server-side so
   * GOOGLE_PLACES_API_KEY never reaches mobile or web clients.
   */
  app.get(
    "/places/photo",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const parsed = photoQuerySchema.safeParse(request.query);
      if (!parsed.success || !isValidGooglePhotoRef(parsed.data.ref)) {
        return reply.code(400).send({ error: "Invalid photo reference" });
      }
      const { ref, w, sig } = parsed.data;
      const sigOk = sig ? verifyGooglePhotoSignature(ref, w, sig, signingSecret) : false;
      if (!sigOk) {
        const session = await auth(request, reply);
        if (!session) return;
      }
      try {
        const { contentType, body } = await service.fetchGooglePhoto(ref, w);
        return reply
          .header("Content-Type", contentType)
          .header("Cache-Control", "public, max-age=86400")
          .header("Cross-Origin-Resource-Policy", "cross-origin")
          .send(body);
      } catch {
        return reply.code(404).send({ error: "Photo unavailable" });
      }
    },
  );
}
