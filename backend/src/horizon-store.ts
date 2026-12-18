import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import type {
  HorizonEditionDocument,
  HorizonItem,
  HorizonRepository,
  SavedHorizonItem,
  StoredHorizonEdition,
} from "./horizon-service.js";

/** Postgres storage for Horizon daily city editions and user bookmarks. */
export function prismaHorizonRepository(db: typeof prisma = prisma): HorizonRepository {
  return {
    async findEdition(cityKey, date) {
      const row = await db.horizonEdition.findUnique({ where: { cityKey_date: { cityKey, date } } });
      if (!row) return null;
      return {
        cityKey: row.cityKey,
        date: row.date,
        mode: row.mode === "ai" ? "ai" : "sources",
        aiCalls: row.aiCalls,
        generatedAt: row.generatedAt,
        document: row.document as unknown as HorizonEditionDocument,
      };
    },
    async saveEdition(value) {
      const data = {
        mode: value.mode,
        aiCalls: value.aiCalls,
        generatedAt: value.generatedAt,
        document: value.document as unknown as Prisma.InputJsonValue,
      };
      await db.horizonEdition.upsert({
        where: { cityKey_date: { cityKey: value.cityKey, date: value.date } },
        create: { cityKey: value.cityKey, date: value.date, ...data },
        update: data,
      });
    },
    async listSaved(userId) {
      const rows = await db.horizonSave.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return rows.map((row) => ({
        itemId: row.itemId,
        cityKey: row.cityKey,
        editionDate: row.editionDate,
        item: row.item as unknown as HorizonItem,
        createdAt: row.createdAt.toISOString(),
      }));
    },
    async saveItem(userId, entry) {
      const row = await db.horizonSave.upsert({
        where: { userId_itemId: { userId, itemId: entry.itemId } },
        create: {
          userId,
          itemId: entry.itemId,
          cityKey: entry.cityKey,
          editionDate: entry.editionDate,
          item: entry.item as unknown as Prisma.InputJsonValue,
        },
        update: {
          cityKey: entry.cityKey,
          editionDate: entry.editionDate,
          item: entry.item as unknown as Prisma.InputJsonValue,
        },
      });
      return {
        itemId: row.itemId,
        cityKey: row.cityKey,
        editionDate: row.editionDate,
        item: row.item as unknown as HorizonItem,
        createdAt: row.createdAt.toISOString(),
      };
    },
    async deleteSaved(userId, itemId) {
      const res = await db.horizonSave.deleteMany({ where: { userId, itemId } });
      return res.count > 0;
    },
  };
}

/** In-memory repository for unit tests. */
export function memoryHorizonRepository(): HorizonRepository {
  const editions = new Map<string, StoredHorizonEdition>();
  const saves = new Map<string, SavedHorizonItem>();
  return {
    async findEdition(cityKey, date) {
      return editions.get(`${cityKey}:${date}`) ?? null;
    },
    async saveEdition(edition) {
      editions.set(`${edition.cityKey}:${edition.date}`, edition);
    },
    async listSaved(userId) {
      return [...saves.entries()]
        .filter(([k]) => k.startsWith(`${userId}:`))
        .map(([, v]) => v);
    },
    async saveItem(userId, entry) {
      const saved: SavedHorizonItem = {
        ...entry,
        createdAt: new Date().toISOString(),
      };
      saves.set(`${userId}:${entry.itemId}`, saved);
      return saved;
    },
    async deleteSaved(userId, itemId) {
      return saves.delete(`${userId}:${itemId}`);
    },
  };
}
