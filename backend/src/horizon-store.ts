import type { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import type {
  HiddenHorizonPlace,
  HidePlaceReason,
  HorizonEditionDocument,
  HorizonItem,
  HorizonRepository,
  SavedHorizonItem,
  StoredHorizonEdition,
} from "./horizon-service.js";

/** Prisma-backed repository for daily shared Horizon editions, user saves, and user hidden places. */
export function prismaHorizonRepository(db: typeof prisma = prisma): HorizonRepository {
  return {
    async findEdition(cityKey, date) {
      const row = await db.horizonEdition.findUnique({
        where: { cityKey_date: { cityKey, date } },
      });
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
    async saveEdition(edition) {
      await db.horizonEdition.upsert({
        where: { cityKey_date: { cityKey: edition.cityKey, date: edition.date } },
        create: {
          cityKey: edition.cityKey,
          date: edition.date,
          mode: edition.mode,
          aiCalls: edition.aiCalls,
          generatedAt: edition.generatedAt,
          document: edition.document as unknown as Prisma.InputJsonValue,
        },
        update: {
          mode: edition.mode,
          aiCalls: edition.aiCalls,
          generatedAt: edition.generatedAt,
          document: edition.document as unknown as Prisma.InputJsonValue,
        },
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
    async listHidden(userId) {
      const rows = await db.horizonHiddenPlace.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      return rows.map((row) => ({
        placeKey: row.placeKey,
        name: row.name,
        category: row.category,
        reason: (row.reason as HidePlaceReason) || "not_for_me",
        createdAt: row.createdAt.toISOString(),
      }));
    },
    async hidePlace(userId, entry) {
      const row = await db.horizonHiddenPlace.upsert({
        where: { userId_placeKey: { userId, placeKey: entry.placeKey } },
        create: {
          userId,
          placeKey: entry.placeKey,
          name: entry.name.slice(0, 160),
          category: entry.category ? entry.category.slice(0, 40) : null,
          reason: entry.reason,
        },
        update: {
          name: entry.name.slice(0, 160),
          category: entry.category ? entry.category.slice(0, 40) : null,
          reason: entry.reason,
        },
      });
      return {
        placeKey: row.placeKey,
        name: row.name,
        category: row.category,
        reason: (row.reason as HidePlaceReason) || "not_for_me",
        createdAt: row.createdAt.toISOString(),
      };
    },
    async unhidePlace(userId, placeKey) {
      const res = await db.horizonHiddenPlace.deleteMany({ where: { userId, placeKey } });
      return res.count > 0;
    },
  };
}

/** In-memory repository for unit tests. */
export function memoryHorizonRepository(): HorizonRepository {
  const editions = new Map<string, StoredHorizonEdition>();
  const saves = new Map<string, SavedHorizonItem>();
  const hidden = new Map<string, HiddenHorizonPlace>();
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
    async listHidden(userId) {
      return [...hidden.entries()]
        .filter(([k]) => k.startsWith(`${userId}:`))
        .map(([, v]) => v);
    },
    async hidePlace(userId, entry) {
      const rec: HiddenHorizonPlace = {
        placeKey: entry.placeKey,
        name: entry.name,
        category: entry.category ?? null,
        reason: entry.reason,
        createdAt: new Date().toISOString(),
      };
      hidden.set(`${userId}:${entry.placeKey}`, rec);
      return rec;
    },
    async unhidePlace(userId, placeKey) {
      return hidden.delete(`${userId}:${placeKey}`);
    },
  };
}
