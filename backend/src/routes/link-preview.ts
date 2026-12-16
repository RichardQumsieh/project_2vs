/**
 * Link previews for the sender's app.
 *
 *   GET /link-preview?url=          title, description, site name, YouTube id and a signed image path
 *   GET /link-preview/image?u=&s=   the preview image through the SSRF-safe proxy (signed URLs only)
 *
 * Only the sender calls this, before sending; the preview is then carried inside the encrypted
 * message, so the server never links recipients to URLs.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireUser } from "../auth.js";
import { env } from "../env.js";
import { fetchLinkPreview, previewImagePath, type LinkPreviewDeps } from "../link-preview.js";
import { decodeProxiedUrl, loadProxiedImage, verifyImageSignature } from "../pulse-image-fetch.js";
import { safeRemoteUrl } from "../pulse-image-net.js";

export type LinkPreviewRouteOptions = {
  net?: LinkPreviewDeps;
  secret?: string;
  /** Tests replace the session check. */
  authenticate?: (request: FastifyRequest, reply: FastifyReply) => Promise<{ sub: string } | null>;
};

export async function linkPreviewRoutes(app: FastifyInstance, opts: LinkPreviewRouteOptions = {}) {
  const authenticate = opts.authenticate ?? requireUser;
  const secret = () => opts.secret ?? env.JWT_SECRET;

  app.get("/link-preview", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await authenticate(request, reply);
    if (!session) return;
    const raw = (request.query as { url?: unknown }).url;
    const url = typeof raw === "string" && raw.length <= 2048 ? safeRemoteUrl(raw, { allowHttp: true }) : null;
    if (!url) return reply.code(400).send({ error: "That link can't be previewed." });
    const preview = await fetchLinkPreview(url.toString(), opts.net ?? {});
    reply.header("Cache-Control", "private, max-age=600");
    if (!preview) return { preview: null };
    const { imageUrl, ...rest } = preview;
    return { preview: { ...rest, ...(imageUrl ? { imagePath: previewImagePath(imageUrl, secret()) } : {}) } };
  });

  app.get("/link-preview/image", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
    const query = request.query as { u?: string; s?: string };
    const url = typeof query.u === "string" ? decodeProxiedUrl(query.u) : null;
    if (!url || typeof query.s !== "string" || !verifyImageSignature(url, query.s, secret())) return reply.code(404).send({ error: "No such image." });
    const image = await loadProxiedImage(url, opts.net ?? {});
    if (!image) {
      reply.header("Cache-Control", "public, max-age=600");
      return reply.code(404).send({ error: "This image isn't available." });
    }
    reply.header("Content-Type", image.type);
    reply.header("Cache-Control", "public, max-age=86400, immutable");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    return reply.send(image.body);
  });
}
