import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.js";
import {
  ListenTogetherError,
  listenTogetherHub,
  validateTogetherMedia,
  type ListenTogetherHub,
} from "../listen-together.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function listenTogetherRoutes(
  app: FastifyInstance,
  options?: { hub?: ListenTogetherHub },
) {
  const hub = options?.hub ?? listenTogetherHub;

  app.get("/conversations/:id/together", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: "Invalid conversation id." });
    try {
      return await hub.getActiveSession(id, session.sub);
    } catch (error) {
      if (error instanceof ListenTogetherError) {
        return reply.code(error.status).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post("/conversations/:id/together", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: "Invalid conversation id." });

    const body = (request.body ?? {}) as Record<string, unknown>;
    const media = validateTogetherMedia(body.media);
    if (!media) {
      return reply.code(400).send({ error: "Valid YouTube or Studio media is required." });
    }
    const controlMode = body.controlMode === "everyone" ? "everyone" : "host-only";
    const initialPositionMs =
      typeof body.initialPositionMs === "number" && Number.isFinite(body.initialPositionMs)
        ? body.initialPositionMs
        : 0;
    const playing = body.playing !== false;

    try {
      const result = await hub.startSession({
        conversationId: id,
        userId: session.sub,
        media,
        controlMode,
        initialPositionMs,
        playing,
      });
      return reply.code(201).send(result);
    } catch (error) {
      if (error instanceof ListenTogetherError) {
        return reply.code(error.status).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post("/together/:sessionId/join", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { sessionId } = request.params as { sessionId: string };
    if (!UUID_RE.test(sessionId)) return reply.code(400).send({ error: "Invalid session id." });
    try {
      return await hub.joinSession(sessionId, session.sub);
    } catch (error) {
      if (error instanceof ListenTogetherError) {
        return reply.code(error.status).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post("/together/:sessionId/leave", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { sessionId } = request.params as { sessionId: string };
    if (!UUID_RE.test(sessionId)) return reply.code(400).send({ error: "Invalid session id." });
    const body = (request.body ?? {}) as Record<string, unknown>;
    try {
      return await hub.leaveSession(sessionId, session.sub, {
        endForAll: body.endForAll === true,
        nextHostUserId:
          typeof body.nextHostUserId === "string" ? body.nextHostUserId : undefined,
      });
    } catch (error) {
      if (error instanceof ListenTogetherError) {
        return reply.code(error.status).send({ error: error.message });
      }
      throw error;
    }
  });

  app.post("/together/:sessionId/end", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;
    const { sessionId } = request.params as { sessionId: string };
    if (!UUID_RE.test(sessionId)) return reply.code(400).send({ error: "Invalid session id." });
    try {
      return await hub.endSession(sessionId, session.sub);
    } catch (error) {
      if (error instanceof ListenTogetherError) {
        return reply.code(error.status).send({ error: error.message });
      }
      throw error;
    }
  });
}
