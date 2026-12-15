/**
 * Storage for birthdays behind a small interface (in memory for tests, Prisma in production).
 */
import type { BirthdayRecord, BirthdayVisibility } from "./birthdays.js";
import type { Person } from "./journey-store.js";

export type NewBirthday = Omit<BirthdayRecord, "updatedAt">;

export interface BirthdayStore {
  get(userId: string): Promise<BirthdayRecord | null>;
  put(birthday: NewBirthday): Promise<BirthdayRecord>;
  remove(userId: string): Promise<void>;
  listFor(userIds: string[]): Promise<BirthdayRecord[]>;
  /** People who share a direct (one-to-one) chat with the person. */
  directContactIds(userId: string): Promise<string[]>;
  people(ids: string[]): Promise<Person[]>;
}

export function memoryBirthdayStore(seed: { people?: Person[]; direct?: [string, string][] } = {}): BirthdayStore & { rows: Map<string, BirthdayRecord> } {
  const rows = new Map<string, BirthdayRecord>();
  const people = new Map((seed.people ?? []).map((person) => [person.id, person]));
  const direct = seed.direct ?? [];
  return {
    rows,
    async get(userId) {
      const row = rows.get(userId);
      return row ? structuredClone(row) : null;
    },
    async put(birthday) {
      const row: BirthdayRecord = { ...structuredClone(birthday), updatedAt: new Date() };
      rows.set(birthday.userId, row);
      return structuredClone(row);
    },
    async remove(userId) {
      rows.delete(userId);
    },
    async listFor(userIds) {
      return userIds.map((id) => rows.get(id)).filter((row): row is BirthdayRecord => Boolean(row)).map((row) => structuredClone(row));
    },
    async directContactIds(userId) {
      return [...new Set(direct.flatMap(([a, b]) => (a === userId ? [b] : b === userId ? [a] : [])))];
    },
    async people(ids) {
      return ids.map((id) => people.get(id)).filter((person): person is Person => Boolean(person));
    },
  };
}

type BirthdayRow = { userId: string; month: number; day: number; year: number | null; showYear: boolean; visibility: string; viewerIds: string[]; updatedAt: Date };

function toRecord(row: BirthdayRow): BirthdayRecord {
  const visibility: BirthdayVisibility = row.visibility === "chosen" || row.visibility === "nobody" ? row.visibility : "contacts";
  return { userId: row.userId, month: row.month, day: row.day, year: row.year, showYear: row.showYear, visibility, viewerIds: row.viewerIds ?? [], updatedAt: row.updatedAt };
}

export function prismaBirthdayStore(): BirthdayStore {
  const db = async () => (await import("./db.js")).prisma;
  return {
    async get(userId) {
      const row = await (await db()).userBirthday.findUnique({ where: { userId } });
      return row ? toRecord(row) : null;
    },
    async put(birthday) {
      const data = { month: birthday.month, day: birthday.day, year: birthday.year, showYear: birthday.showYear, visibility: birthday.visibility, viewerIds: birthday.viewerIds };
      const row = await (await db()).userBirthday.upsert({ where: { userId: birthday.userId }, create: { userId: birthday.userId, ...data }, update: data });
      return toRecord(row);
    },
    async remove(userId) {
      await (await db()).userBirthday.deleteMany({ where: { userId } });
    },
    async listFor(userIds) {
      if (!userIds.length) return [];
      const rows = await (await db()).userBirthday.findMany({ where: { userId: { in: userIds } } });
      return rows.map(toRecord);
    },
    async directContactIds(userId) {
      const rows = await (await db()).conversationMember.findMany({
        where: { userId: { not: userId }, conversation: { type: "DIRECT", members: { some: { userId } } } },
        select: { userId: true },
        take: 5000,
      });
      return [...new Set(rows.map((row) => row.userId))];
    },
    async people(ids) {
      if (!ids.length) return [];
      return (await db()).user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, displayName: true, avatarUrl: true } });
    },
  };
}

let shared: BirthdayStore | null = null;
export function liveBirthdayStore(): BirthdayStore {
  shared ??= prismaBirthdayStore();
  return shared;
}
