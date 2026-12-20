import { prisma } from "./db.js";
import type { ActivityKind } from "./presence-service.js";

export type ActivityVoteRow = { userId: string; choice: string };

export type ActivityRow = {
  id: string;
  conversationId: string;
  createdByUserId: string;
  kind: string;
  status: string;
  title: string;
  payload: unknown;
  createdAt: Date;
  updatedAt: Date;
  votes: ActivityVoteRow[];
};

export type CapsuleRow = {
  id: string;
  userId: string;
  title: string;
  ciphertext: string;
  unlockAt: Date;
  openedAt: Date | null;
  createdAt: Date;
};

export type PresenceStore = {
  isMember(conversationId: string, userId: string): Promise<boolean>;
  listActivities(conversationId: string): Promise<ActivityRow[]>;
  getActivity(id: string): Promise<ActivityRow | null>;
  createActivity(input: {
    conversationId: string;
    createdByUserId: string;
    kind: ActivityKind;
    title: string;
    payload: unknown;
  }): Promise<ActivityRow>;
  updateActivity(id: string, patch: { status?: string; payload?: unknown; title?: string }): Promise<ActivityRow>;
  upsertVote(activityId: string, userId: string, choice: string): Promise<ActivityRow>;
  listCapsules(userId: string): Promise<CapsuleRow[]>;
  getCapsule(id: string, userId: string): Promise<CapsuleRow | null>;
  createCapsule(input: { userId: string; title: string; ciphertext: string; unlockAt: Date }): Promise<CapsuleRow>;
  markCapsuleOpened(id: string, userId: string, openedAt: Date): Promise<CapsuleRow | null>;
  deleteCapsule(id: string, userId: string): Promise<boolean>;
};

function asActivity(row: {
  id: string;
  conversationId: string;
  createdByUserId: string;
  kind: string;
  status: string;
  title: string;
  payload: unknown;
  createdAt: Date;
  updatedAt: Date;
  votes: Array<{ userId: string; choice: string }>;
}): ActivityRow {
  return { ...row, votes: row.votes.map((vote) => ({ userId: vote.userId, choice: vote.choice })) };
}

export function prismaPresenceStore(): PresenceStore {
  return {
    async isMember(conversationId, userId) {
      const row = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId } },
        select: { userId: true },
      });
      return Boolean(row);
    },
    async listActivities(conversationId) {
      const rows = await prisma.chatActivity.findMany({
        where: { conversationId },
        include: { votes: { select: { userId: true, choice: true } } },
        orderBy: { createdAt: "desc" },
        take: 40,
      });
      return rows.map(asActivity);
    },
    async getActivity(id) {
      const row = await prisma.chatActivity.findUnique({
        where: { id },
        include: { votes: { select: { userId: true, choice: true } } },
      });
      return row ? asActivity(row) : null;
    },
    async createActivity(input) {
      const row = await prisma.chatActivity.create({
        data: {
          conversationId: input.conversationId,
          createdByUserId: input.createdByUserId,
          kind: input.kind,
          title: input.title,
          payload: input.payload as object,
        },
        include: { votes: { select: { userId: true, choice: true } } },
      });
      return asActivity(row);
    },
    async updateActivity(id, patch) {
      const row = await prisma.chatActivity.update({
        where: { id },
        data: {
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.title ? { title: patch.title } : {}),
          ...(patch.payload !== undefined ? { payload: patch.payload as object } : {}),
        },
        include: { votes: { select: { userId: true, choice: true } } },
      });
      return asActivity(row);
    },
    async upsertVote(activityId, userId, choice) {
      await prisma.chatActivityVote.upsert({
        where: { activityId_userId: { activityId, userId } },
        create: { activityId, userId, choice },
        update: { choice },
      });
      const row = await prisma.chatActivity.findUniqueOrThrow({
        where: { id: activityId },
        include: { votes: { select: { userId: true, choice: true } } },
      });
      return asActivity(row);
    },
    async listCapsules(userId) {
      return prisma.timeCapsule.findMany({ where: { userId }, orderBy: { unlockAt: "asc" }, take: 80 });
    },
    async getCapsule(id, userId) {
      return prisma.timeCapsule.findFirst({ where: { id, userId } });
    },
    async createCapsule(input) {
      return prisma.timeCapsule.create({ data: input });
    },
    async markCapsuleOpened(id, userId, openedAt) {
      const existing = await prisma.timeCapsule.findFirst({ where: { id, userId } });
      if (!existing) return null;
      return prisma.timeCapsule.update({ where: { id }, data: { openedAt: existing.openedAt ?? openedAt } });
    },
    async deleteCapsule(id, userId) {
      const result = await prisma.timeCapsule.deleteMany({ where: { id, userId } });
      return result.count > 0;
    },
  };
}

export function memoryPresenceStore(members: Record<string, string[]> = {}): PresenceStore & { members: Record<string, string[]> } {
  const activities = new Map<string, ActivityRow>();
  const capsules = new Map<string, CapsuleRow>();
  const membership = { ...members };
  let seq = 0;
  const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

  return {
    members: membership,
    async isMember(conversationId, userId) {
      return (membership[conversationId] ?? []).includes(userId);
    },
    async listActivities(conversationId) {
      return [...activities.values()].filter((row) => row.conversationId === conversationId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async getActivity(activityId) {
      return activities.get(activityId) ?? null;
    },
    async createActivity(input) {
      const now = new Date();
      const row: ActivityRow = {
        id: id(),
        conversationId: input.conversationId,
        createdByUserId: input.createdByUserId,
        kind: input.kind,
        status: "open",
        title: input.title,
        payload: input.payload,
        createdAt: now,
        updatedAt: now,
        votes: [],
      };
      activities.set(row.id, row);
      return row;
    },
    async updateActivity(activityId, patch) {
      const row = activities.get(activityId);
      if (!row) throw new Error("missing activity");
      const next = { ...row, ...patch, updatedAt: new Date(), payload: patch.payload !== undefined ? patch.payload : row.payload };
      activities.set(activityId, next);
      return next;
    },
    async upsertVote(activityId, userId, choice) {
      const row = activities.get(activityId);
      if (!row) throw new Error("missing activity");
      const votes = row.votes.filter((vote) => vote.userId !== userId).concat([{ userId, choice }]);
      const next = { ...row, votes, updatedAt: new Date() };
      activities.set(activityId, next);
      return next;
    },
    async listCapsules(userId) {
      return [...capsules.values()].filter((row) => row.userId === userId).sort((a, b) => a.unlockAt.getTime() - b.unlockAt.getTime());
    },
    async getCapsule(capsuleId, userId) {
      const row = capsules.get(capsuleId);
      return row && row.userId === userId ? row : null;
    },
    async createCapsule(input) {
      const row: CapsuleRow = { id: id(), openedAt: null, createdAt: new Date(), ...input };
      capsules.set(row.id, row);
      return row;
    },
    async markCapsuleOpened(capsuleId, userId, openedAt) {
      const row = capsules.get(capsuleId);
      if (!row || row.userId !== userId) return null;
      const next = { ...row, openedAt: row.openedAt ?? openedAt };
      capsules.set(capsuleId, next);
      return next;
    },
    async deleteCapsule(capsuleId, userId) {
      const row = capsules.get(capsuleId);
      if (!row || row.userId !== userId) return false;
      capsules.delete(capsuleId);
      return true;
    },
  };
}
