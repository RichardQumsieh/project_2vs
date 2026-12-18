import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { createPlacesService, PLACE_CATEGORIES, type PlaceCategory, type PlacesServiceDeps } from "../places-service.js";

export type PlacesRouteOptions = {
  deps?: PlacesServiceDeps;
  authenticate?: (request: Parameters<typeof requireUser>[0], reply: FastifyReply) => Promise<{ sub: string } | null>;
};

const searchQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  q: z.string().max(120).optional(),
  area: z.string().max(120).optional(),
  category: z.enum(PLACE_CATEGORIES as unknown as [PlaceCategory, ...PlaceCategory[]]).optional(),
  radius: z.coerce.number().min(300).max(25_000).optional(),
  lang: z.enum(["en", "ar"]).default("en"),
  limit: z.coerce.number().int().min(1).max(40).optional(),
});

const geocodeQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  lang: z.enum(["en", "ar"]).default("en"),
});

export async function placesRoutes(app: FastifyInstance, options: PlacesRouteOptions = {}) {
  const auth = options.authenticate ?? requireUser;
  const service = createPlacesService(
    options.deps ?? {
      googleApiKey: env.GOOGLE_PLACES_API_KEY,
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
      const { lat, lng, q, area, category, radius, lang, limit } = parsed.data;
      const result = await service.search({
        lat,
        lng,
        query: q,
        area,
        category,
        radiusMeters: radius,
        lang,
        limit,
      });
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
}
