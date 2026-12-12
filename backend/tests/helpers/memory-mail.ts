import { createHash } from "node:crypto";
import { MAX_ATTEMPTS, RESET_LOCK_MINUTES, type AccountMailRepo, type ChallengeRec, type UserRec } from "../../src/account-mail.js";
import type { EmailLevel, EngagementKind, EngagementRepo, EngUser, SendRow } from "../../src/engagement.js";

export type MemUser = UserRec & {
  passwordHash: string;
  vaultVersion: number;
  lastActiveAt: Date | null;
  createdAt: Date;
  resetFailures: number;
  sessionsRevoked: number;
  devicesRevoked: number;
  trustedBrowsers: number;
};

export class MemoryMail implements AccountMailRepo, EngagementRepo {
  users = new Map<string, MemUser>();
  challenges: ChallengeRec[] = [];
  recovery = new Map<string, Map<string, boolean>>(); // userId -> hash -> used
  sends: (SendRow & { sentAt: Date | null })[] = [];
  private seq = 0;
  clock: () => Date = () => new Date();

  addUser(partial: Partial<MemUser> & { id: string; username: string; email: string }): MemUser {
    const user: MemUser = {
      displayName: null,
      emailVerifiedAt: null,
      pendingEmail: null,
      totpSecret: null,
      emailPrefs: "all",
      timezone: null,
      resetLockedUntil: null,
      passwordHash: "old-hash",
      vaultVersion: 1,
      lastActiveAt: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      resetFailures: 0,
      sessionsRevoked: 0,
      devicesRevoked: 0,
      trustedBrowsers: 2,
      ...partial,
    };
    this.users.set(user.id, user);
    return user;
  }

  addRecoveryCodes(userId: string, hashes: string[]) {
    this.recovery.set(userId, new Map(hashes.map((hash) => [hash, false])));
  }

  /* ------------------------------- AccountMailRepo ------------------------------- */
  async findUserByIdentifier(identifier: string) {
    return [...this.users.values()].find((u) => (identifier.includes("@") ? u.email === identifier : u.username === identifier)) ?? null;
  }
  async findUserById(id: string) {
    return this.users.get(id) ?? null;
  }
  async emailTaken(email: string, exceptUserId: string) {
    return [...this.users.values()].some((u) => u.email === email && u.id !== exceptUserId);
  }
  async createChallenge(input: Parameters<AccountMailRepo["createChallenge"]>[0]) {
    for (const c of this.challenges) if (c.userId === input.userId && c.purpose === input.purpose && !c.consumedAt) c.consumedAt = this.clock();
    const challenge: ChallengeRec = { id: "c" + ++this.seq, attempts: 0, consumedAt: null, createdAt: this.clock(), ...input };
    this.challenges.push(challenge);
    return challenge;
  }
  async deleteChallenge(id: string) {
    this.challenges = this.challenges.filter((c) => c.id !== id);
  }
  async latestChallenge(userId: string, purpose: ChallengeRec["purpose"]) {
    return [...this.challenges].reverse().find((c) => c.userId === userId && c.purpose === purpose) ?? null;
  }
  async countChallengesSince(userId: string, purpose: ChallengeRec["purpose"], since: Date) {
    return this.challenges.filter((c) => c.userId === userId && c.purpose === purpose && c.createdAt >= since).length;
  }
  async challengeByLink(linkHash: string) {
    return this.challenges.find((c) => c.linkHash === linkHash) ?? null;
  }
  async addAttempt(id: string) {
    const c = this.challenges.find((x) => x.id === id)!;
    c.attempts += 1;
    return c.attempts;
  }
  async setPendingEmail(userId: string, email: string | null) {
    this.users.get(userId)!.pendingEmail = email;
  }
  async verifyEmail({ userId, challengeId, email, now }: { userId: string; challengeId: string; email: string; now: Date }) {
    const c = this.challenges.find((x) => x.id === challengeId)!;
    if (c.consumedAt || c.expiresAt <= now || c.attempts >= MAX_ATTEMPTS) return "stale" as const;
    if ([...this.users.values()].some((u) => u.email === email && u.id !== userId)) return "conflict" as const;
    c.consumedAt = now;
    const user = this.users.get(userId)!;
    user.email = email;
    user.emailVerifiedAt = now;
    user.pendingEmail = null;
    return "ok" as const;
  }
  async countRecoveryCodes(userId: string) {
    return [...(this.recovery.get(userId)?.values() ?? [])].filter((used) => !used).length;
  }
  async recoveryCodeExists(userId: string, hash: string) {
    return this.recovery.get(userId)?.get(hash) === false;
  }
  async replaceRecoveryCodes(userId: string, hashes: string[]) {
    this.addRecoveryCodes(userId, hashes);
  }
  async recordResetFailure(userId: string, now: Date) {
    const user = this.users.get(userId)!;
    user.resetFailures += 1;
    if (user.resetFailures >= MAX_ATTEMPTS) {
      user.resetFailures = 0;
      user.resetLockedUntil = new Date(now.getTime() + RESET_LOCK_MINUTES * 60_000);
    }
  }
  async applyPasswordReset({ userId, passwordHash, now, challengeId, recoveryCodeHashes }: { userId: string; passwordHash: string; now: Date; challengeId?: string; recoveryCodeHashes: string[] }) {
    if (challengeId) {
      const c = this.challenges.find((x) => x.id === challengeId)!;
      if (c.consumedAt || c.expiresAt <= now) return false;
    }
    const codes = this.recovery.get(userId);
    for (const hash of recoveryCodeHashes) if (codes?.get(hash) !== false) return false;
    if (challengeId) this.challenges.find((x) => x.id === challengeId)!.consumedAt = now;
    for (const hash of recoveryCodeHashes) codes!.set(hash, true);
    const user = this.users.get(userId)!;
    user.passwordHash = passwordHash;
    user.vaultVersion += 1;
    user.resetFailures = 0;
    user.resetLockedUntil = null;
    user.sessionsRevoked += 1;
    user.devicesRevoked += 1;
    user.trustedBrowsers = 0;
    for (const c of this.challenges) if (c.userId === userId && !c.consumedAt) c.consumedAt = now;
    return true;
  }

  /* ------------------------------- EngagementRepo ------------------------------- */
  async getUser(id: string): Promise<EngUser | null> {
    return this.users.get(id) ?? null;
  }
  async enqueue({ userId, kind, dedupeKey, payload, now }: { userId: string; kind: EngagementKind; dedupeKey: string; payload: Record<string, unknown> | null; now: Date }) {
    if (this.sends.some((s) => s.dedupeKey === dedupeKey)) return null;
    const row = { id: "s" + ++this.seq, userId, kind, dedupeKey, status: "pending", attempts: 0, payload, createdAt: now, sentAt: null as Date | null };
    this.sends.push(row);
    return row;
  }
  async pending(limit: number) {
    return this.sends.filter((s) => s.status === "pending").slice(0, limit);
  }
  async mark(id: string, patch: { status: string; attempts?: number; sentAt?: Date }) {
    const row = this.sends.find((s) => s.id === id)!;
    row.status = patch.status;
    if (patch.attempts !== undefined) row.attempts = patch.attempts;
    if (patch.sentAt) row.sentAt = patch.sentAt;
  }
  async lastSentAt(userId: string) {
    const times = this.sends.filter((s) => s.userId === userId && s.status === "sent").map((s) => s.sentAt!.getTime());
    return times.length ? new Date(Math.max(...times)) : null;
  }
  async lastSentOfKind(userId: string, kind: EngagementKind) {
    const times = this.sends.filter((s) => s.userId === userId && s.kind === kind && s.status === "sent").map((s) => s.sentAt!.getTime());
    return times.length ? new Date(Math.max(...times)) : null;
  }
  async countSentSince(since: Date) {
    return this.sends.filter((s) => s.status === "sent" && s.sentAt! >= since).length;
  }
  async verifiedUsers(minLevel: EmailLevel, afterId: string | null, limit: number) {
    const levels = minLevel === "all" ? ["all"] : ["essential", "all"];
    return [...this.users.values()]
      .filter((u) => u.emailVerifiedAt && levels.includes(u.emailPrefs) && (!afterId || u.id > afterId))
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, limit);
  }
}

export function hashRecovery(code: string) {
  return createHash("sha256").update(code.replace(/[-\s]/g, "").toUpperCase()).digest("hex");
}

export type SentMail = { to: string; subject: string; text: string; html: string; headers?: Record<string, string> };
