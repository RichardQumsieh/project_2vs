/**
 * Storage for Journeys behind a small interface, so routes are tested against an in-memory store
 * and production uses Prisma. Expired locations are wiped by sweep().
 */
import { randomUUID } from "node:crypto";
import { readRecap, type JourneyMember, type JourneyRecap, type JourneyRecord, type LiveShareRecord, type Mood, type Precision, type StopRecord } from "./journeys.js";

export type NewJourney = Omit<JourneyRecord, "id" | "createdAt" | "updatedAt" | "recap">;
export type NewStop = Omit<StopRecord, "id" | "createdAt" | "journeyId">;
export type JourneyPatch = Partial<Pick<JourneyRecord, "title" | "cover" | "startsAt" | "endsAt">> & { recap?: JourneyRecap | null; members?: JourneyMember[] };
export type StopPatch = Partial<Omit<StopRecord, "id" | "journeyId" | "authorId" | "createdAt">>;
export type PhotoRecord = { id: string; journeyId: string; uploaderId: string; mime: string; byteSize: number; width: number; height: number; bytes: Uint8Array | null; objectKey: string | null };
export type Person = { id: string; username: string; displayName: string | null; avatarUrl: string | null };

export interface JourneyStore {
  createJourney(journey: NewJourney, plan: NewStop[]): Promise<JourneyRecord>;
  getJourney(id: string): Promise<JourneyRecord | null>;
  /** Journeys the person owns, is a member of, or that were shared with one of their groups. */
  listJourneysFor(userId: string, groupIds: string[]): Promise<JourneyRecord[]>;
  updateJourney(id: string, patch: JourneyPatch): Promise<JourneyRecord | null>;
  /** Deletes the journey with its stops, live shares and photos. Returns photo object keys to delete. */
  deleteJourney(id: string): Promise<string[]>;
  listStops(journeyIds: string[]): Promise<StopRecord[]>;
  getStop(journeyId: string, stopId: string): Promise<StopRecord | null>;
  createStop(journeyId: string, stop: NewStop): Promise<StopRecord>;
  updateStop(stopId: string, patch: StopPatch): Promise<StopRecord>;
  deleteStop(stopId: string): Promise<void>;
  listLive(journeyIds: string[]): Promise<LiveShareRecord[]>;
  upsertLive(share: LiveShareRecord): Promise<LiveShareRecord>;
  updateLivePosition(journeyId: string, userId: string, position: { lat: number; lng: number; accuracy: number | null; at: Date }): Promise<LiveShareRecord | null>;
  deleteLive(journeyId: string, userId: string): Promise<void>;
  putPhoto(photo: PhotoRecord): Promise<void>;
  getPhoto(journeyId: string, photoId: string): Promise<PhotoRecord | null>;
  /** Deletes photos that belong to the journey. Returns their object keys. */
  deletePhotos(journeyId: string, photoIds: string[]): Promise<string[]>;
  /** Wipes expired stop coordinates and deletes expired live shares. */
  sweep(now: Date): Promise<{ stops: number; live: number }>;
  groupIdsFor(userId: string): Promise<string[]>;
  groupMemberIds(groupId: string): Promise<string[]>;
  /** Of the given ids, those who share a conversation with the person. */
  contactIdsAmong(userId: string, ids: string[]): Promise<Set<string>>;
  people(ids: string[]): Promise<Person[]>;
}

// ---------- In memory (tests) ----------

export function memoryJourneyStore(seed: { people?: Person[]; groups?: Record<string, string[]>; contacts?: [string, string][] } = {}): JourneyStore & { photos: Map<string, PhotoRecord>; stops: Map<string, StopRecord>; live: Map<string, LiveShareRecord> } {
  const journeys = new Map<string, JourneyRecord>();
  const stops = new Map<string, StopRecord>();
  const live = new Map<string, LiveShareRecord>();
  const photos = new Map<string, PhotoRecord>();
  const groups = seed.groups ?? {};
  const contacts = new Set((seed.contacts ?? []).flatMap(([a, b]) => [a + ":" + b, b + ":" + a]));
  const people = new Map((seed.people ?? []).map((person) => [person.id, person]));
  const clone = <T>(value: T): T => structuredClone(value);
  const liveKey = (journeyId: string, userId: string) => journeyId + ":" + userId;
  return {
    photos, stops, live,
    async createJourney(journey, plan) {
      const now = new Date();
      const record: JourneyRecord = { ...clone(journey), id: randomUUID(), recap: null, createdAt: now, updatedAt: now };
      journeys.set(record.id, record);
      for (const stop of plan) {
        const id = randomUUID();
        stops.set(id, { ...clone(stop), id, journeyId: record.id, createdAt: new Date() });
      }
      return clone(record);
    },
    async getJourney(id) {
      const record = journeys.get(id);
      return record ? clone(record) : null;
    },
    async listJourneysFor(userId, groupIds) {
      return [...journeys.values()]
        .filter((j) => j.ownerId === userId || j.members.some((m) => m.userId === userId) || (j.audienceKind === "group" && j.groupId !== null && groupIds.includes(j.groupId)))
        .map(clone);
    },
    async updateJourney(id, patch) {
      const record = journeys.get(id);
      if (!record) return null;
      const next: JourneyRecord = { ...record, ...clone(patch), members: patch.members ? clone(patch.members) : record.members, updatedAt: new Date() };
      journeys.set(id, next);
      return clone(next);
    },
    async deleteJourney(id) {
      journeys.delete(id);
      for (const [key, stop] of stops) if (stop.journeyId === id) stops.delete(key);
      for (const [key, share] of live) if (share.journeyId === id) live.delete(key);
      const keys: string[] = [];
      for (const [key, photo] of photos) if (photo.journeyId === id) { if (photo.objectKey) keys.push(photo.objectKey); photos.delete(key); }
      return keys;
    },
    async listStops(journeyIds) {
      return [...stops.values()].filter((stop) => journeyIds.includes(stop.journeyId)).map(clone);
    },
    async getStop(journeyId, stopId) {
      const stop = stops.get(stopId);
      return stop && stop.journeyId === journeyId ? clone(stop) : null;
    },
    async createStop(journeyId, stop) {
      const id = randomUUID();
      const record: StopRecord = { ...clone(stop), id, journeyId, createdAt: new Date() };
      stops.set(id, record);
      return clone(record);
    },
    async updateStop(stopId, patch) {
      const record = { ...stops.get(stopId)!, ...clone(patch) };
      stops.set(stopId, record);
      return clone(record);
    },
    async deleteStop(stopId) {
      stops.delete(stopId);
    },
    async listLive(journeyIds) {
      return [...live.values()].filter((share) => journeyIds.includes(share.journeyId)).map(clone);
    },
    async upsertLive(share) {
      live.set(liveKey(share.journeyId, share.userId), clone(share));
      return clone(share);
    },
    async updateLivePosition(journeyId, userId, position) {
      const share = live.get(liveKey(journeyId, userId));
      if (!share) return null;
      const next = { ...share, lat: position.lat, lng: position.lng, accuracy: position.accuracy, updatedAt: position.at };
      live.set(liveKey(journeyId, userId), next);
      return clone(next);
    },
    async deleteLive(journeyId, userId) {
      live.delete(liveKey(journeyId, userId));
    },
    async putPhoto(photo) {
      photos.set(photo.id, clone(photo));
    },
    async getPhoto(journeyId, photoId) {
      const photo = photos.get(photoId);
      return photo && photo.journeyId === journeyId ? clone(photo) : null;
    },
    async deletePhotos(journeyId, photoIds) {
      const keys: string[] = [];
      for (const id of photoIds) {
        const photo = photos.get(id);
        if (!photo || photo.journeyId !== journeyId) continue;
        if (photo.objectKey) keys.push(photo.objectKey);
        photos.delete(id);
      }
      return keys;
    },
    async sweep(now) {
      let stopCount = 0;
      let liveCount = 0;
      for (const stop of stops.values()) {
        if (stop.locationExpiresAt && stop.locationExpiresAt.getTime() <= now.getTime() && stop.lat !== null) {
          stop.lat = null; stop.lng = null; stop.precision = null; stop.locationExpiresAt = null; stopCount += 1;
        }
      }
      for (const [key, share] of live) if (share.expiresAt.getTime() <= now.getTime()) { live.delete(key); liveCount += 1; }
      return { stops: stopCount, live: liveCount };
    },
    async groupIdsFor(userId) {
      return Object.entries(groups).filter(([, members]) => members.includes(userId)).map(([id]) => id);
    },
    async groupMemberIds(groupId) {
      return [...(groups[groupId] ?? [])];
    },
    async contactIdsAmong(userId, ids) {
      return new Set(ids.filter((id) => contacts.has(userId + ":" + id) || Object.values(groups).some((members) => members.includes(userId) && members.includes(id))));
    },
    async people(ids) {
      return ids.map((id) => people.get(id)).filter((person): person is Person => Boolean(person));
    },
  };
}

// ---------- Prisma (production) ----------

type JourneyRow = {
  id: string; ownerId: string; title: string; cover: string | null; startsAt: Date; endsAt: Date | null; audienceKind: string; groupId: string | null;
  recap: unknown; createdAt: Date; updatedAt: Date; members: { userId: string; role: string }[];
};
type StopRow = Omit<StopRecord, "mood" | "precision"> & { mood: string | null; precision: string | null };
type LiveRow = Omit<LiveShareRecord, "precision"> & { precision: string };

function toJourney(row: JourneyRow): JourneyRecord {
  return {
    id: row.id, ownerId: row.ownerId, title: row.title, cover: row.cover, startsAt: row.startsAt, endsAt: row.endsAt,
    audienceKind: row.audienceKind === "group" ? "group" : "contacts", groupId: row.groupId, recap: readRecap(row.recap),
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    members: row.members.map((member) => ({ userId: member.userId, role: member.role === "participant" ? "participant" : "viewer" })),
  };
}
function toStop(row: StopRow): StopRecord {
  return { ...row, mood: row.mood as Mood | null, precision: row.precision as Precision | null, photoIds: row.photoIds ?? [] };
}
function toLive(row: LiveRow): LiveShareRecord {
  return { ...row, precision: row.precision === "precise" ? "precise" : "coarse" };
}

export function prismaJourneyStore(): JourneyStore {
  const db = async () => (await import("./db.js")).prisma;
  const withMembers = { members: { select: { userId: true, role: true } } } as const;
  return {
    async createJourney(journey, plan) {
      const prisma = await db();
      const row = await prisma.journey.create({
        data: {
          ownerId: journey.ownerId, title: journey.title, cover: journey.cover, startsAt: journey.startsAt, endsAt: journey.endsAt,
          audienceKind: journey.audienceKind, groupId: journey.groupId,
          members: { create: journey.members.map((member) => ({ userId: member.userId, role: member.role })) },
          stops: { create: plan.map((stop) => ({ ...stop })) },
        },
        include: withMembers,
      });
      return toJourney(row);
    },
    async getJourney(id) {
      const row = await (await db()).journey.findUnique({ where: { id }, include: withMembers });
      return row ? toJourney(row) : null;
    },
    async listJourneysFor(userId, groupIds) {
      const rows = await (await db()).journey.findMany({
        where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }, ...(groupIds.length ? [{ audienceKind: "group", groupId: { in: groupIds } }] : [])] },
        include: withMembers,
        orderBy: { updatedAt: "desc" },
        take: 100,
      });
      return rows.map(toJourney);
    },
    async updateJourney(id, patch) {
      const prisma = await db();
      const { members, recap, ...fields } = patch;
      const row = await prisma.$transaction(async (tx) => {
        if (members) {
          await tx.journeyMember.deleteMany({ where: { journeyId: id } });
          if (members.length) await tx.journeyMember.createMany({ data: members.map((member) => ({ journeyId: id, userId: member.userId, role: member.role })) });
        }
        return tx.journey.update({
          where: { id },
          data: { ...fields, updatedAt: new Date(), ...(recap !== undefined ? { recap: recap === null ? (await import("@prisma/client")).Prisma.DbNull : recap } : {}) },
          include: withMembers,
        });
      });
      return toJourney(row);
    },
    async deleteJourney(id) {
      const prisma = await db();
      const photos = await prisma.journeyPhoto.findMany({ where: { journeyId: id, objectKey: { not: null } }, select: { objectKey: true } });
      await prisma.journey.delete({ where: { id } });
      return photos.map((photo) => photo.objectKey!).filter(Boolean);
    },
    async listStops(journeyIds) {
      if (!journeyIds.length) return [];
      const rows = await (await db()).journeyStop.findMany({ where: { journeyId: { in: journeyIds } }, orderBy: [{ at: "asc" }, { createdAt: "asc" }], take: 2_000 });
      return rows.map(toStop);
    },
    async getStop(journeyId, stopId) {
      const row = await (await db()).journeyStop.findFirst({ where: { id: stopId, journeyId } });
      return row ? toStop(row) : null;
    },
    async createStop(journeyId, stop) {
      return toStop(await (await db()).journeyStop.create({ data: { ...stop, journeyId } }));
    },
    async updateStop(stopId, patch) {
      return toStop(await (await db()).journeyStop.update({ where: { id: stopId }, data: patch }));
    },
    async deleteStop(stopId) {
      await (await db()).journeyStop.delete({ where: { id: stopId } });
    },
    async listLive(journeyIds) {
      if (!journeyIds.length) return [];
      return (await (await db()).journeyLiveShare.findMany({ where: { journeyId: { in: journeyIds } } })).map(toLive);
    },
    async upsertLive(share) {
      const { journeyId, userId, ...data } = share;
      const row = await (await db()).journeyLiveShare.upsert({
        where: { journeyId_userId: { journeyId, userId } },
        create: share,
        update: data,
      });
      return toLive(row);
    },
    async updateLivePosition(journeyId, userId, position) {
      const prisma = await db();
      const result = await prisma.journeyLiveShare.updateMany({ where: { journeyId, userId }, data: { lat: position.lat, lng: position.lng, accuracy: position.accuracy, updatedAt: position.at } });
      if (result.count === 0) return null;
      const row = await prisma.journeyLiveShare.findUnique({ where: { journeyId_userId: { journeyId, userId } } });
      return row ? toLive(row) : null;
    },
    async deleteLive(journeyId, userId) {
      await (await db()).journeyLiveShare.deleteMany({ where: { journeyId, userId } });
    },
    async putPhoto(photo) {
      await (await db()).journeyPhoto.create({ data: { ...photo, bytes: photo.bytes ? Buffer.from(photo.bytes) : null } });
    },
    async getPhoto(journeyId, photoId) {
      const row = await (await db()).journeyPhoto.findFirst({ where: { id: photoId, journeyId } });
      return row ? { ...row, bytes: row.bytes ? new Uint8Array(row.bytes) : null } : null;
    },
    async deletePhotos(journeyId, photoIds) {
      if (!photoIds.length) return [];
      const prisma = await db();
      const rows = await prisma.journeyPhoto.findMany({ where: { journeyId, id: { in: photoIds } }, select: { objectKey: true } });
      await prisma.journeyPhoto.deleteMany({ where: { journeyId, id: { in: photoIds } } });
      return rows.map((row) => row.objectKey).filter((key): key is string => Boolean(key));
    },
    async sweep(now) {
      const prisma = await db();
      const stops = await prisma.journeyStop.updateMany({ where: { locationExpiresAt: { lte: now } }, data: { lat: null, lng: null, precision: null, locationExpiresAt: null } });
      const live = await prisma.journeyLiveShare.deleteMany({ where: { expiresAt: { lte: now } } });
      return { stops: stops.count, live: live.count };
    },
    async groupIdsFor(userId) {
      const rows = await (await db()).conversationMember.findMany({ where: { userId, conversation: { type: "GROUP" } }, select: { conversationId: true }, take: 500 });
      return rows.map((row) => row.conversationId);
    },
    async groupMemberIds(groupId) {
      const rows = await (await db()).conversationMember.findMany({ where: { conversationId: groupId, conversation: { type: "GROUP" } }, select: { userId: true } });
      return rows.map((row) => row.userId);
    },
    async contactIdsAmong(userId, ids) {
      if (!ids.length) return new Set();
      const rows = await (await db()).conversationMember.findMany({
        where: { userId: { in: ids }, conversation: { members: { some: { userId } } } },
        select: { userId: true },
      });
      return new Set(rows.map((row) => row.userId));
    },
    async people(ids) {
      if (!ids.length) return [];
      return (await db()).user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, displayName: true, avatarUrl: true } });
    },
  };
}

let shared: JourneyStore | null = null;
export function liveJourneyStore(): JourneyStore {
  shared ??= prismaJourneyStore();
  return shared;
}
