import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireUser } from "../auth.js";
import { getBlockedUserIds } from "../blocks-store.js";
import { prisma } from "../db.js";
import {
  canFindUser,
  DailyCapLimiter,
  DISCOVERABILITY_VALUES,
  formatSuggestionReason,
  type Discoverability,
  type SuggestionKind,
} from "../discovery-privacy.js";
import { resolveModelMode } from "../model-provider.js";
import { personLikePattern, rankPeople } from "../people-lookup.js";
import { updateProfileSchema, userLookupQuery } from "../schemas.js";
import { callSophiaModel } from "../sophia-model.js";
import { publicUser } from "../util.js";
import { contactIdsAmong } from "./profile.js";

const DAILY_LOOKUP_CAP = 200;
const DAILY_SUGGESTIONS_CAP = 120;

const discoverySettingsSchema = z.object({
  discoverability: z.enum(DISCOVERABILITY_VALUES).optional(),
  showInSuggestions: z.boolean().optional(),
  interests: updateProfileSchema.shape.interests.optional(),
}).strict();

type CandidateRow = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarConfig: unknown;
  greetingText: string | null;
  greetingAnimation: string | null;
  coverUrl: string | null;
  bio: string | null;
  statusText: string | null;
  statusEmoji: string | null;
  statusExpiresAt: Date | null;
  statusPrivacy: string | null;
  discoverability?: string | null;
  interests?: string[];
  sharedInterestCount?: number;
};

// Bounded 12-hour cache for AI-phrased suggestion reasons so cloud AI cost stays negligible.
const REASON_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const REASON_CACHE_MAX = 500;
const reasonCache = new Map<string, { text: string; expiresAt: number }>();

async function phraseReasonWithCache(input: {
  cacheKey: string;
  fallback: string;
  kind: SuggestionKind;
  signals: string[];
  log: { warn: (o: Record<string, unknown>, m: string) => void; info: (o: Record<string, unknown>, m: string) => void };
}): Promise<string> {
  const now = Date.now();
  const cached = reasonCache.get(input.cacheKey);
  if (cached && cached.expiresAt > now) return cached.text;

  try {
    const { liveModelConfig } = await import("./sophia-avatar.js");
    const config = liveModelConfig();
    if (resolveModelMode(config) !== "real") return input.fallback;

    const result = await callSophiaModel({
      purpose: "discovery-suggestion-reason",
      config,
      log: input.log,
      temperature: 0.4,
      maxTokens: 40,
      timeoutMs: 4_000,
      messages: [
        {
          role: "system",
          content: "Write one short, friendly sentence (max 10 words, no quotes, no emoji) explaining why two messenger users might want to connect based strictly on the shared signals given.",
        },
        {
          role: "user",
          content: `Kind: ${input.kind}. Shared signals: ${input.signals.join(", ")}`,
        },
      ],
    });
    const text = result.text.trim().replace(/^["']|["']$/g, "").slice(0, 90);
    const chosen = text.length >= 6 ? text : input.fallback;
    if (reasonCache.size >= REASON_CACHE_MAX) {
      const oldest = reasonCache.keys().next().value;
      if (oldest) reasonCache.delete(oldest);
    }
    reasonCache.set(input.cacheKey, { text: chosen, expiresAt: now + REASON_CACHE_TTL_MS });
    return chosen;
  } catch {
    return input.fallback;
  }
}

export async function discoveryRoutes(app: FastifyInstance) {
  const dailyCaps = new DailyCapLimiter();

  app.get(
    "/me/discovery-settings",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      const user = await prisma.user.findUnique({
        where: { id: session.sub },
        select: { discoverability: true, showInSuggestions: true, interests: true },
      });
      if (!user) return reply.code(401).send({ error: "Unauthorized" });
      reply.header("Cache-Control", "no-store");
      return {
        discoverability: (user.discoverability as Discoverability) ?? "everyone",
        showInSuggestions: Boolean(user.showInSuggestions),
        interests: user.interests ?? [],
      };
    },
  );

  app.patch(
    "/me/discovery-settings",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;
      const parsed = discoverySettingsSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid discovery settings." });
      }
      const user = await prisma.user.update({
        where: { id: session.sub },
        data: {
          ...(parsed.data.discoverability !== undefined ? { discoverability: parsed.data.discoverability } : {}),
          ...(parsed.data.showInSuggestions !== undefined ? { showInSuggestions: parsed.data.showInSuggestions } : {}),
          ...(parsed.data.interests !== undefined ? { interests: parsed.data.interests } : {}),
        },
        select: { discoverability: true, showInSuggestions: true, interests: true },
      });
      reply.header("Cache-Control", "no-store");
      return {
        discoverability: (user.discoverability as Discoverability) ?? "everyone",
        showInSuggestions: Boolean(user.showInSuggestions),
        interests: user.interests ?? [],
      };
    },
  );

  app.patch(
    "/me/profile",
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;

      const parsed = updateProfileSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid profile interests" });
      }

      const user = await prisma.user.update({
        where: { id: session.sub },
        data: { interests: parsed.data.interests },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          interests: true,
        },
      });

      reply.header("Cache-Control", "no-store");
      return { user };
    },
  );

  app.get(
    "/users/lookup",
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;

      const cap = dailyCaps.consume("lookup", session.sub, DAILY_LOOKUP_CAP);
      if (!cap.allowed) {
        return reply.code(429).send({ error: "Daily search limit reached. Try again tomorrow." });
      }

      const parsed = userLookupQuery.safeParse(request.query);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid search" });
      const pattern = personLikePattern(parsed.data.q);
      if (!pattern) return reply.code(400).send({ error: "Invalid search" });

      const [rows, blockedIds] = await Promise.all([
        prisma.$queryRaw<CandidateRow[]>`
          SELECT "id", "username", "displayName", "avatarUrl", "avatarConfig", "greetingText", "greetingAnimation",
            "coverUrl", "bio", "statusText", "statusEmoji", "statusExpiresAt", "statusPrivacy", "discoverability"
          FROM "User"
          WHERE "id" <> ${session.sub}
            AND "discoverability" <> 'nobody'
            AND (
              lower("username") LIKE ${pattern} ESCAPE '\\'
              OR lower(coalesce("displayName", '')) LIKE ${pattern} ESCAPE '\\'
            )
          ORDER BY "username" ASC
          LIMIT 30
        `,
        getBlockedUserIds(session.sub),
      ]);

      const permitted = rows.filter((person) =>
        canFindUser(person, parsed.data.q, { isBlocked: blockedIds.has(person.id) }),
      );
      const ranked = rankPeople(permitted, parsed.data.q).slice(0, 8);
      const contacts = await contactIdsAmong(session.sub, ranked.map((user) => user.id));
      reply.header("Cache-Control", "no-store");
      return {
        users: ranked.map((user) => publicUser(user, { relation: contacts.has(user.id) ? "contact" : "stranger" })),
      };
    },
  );

  app.get(
    "/users/recommendations",
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;

      const [currentUser, blockedIds] = await Promise.all([
        prisma.user.findUnique({
          where: { id: session.sub },
          select: { interests: true },
        }),
        getBlockedUserIds(session.sub),
      ]);
      if (!currentUser) {
        return reply.code(401).send({ error: "Unauthorized" });
      }

      if (currentUser.interests.length === 0) {
        reply.header("Cache-Control", "no-store");
        return { users: [] };
      }

      const users = await prisma.$queryRaw<Array<CandidateRow & { interests: string[]; sharedInterestCount: number }>>`
        SELECT
          candidate."id",
          candidate."username",
          candidate."displayName",
          candidate."avatarUrl",
          candidate."avatarConfig",
          candidate."greetingText",
          candidate."greetingAnimation",
          candidate."coverUrl",
          candidate."bio",
          candidate."statusText",
          candidate."statusEmoji",
          candidate."statusExpiresAt",
          candidate."statusPrivacy",
          candidate."interests",
          (
            SELECT COUNT(*)::int
            FROM unnest(candidate."interests") AS candidate_interest(value)
            WHERE candidate_interest.value = ANY(${currentUser.interests}::text[])
          ) AS "sharedInterestCount"
        FROM "User" AS candidate
        WHERE candidate."id" <> ${session.sub}
          AND candidate."showInSuggestions" = true
          AND candidate."interests" && ${currentUser.interests}::text[]
          AND NOT EXISTS (
            SELECT 1
            FROM "ConversationMember" AS own_membership
            INNER JOIN "ConversationMember" AS other_membership
              ON other_membership."conversationId" = own_membership."conversationId"
            WHERE own_membership."userId" = ${session.sub}
              AND other_membership."userId" = candidate."id"
          )
        ORDER BY "sharedInterestCount" DESC, candidate."createdAt" DESC, candidate."id" ASC
        LIMIT 20
      `;

      const visible = users.filter((user) => !blockedIds.has(user.id));
      reply.header("Cache-Control", "no-store");
      return {
        users: visible.map((user) => ({
          ...publicUser(user),
          interests: user.interests,
          sharedInterestCount: user.sharedInterestCount,
        })),
      };
    },
  );

  /**
   * Unified friend suggestions:
   * 1. Mutual friends (friends of your accepted DIRECT contacts)
   * 2. Shared interests (explicit profile interests)
   * 3. Sophia-knowledge suggestions (facts explicitly marked shareForDiscovery=true)
   * Only candidates with showInSuggestions=true appear; blocked users & existing DIRECT chats are excluded.
   */
  app.get(
    "/users/suggestions",
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const session = await requireUser(request, reply);
      if (!session) return;

      const cap = dailyCaps.consume("suggestions", session.sub, DAILY_SUGGESTIONS_CAP);
      if (!cap.allowed) {
        return reply.code(429).send({ error: "Daily suggestions limit reached. Try again tomorrow." });
      }

      const [me, blockedIds, myDirectMemberships, myDiscoveryFacts] = await Promise.all([
        prisma.user.findUnique({
          where: { id: session.sub },
          select: { interests: true, showInSuggestions: true },
        }),
        getBlockedUserIds(session.sub),
        prisma.conversationMember.findMany({
          where: {
            userId: { not: session.sub },
            conversation: {
              type: "DIRECT",
              members: { some: { userId: session.sub } },
            },
          },
          select: {
            userId: true,
            conversation: { select: { requestStatus: true } },
            user: { select: { id: true, displayName: true, username: true } },
          },
        }),
        prisma.sophiaProfileFact.findMany({
          where: { userId: session.sub, shareForDiscovery: true },
          select: { discoveryTags: true },
        }),
      ]);

      if (!me) return reply.code(401).send({ error: "Unauthorized" });

      const existingDirectIds = new Set<string>([session.sub]);
      const acceptedContactNames = new Map<string, string>();
      for (const row of myDirectMemberships) {
        existingDirectIds.add(row.userId);
        if (row.conversation.requestStatus === "accepted" && !blockedIds.has(row.userId)) {
          acceptedContactNames.set(row.userId, row.user.displayName?.trim() || row.user.username);
        }
      }
      const excludedIds = new Set<string>([...existingDirectIds, ...blockedIds]);

      // Track best suggestion per candidate id
      type Entry = {
        userId: string;
        kind: SuggestionKind;
        score: number;
        mutualCount: number;
        mutualNames: string[];
        sharedInterests: string[];
        sharedTopics: string[];
      };
      const entries = new Map<string, Entry>();

      const touch = (userId: string, kind: SuggestionKind): Entry => {
        const existing = entries.get(userId);
        if (existing) return existing;
        const created: Entry = { userId, kind, score: 0, mutualCount: 0, mutualNames: [], sharedInterests: [], sharedTopics: [] };
        entries.set(userId, created);
        return created;
      };

      // 1. Mutual friends
      const acceptedIds = [...acceptedContactNames.keys()];
      if (acceptedIds.length > 0) {
        const secondHop = await prisma.conversationMember.findMany({
          where: {
            userId: { in: acceptedIds },
            conversation: { type: "DIRECT", requestStatus: "accepted" },
          },
          select: {
            userId: true,
            conversation: {
              select: {
                members: {
                  where: { userId: { notIn: [...excludedIds] } },
                  select: { userId: true },
                },
              },
            },
          },
          take: 400,
        });
        const mutualByCandidate = new Map<string, Set<string>>();
        for (const row of secondHop) {
          for (const other of row.conversation.members) {
            if (excludedIds.has(other.userId)) continue;
            const set = mutualByCandidate.get(other.userId) ?? new Set<string>();
            set.add(row.userId);
            mutualByCandidate.set(other.userId, set);
          }
        }
        for (const [candidateId, viaIds] of mutualByCandidate) {
          const entry = touch(candidateId, "mutual");
          entry.mutualCount = viaIds.size;
          entry.mutualNames = [...viaIds].slice(0, 2).map((id) => acceptedContactNames.get(id) ?? "").filter(Boolean);
          entry.score += viaIds.size * 10;
        }
      }

      // 2. Shared interests
      const myInterests = me.interests ?? [];
      if (myInterests.length > 0) {
        const interestRows = await prisma.user.findMany({
          where: {
            id: { notIn: [...excludedIds] },
            showInSuggestions: true,
            interests: { hasSome: myInterests },
          },
          select: { id: true, interests: true },
          take: 30,
        });
        const myInterestSet = new Set(myInterests);
        for (const row of interestRows) {
          const shared = row.interests.filter((item) => myInterestSet.has(item));
          if (!shared.length) continue;
          const entry = touch(row.id, "interests");
          entry.sharedInterests = shared;
          entry.score += shared.length * 6;
          if (entry.mutualCount === 0) entry.kind = "interests";
        }
      }

      // 3. Sophia-knowledge facts explicitly marked shareForDiscovery=true
      const myTags = [...new Set(myDiscoveryFacts.flatMap((row) => row.discoveryTags))];
      if (myTags.length > 0) {
        const factRows = await prisma.sophiaProfileFact.findMany({
          where: {
            userId: { notIn: [...excludedIds] },
            shareForDiscovery: true,
            discoveryTags: { hasSome: myTags },
            user: { showInSuggestions: true },
          },
          select: { userId: true, discoveryTags: true },
          take: 60,
        });
        const myTagSet = new Set(myTags);
        const topicsByCandidate = new Map<string, Set<string>>();
        for (const row of factRows) {
          const set = topicsByCandidate.get(row.userId) ?? new Set<string>();
          for (const tag of row.discoveryTags) {
            if (myTagSet.has(tag)) set.add(tag);
          }
          if (set.size > 0) topicsByCandidate.set(row.userId, set);
        }
        for (const [candidateId, topics] of topicsByCandidate) {
          const entry = touch(candidateId, "sophia");
          entry.sharedTopics = [...topics].slice(0, 4);
          entry.score += entry.sharedTopics.length * 5;
          if (entry.mutualCount === 0 && entry.sharedInterests.length === 0) entry.kind = "sophia";
        }
      }

      const rankedIds = [...entries.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 20)
        .map((entry) => entry.userId);

      if (rankedIds.length === 0) {
        reply.header("Cache-Control", "no-store");
        return { suggestions: [], showInSuggestions: Boolean(me.showInSuggestions) };
      }

      // Final filter: only users who explicitly opted in (showInSuggestions=true)
      const users = await prisma.user.findMany({
        where: { id: { in: rankedIds }, showInSuggestions: true },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          avatarConfig: true,
          greetingText: true,
          greetingAnimation: true,
          coverUrl: true,
          bio: true,
          statusText: true,
          statusEmoji: true,
          statusExpiresAt: true,
          statusPrivacy: true,
          interests: true,
        },
      });
      const userById = new Map(users.map((user) => [user.id, user]));

      const ordered = rankedIds
        .map((id) => ({ user: userById.get(id), entry: entries.get(id)! }))
        .filter((row): row is { user: (typeof users)[number]; entry: Entry } => Boolean(row.user));

      const suggestions = await Promise.all(
        ordered.map(async ({ user, entry }) => {
          const fallback = formatSuggestionReason({
            kind: entry.kind,
            mutualCount: entry.mutualCount,
            mutualNames: entry.mutualNames,
            sharedInterests: entry.sharedInterests,
            sharedTopics: entry.sharedTopics,
          });
          const signals = entry.kind === "mutual"
            ? entry.mutualNames.length ? entry.mutualNames : [`${entry.mutualCount} mutual contacts`]
            : entry.kind === "interests"
              ? entry.sharedInterests
              : entry.sharedTopics;
          // Only use cached AI phrasing for sophia-knowledge or rich interest matches; mutual is already crisp.
          const reason = entry.kind === "sophia" && signals.length > 0
            ? await phraseReasonWithCache({
                cacheKey: `${session.sub}:${user.id}:${entry.kind}:${signals.join(",")}`,
                fallback,
                kind: entry.kind,
                signals,
                log: request.log,
              })
            : fallback;
          return {
            user: publicUser(user, { relation: "stranger" }),
            kind: entry.kind,
            reason,
            mutualCount: entry.mutualCount,
            sharedInterests: entry.sharedInterests,
            sharedTopics: entry.sharedTopics,
          };
        }),
      );

      reply.header("Cache-Control", "no-store");
      return {
        suggestions,
        showInSuggestions: Boolean(me.showInSuggestions),
      };
    },
  );
}
