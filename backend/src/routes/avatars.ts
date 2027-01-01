import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { requireUser } from "../auth.js";
import { updateAvatarSchema } from "../avatar.js";
import { prisma } from "../db.js";
import { publicUser } from "../util.js";

export async function avatarRoutes(app: FastifyInstance) {
  // Read another user's avatar only when sharing a conversation.
  app.get("/users/:userId/avatar", async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const { userId } = request.params as { userId: string };

    const user = await prisma.user.findFirst({
      where: {
        id: userId,
        OR: [
          { id: session.sub },
          {
            memberships: {
              some: {
                conversation: {
                  members: {
                    some: { userId: session.sub },
                  },
                },
              },
            },
          },
        ],
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        avatarModelUrl: true,
        avatarConfig: true,
        greetingText: true,
        greetingAnimation: true,
      },
    });

    if (!user) {
      return reply.code(404).send({ error: "User not found" });
    }

    reply.header("Cache-Control", "no-store");
    return { user };
  });

  // A user can update only their own avatar.
  app.patch("/me/avatar", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const session = await requireUser(request, reply);
    if (!session) return;

    const parsed = updateAvatarSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid avatar" });
    }

    const data = parsed.data;

    const updatedUser = await prisma.user.update({
      where: { id: session.sub },
      data: {
        ...(data.avatarUrl !== undefined
          ? { avatarUrl: data.avatarUrl }
          : {}),
        ...(data.avatarModelUrl !== undefined
          ? { avatarModelUrl: data.avatarModelUrl }
          : {}),
        ...(data.avatarConfig !== undefined
          ? {
              avatarConfig: data.avatarConfig === null
                ? Prisma.DbNull
                : data.avatarConfig,
            }
          : {}),
        ...(data.greetingText !== undefined
          ? { greetingText: data.greetingText || null }
          : {}),
        ...(data.greetingAnimation !== undefined
          ? { greetingAnimation: data.greetingAnimation }
          : {}),
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        avatarModelUrl: true,
        avatarConfig: true,
        greetingText: true,
        greetingAnimation: true,
      },
    });

    reply.header("Cache-Control", "no-store");
    return { user: publicUser(updatedUser, { relation: "self" }) };
  });
}