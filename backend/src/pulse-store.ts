import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import type { PulseEditionDocument, PulseLanguage } from "./pulse-editor.js";
import type { PulseRepository, PulseSpark, SavedPulseItem, StoredEdition } from "./pulse-service.js";

type EditionRow = { date: string; mode: string; aiCalls: number; generatedAt: Date; document: unknown };

function edition(row: EditionRow | null): StoredEdition | null {
  if (!row) return null;
  return {
    date: row.date,
    mode: row.mode === "ai" ? "ai" : "sources",
    aiCalls: row.aiCalls,
    generatedAt: row.generatedAt,
    document: row.document as PulseEditionDocument,
  };
}

function spark(row: { id: string; itemId: string; title: string; idea: string; firstStep: string; language: string; createdAt: Date }): PulseSpark {
  return {
    id: row.id,
    itemId: row.itemId,
    title: row.title,
    idea: row.idea,
    firstStep: row.firstStep,
    language: (row.language === "ar" ? "ar" : "en") as PulseLanguage,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Postgres storage for Pulse (tables are created by prisma db push on container start). */
export function prismaPulseRepository(db: typeof prisma = prisma): PulseRepository {
  return {
    async findEdition(date) {
      return edition(await db.pulseEdition.findUnique({ where: { date } }));
    },
    async latestEditionBefore(date) {
      return edition(await db.pulseEdition.findFirst({ where: { date: { lt: date } }, orderBy: { date: "desc" } }));
    },
    async saveEdition(value) {
      const data = {
        mode: value.mode,
        aiCalls: value.aiCalls,
        generatedAt: value.generatedAt,
        document: value.document as unknown as Prisma.InputJsonValue,
      };
      await db.pulseEdition.upsert({ where: { date: value.date }, create: { date: value.date, ...data }, update: data });
    },
    async recordRead(userId, day, itemId) {
      const existing = await db.pulseRead.findUnique({ where: { userId_day: { userId, day } } });
      if (existing?.itemIds.includes(itemId)) return;
      const itemIds = [...(existing?.itemIds ?? []), itemId].slice(-60);
      await db.pulseRead.upsert({
        where: { userId_day: { userId, day } },
        create: { userId, day, itemIds },
        update: { itemIds },
      });
    },
    async readDays(userId, sinceDay) {
      return db.pulseRead.findMany({ where: { userId, day: { gte: sinceDay } }, select: { day: true, itemIds: true } });
    },
    async listSaved(userId) {
      const rows = await db.pulseSave.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 300 });
      return rows.map((row) => row.item as unknown as SavedPulseItem);
    },
    async countSaved(userId) {
      return db.pulseSave.count({ where: { userId } });
    },
    async saveItem(userId, item) {
      const json = item as unknown as Prisma.InputJsonValue;
      await db.pulseSave.upsert({
        where: { userId_itemId: { userId, itemId: item.itemId } },
        create: { userId, itemId: item.itemId, editionDate: item.editionDate, item: json },
        update: { item: json },
      });
    },
    async unsaveItem(userId, itemId) {
      await db.pulseSave.deleteMany({ where: { userId, itemId } });
    },
    async countSparksSince(userId, since) {
      return db.pulseSpark.count({ where: { userId, createdAt: { gte: since } } });
    },
    async addSpark(userId, value) {
      return spark(await db.pulseSpark.create({ data: { userId, ...value } }));
    },
    async listSparks(userId, limit) {
      const rows = await db.pulseSpark.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: limit });
      return rows.map(spark);
    },
    async userInterests(userId) {
      const user = await db.user.findUnique({ where: { id: userId }, select: { interests: true } });
      return user?.interests ?? [];
    },
  };
}
