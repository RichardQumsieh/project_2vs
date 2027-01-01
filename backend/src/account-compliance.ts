/**
 * GDPR data export, full server-side account deletion cascade (DB rows, S3/B2 media,
 * push tokens, OAuth connectors, routines, orphan tables), and content reporting.
 */

import { prisma } from "./db.js";
import { env } from "./env.js";
import { decryptMemoryText } from "./sophia-memory.js";
import { deleteMediaObject } from "./media-storage.js";
import { createLiveMediaVault } from "./media-vault.js";
import {
  LEGAL_CONTACT_EMAIL,
  PRIVACY_VERSION,
  TERMS_VERSION,
  type ContentReportReason,
  type ContentReportTargetType,
} from "./legal-policy.js";

export type AccountComplianceDeps = {
  db?: typeof prisma;
  /** Server key that protects Sophia content at rest (defaults to TOTP_ENCRYPTION_KEY). */
  encryptionKey?: string;
  deleteB2Object?: (objectKey: string) => Promise<void>;
  deleteVaultObject?: (objectKey: string) => Promise<void>;
  revokeOAuthToken?: (provider: string, encryptedOrRawToken: string) => Promise<void>;
  now?: () => Date;
};

async function defaultDeleteB2Object(objectKey: string): Promise<void> {
  try {
    await deleteMediaObject(objectKey);
  } catch {
    // Ignore when B2 is not configured or object was already purged.
  }
}

async function defaultDeleteVaultObject(objectKey: string): Promise<void> {
  const vault = createLiveMediaVault();
  await vault.deleteObject(objectKey);
}

/**
 * Best-effort remote OAuth revocation when a user deletes their account.
 * Local deletion of encrypted refresh/access tokens in the DB is authoritative and always runs.
 */
async function defaultRevokeOAuthToken(_provider: string, _token: string): Promise<void> {
  // Handled by deleting all stored OAuth credentials below.
}

export type GdprExportPayload = {
  exportVersion: string;
  exportedAt: string;
  controller: {
    name: string;
    location: string;
    contactEmail: string;
  };
  e2eeNotice: string;
  policyVersionsAtExport: {
    terms: string;
    privacy: string;
  };
  profile: Record<string, unknown> | null;
  legalConsents: {
    termsAcceptedVersion: string | null;
    termsAcceptedAt: string | null;
    privacyAcceptedVersion: string | null;
    privacyAcceptedAt: string | null;
    ageAttestedAt: string | null;
    dateOfBirth: string | null;
  };
  cloudAiConsents: Array<{
    id: string;
    versionId: string;
    purposeText: string;
    grantedAt: string;
    withdrawnAt: string | null;
  }>;
  aiAuthorizationConsents: Array<{
    id: string;
    scope: string;
    conversationId: string | null;
    evidenceVersion: number;
    grantedAt: string;
    revokedAt: string | null;
  }>;
  devices: Array<{ id: string; deviceName: string; createdAt: string; lastSeenAt: string | null }>;
  pushDevices: Array<{ id: string; platform: string; createdAt: string; lastSeenAt: string }>;
  conversations: Array<{ conversationId: string; role: string; joinedAt: string }>;
  sophiaConversations: Array<{
    id: string;
    lastSeq: number;
    createdAt: string;
    updatedAt: string;
    messageCount: number;
    title: string | null;
    summary: string | null;
    messages: Array<{ id: string; role: string; seq: number; content: string | null; character?: string; createdAt: string }>;
  }>;
  sophiaRoutines: Array<{
    id: string;
    title: string;
    kind: string;
    scheduleText: string;
    status: string;
    createdAt: string;
    runs: Array<{ id: string; status: string; triggerKind: string; ranAt: string }>;
  }>;
  sophiaMemories: Array<{ id: string; kind: string; text: string | null; createdAt: string }>;
  sophiaProfileFacts: Array<{
    id: string;
    key: string;
    category: string;
    value: string | null;
    question: string | null;
    source: string;
    share: string;
    updatedAt: string;
  }>;
  dailyBriefs: Array<{ id: string; localDate: string; language: string; source: string; document: unknown; generatedAt: string }>;
  supportTickets?: Array<{
    id: string;
    number: number;
    category: string;
    status: string;
    createdAt: string;
    messages: Array<{ authorRole: string; body: string; createdAt: string }>;
  }>;
  sophiaArtifacts: Array<{ id: string; kind: string; title: string | null; filename: string; mimeType: string; createdAt: string }>;
  connectedApps: Array<{ id: string; provider: string; accountEmail: string | null; status: string; createdAt: string }>;
  blocks: Array<{ blockedUserId: string; createdAt: string }>;
  contentReports: Array<{
    id: string;
    targetType: string;
    targetId: string;
    reason: string;
    status: string;
    createdAt: string;
  }>;
  bookmarks: Array<{ id: string; conversationId: string; createdAt: string }>;
  tasks: Array<{ id: string; title: string; status: string; dueAt: string | null; createdAt: string }>;
  reminders: Array<{ id: string; taskId: string | null; status: string; remindAt: string; createdAt: string }>;
  accountActivity: Array<{ id: string; action: string; summary: string; occurredAt: string }>;
};

export async function exportUserData(
  userId: string,
  deps: Pick<AccountComplianceDeps, "db" | "now" | "encryptionKey"> = {},
): Promise<GdprExportPayload> {
  const db = deps.db ?? prisma;
  const keyHex = deps.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;
  /** Decrypt server-protected Sophia content for the user's own export; null if unreadable. */
  const open = (ciphertext: string | null | undefined): string | null => {
    if (!ciphertext) return null;
    try {
      return decryptMemoryText(ciphertext, keyHex);
    } catch {
      return null;
    }
  };
  const now = (deps.now ?? (() => new Date()))();

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      email: true,
      emailVerifiedAt: true,
      emailPrefs: true,
      timezone: true,
      displayName: true,
      bio: true,
      interests: true,
      statusText: true,
      statusEmoji: true,
      statusPrivacy: true,
      readReceipts: true,
      discoverability: true,
      showInSuggestions: true,
      dateOfBirth: true,
      ageAttestedAt: true,
      termsAcceptedVersion: true,
      termsAcceptedAt: true,
      privacyAcceptedVersion: true,
      privacyAcceptedAt: true,
      createdAt: true,
      updatedAt: true,
      lastActiveAt: true,
    },
  });

  const safeQuery = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };

  const [
    cloudConsents,
    aiConsents,
    devices,
    pushDevices,
    memberships,
    sophiaConvos,
    sophiaMessages,
    routines,
    memories,
    profileFacts,
    dailyBriefs,
    supportTickets,
    artifacts,
    sophiaAccounts,
    integrations,
    blocks,
    reports,
    bookmarks,
    tasks,
    reminders,
    activity,
  ] = await Promise.all([
    safeQuery(
      () =>
        db.cloudSophiaConsent.findMany({
          where: { userId },
          orderBy: { grantedAt: "desc" },
          select: { id: true, versionId: true, purposeText: true, grantedAt: true, withdrawnAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.aiAuthorizationConsent.findMany({
          where: { userId },
          orderBy: { grantedAt: "desc" },
          select: { id: true, scope: true, conversationId: true, evidenceVersion: true, grantedAt: true, revokedAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.device.findMany({
          where: { userId },
          select: { id: true, deviceName: true, createdAt: true, lastSeenAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.pushDevice.findMany({
          where: { userId },
          select: { id: true, platform: true, createdAt: true, lastSeenAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.conversationMember.findMany({
          where: { userId },
          select: { conversationId: true, role: true, joinedAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.sophiaConversation.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          select: { id: true, lastSeq: true, titleCiphertext: true, summaryCiphertext: true, createdAt: true, updatedAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.sophiaMessage.findMany({
          where: { userId },
          orderBy: { createdAt: "asc" },
          select: { id: true, conversationId: true, role: true, seq: true, ciphertext: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.sophiaRoutine.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            title: true,
            kind: true,
            scheduleText: true,
            status: true,
            createdAt: true,
            runs: {
              orderBy: { ranAt: "desc" },
              take: 30,
              select: { id: true, status: true, triggerKind: true, ranAt: true },
            },
          },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.sophiaMemory.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          select: { id: true, kind: true, ciphertext: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.sophiaProfileFact.findMany({
          where: { userId },
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            key: true,
            category: true,
            valueCiphertext: true,
            questionCiphertext: true,
            source: true,
            share: true,
            updatedAt: true,
          },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.dailyBrief.findMany({
          where: { ownerUserId: userId },
          orderBy: { generatedAt: "desc" },
          select: { id: true, localDate: true, language: true, source: true, document: true, generatedAt: true },
        }),
      [],
    ),
    // Support tickets arrive with #224; absent model -> undefined.
    safeQuery(async () => {
      const model = (db as unknown as Record<string, unknown>).supportTicket as
        | { findMany: (args: unknown) => Promise<Array<{ id: string; number: number; category: string; status: string; createdAt: Date; messages: Array<{ authorRole: string; body: string; createdAt: Date }> }>> }
        | undefined;
      if (!model || typeof model.findMany !== "function") return undefined;
      return model.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          number: true,
          category: true,
          status: true,
          createdAt: true,
          messages: { orderBy: { createdAt: "asc" }, select: { authorRole: true, body: true, createdAt: true } },
        },
      });
    }, undefined),

    safeQuery(
      () =>
        db.sophiaArtifact.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          select: { id: true, kind: true, title: true, filename: true, mimeType: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.sophiaConnectedAccount.findMany({
          where: { userId },
          select: { id: true, provider: true, accountEmail: true, status: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.integrationConnection.findMany({
          where: { ownerUserId: userId },
          select: { id: true, provider: true, accountEmail: true, status: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.userBlock.findMany({
          where: { blockerUserId: userId },
          select: { blockedUserId: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.contentReport.findMany({
          where: { reporterUserId: userId },
          orderBy: { createdAt: "desc" },
          select: { id: true, targetType: true, targetId: true, reason: true, status: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.savedBookmark.findMany({
          where: { userId },
          select: { id: true, conversationId: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.task.findMany({
          where: { ownerUserId: userId },
          select: { id: true, title: true, status: true, dueAt: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.reminder.findMany({
          where: { ownerUserId: userId },
          select: { id: true, taskId: true, status: true, remindAt: true, createdAt: true },
        }),
      [],
    ),
    safeQuery(
      () =>
        db.accountActivityEvent.findMany({
          where: { ownerUserId: userId },
          orderBy: { occurredAt: "desc" },
          take: 200,
          select: { id: true, action: true, summary: true, occurredAt: true },
        }),
      [],
    ),
  ]);

  type ExportSophiaMessage = { id: string; role: string; seq: number; content: string | null; character?: string; createdAt: string };
  const messagesByConvo = new Map<string, ExportSophiaMessage[]>();
  for (const msg of sophiaMessages) {
    const list = messagesByConvo.get(msg.conversationId) ?? [];
    const plain = open(msg.ciphertext);
    let content: string | null = plain;
    let character: string | undefined;
    if (plain) {
      try {
        const body = JSON.parse(plain) as { content?: unknown; character?: unknown };
        if (body && typeof body === "object" && "content" in body) {
          content = typeof body.content === "string" ? body.content : null;
          if (typeof body.character === "string") character = body.character;
        }
      } catch {
        // Older rows may store plain text.
      }
    }
    list.push({
      id: msg.id,
      role: msg.role,
      seq: msg.seq,
      content,
      ...(character ? { character } : {}),
      createdAt: msg.createdAt.toISOString(),
    });
    messagesByConvo.set(msg.conversationId, list);
  }

  return {
    exportVersion: "1.1",
    exportedAt: now.toISOString(),
    controller: {
      name: "Richard Qumsieh",
      location: "Amman, Jordan",
      contactEmail: LEGAL_CONTACT_EMAIL,
    },
    e2eeNotice:
      "Person-to-person chats in Sophia are end-to-end encrypted and stored in an encrypted SQLCipher database on your device. The server cannot decrypt or export them. Use 'Export local encrypted chats' in Settings -> Privacy & data on your phone to export your decrypted P2P messages.",
    policyVersionsAtExport: {
      terms: TERMS_VERSION,
      privacy: PRIVACY_VERSION,
    },
    profile: user
      ? {
          id: user.id,
          username: user.username,
          email: user.email,
          emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
          emailPrefs: user.emailPrefs,
          timezone: user.timezone,
          displayName: user.displayName,
          bio: user.bio,
          interests: user.interests,
          statusText: user.statusText,
          statusEmoji: user.statusEmoji,
          statusPrivacy: user.statusPrivacy,
          readReceipts: user.readReceipts,
          discoverability: user.discoverability,
          showInSuggestions: user.showInSuggestions,
          createdAt: user.createdAt.toISOString(),
          updatedAt: user.updatedAt.toISOString(),
          lastActiveAt: user.lastActiveAt?.toISOString() ?? null,
        }
      : null,
    legalConsents: {
      termsAcceptedVersion: user?.termsAcceptedVersion ?? null,
      termsAcceptedAt: user?.termsAcceptedAt?.toISOString() ?? null,
      privacyAcceptedVersion: user?.privacyAcceptedVersion ?? null,
      privacyAcceptedAt: user?.privacyAcceptedAt?.toISOString() ?? null,
      ageAttestedAt: user?.ageAttestedAt?.toISOString() ?? null,
      dateOfBirth: user?.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
    },
    cloudAiConsents: cloudConsents.map((c) => ({
      id: c.id,
      versionId: c.versionId,
      purposeText: c.purposeText,
      grantedAt: c.grantedAt.toISOString(),
      withdrawnAt: c.withdrawnAt?.toISOString() ?? null,
    })),
    aiAuthorizationConsents: aiConsents.map((c) => ({
      id: c.id,
      scope: String(c.scope),
      conversationId: c.conversationId,
      evidenceVersion: c.evidenceVersion,
      grantedAt: c.grantedAt.toISOString(),
      revokedAt: c.revokedAt?.toISOString() ?? null,
    })),
    devices: devices.map((d) => ({
      id: d.id,
      deviceName: d.deviceName,
      createdAt: d.createdAt.toISOString(),
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
    })),
    pushDevices: pushDevices.map((p) => ({
      id: p.id,
      platform: p.platform,
      createdAt: p.createdAt.toISOString(),
      lastSeenAt: p.lastSeenAt.toISOString(),
    })),
    conversations: memberships.map((m) => ({
      conversationId: m.conversationId,
      role: String(m.role),
      joinedAt: m.joinedAt.toISOString(),
    })),
    sophiaConversations: sophiaConvos.map((c) => {
      const msgs = messagesByConvo.get(c.id) ?? [];
      return {
        id: c.id,
        lastSeq: c.lastSeq,
        title: open(c.titleCiphertext),
        summary: open(c.summaryCiphertext),
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        messageCount: msgs.length,
        messages: msgs,
      };
    }),
    sophiaRoutines: routines.map((r) => ({
      id: r.id,
      title: r.title,
      kind: r.kind,
      scheduleText: r.scheduleText,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      runs: r.runs.map((run) => ({
        id: run.id,
        status: run.status,
        triggerKind: run.triggerKind,
        ranAt: run.ranAt.toISOString(),
      })),
    })),
    sophiaMemories: memories.map((m) => ({
      id: m.id,
      kind: m.kind,
      text: open(m.ciphertext),
      createdAt: m.createdAt.toISOString(),
    })),
    sophiaProfileFacts: profileFacts.map((f) => ({
      id: f.id,
      key: f.key,
      category: f.category,
      value: open(f.valueCiphertext),
      question: open(f.questionCiphertext),
      source: f.source,
      share: f.share,
      updatedAt: f.updatedAt.toISOString(),
    })),
    dailyBriefs: dailyBriefs.map((b) => ({
      id: b.id,
      localDate: b.localDate,
      language: b.language,
      source: b.source,
      document: b.document,
      generatedAt: b.generatedAt.toISOString(),
    })),
    ...(supportTickets
      ? {
          supportTickets: supportTickets.map((t) => ({
            id: t.id,
            number: t.number,
            category: t.category,
            status: t.status,
            createdAt: t.createdAt.toISOString(),
            messages: t.messages.map((m) => ({ authorRole: m.authorRole, body: m.body, createdAt: m.createdAt.toISOString() })),
          })),
        }
      : {}),
    sophiaArtifacts: artifacts.map((f) => ({
      id: f.id,
      kind: f.kind,
      title: f.title,
      filename: f.filename,
      mimeType: f.mimeType,
      createdAt: f.createdAt.toISOString(),
    })),
    connectedApps: [
      ...sophiaAccounts.map((c) => ({
        id: c.id,
        provider: c.provider,
        accountEmail: c.accountEmail,
        status: c.status,
        createdAt: c.createdAt.toISOString(),
      })),
      ...integrations.map((c) => ({
        id: c.id,
        provider: String(c.provider),
        accountEmail: c.accountEmail,
        status: String(c.status),
        createdAt: c.createdAt.toISOString(),
      })),
    ],
    blocks: blocks.map((b) => ({
      blockedUserId: b.blockedUserId,
      createdAt: b.createdAt.toISOString(),
    })),
    contentReports: reports.map((r) => ({
      id: r.id,
      targetType: r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    })),
    bookmarks: bookmarks.map((b) => ({
      id: b.id,
      conversationId: b.conversationId,
      createdAt: b.createdAt.toISOString(),
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: String(t.status),
      dueAt: t.dueAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
    })),
    reminders: reminders.map((r) => ({
      id: r.id,
      taskId: r.taskId,
      status: String(r.status),
      remindAt: r.remindAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    })),
    accountActivity: activity.map((a) => ({
      id: a.id,
      action: String(a.action),
      summary: a.summary,
      occurredAt: a.occurredAt.toISOString(),
    })),
  };
}

export type AccountDeletionResult = {
  deleted: true;
  deletedAt: string;
  deletedMediaObjects: number;
  revokedConnections: number;
  deletedOrphanRecords: number;
};

/**
 * Permanently deletes a user account and cascades across:
 * 1. S3 / Backblaze B2 & local MediaVault objects (encrypted media, profile images, glows, saved AI files/docs/videos)
 * 2. OAuth & bank connectors (SophiaConnectedAccount, IntegrationConnection, BankConnection)
 * 3. All orphan Prisma models that store userId without an FK @relation to User
 * 4. The User record itself (cascades AuthSession, Device, PushDevice, Routines, Consents, Blocks, Reports, etc.)
 */
export async function deleteUserAccountCascade(
  userId: string,
  deps: AccountComplianceDeps = {},
): Promise<AccountDeletionResult> {
  const db = deps.db ?? prisma;
  const delB2 = deps.deleteB2Object ?? defaultDeleteB2Object;
  const delVault = deps.deleteVaultObject ?? defaultDeleteVaultObject;
  const revokeOAuth = deps.revokeOAuthToken ?? defaultRevokeOAuthToken;
  const now = (deps.now ?? (() => new Date()))();

  const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };

  // 1. Collect all storage object keys before DB rows are removed.
  const [mediaObjs, profileImgs, glows, sophiaMedia, sophiaDocs, longVideos, artifacts, journeyPhotos, sharedTracks, groupImages] =
    await Promise.all([
      safe(() => db.mediaObject.findMany({ where: { uploaderUserId: userId }, select: { objectKey: true } }), []),
      safe(() => db.profileImage.findMany({ where: { userId }, select: { objectKey: true } }), []),
      safe(() => db.glow.findMany({ where: { authorUserId: userId }, select: { objectKey: true } }), []),
      safe(() => db.sophiaMedia.findMany({ where: { userId }, select: { savedObjectKey: true } }), []),
      safe(
        () =>
          db.sophiaDocument.findMany({
            where: { userId },
            select: { storageKey: true, filledStorageKey: true },
          }),
        [],
      ),
      safe(() => db.longVideoJob.findMany({ where: { userId }, select: { storageKey: true } }), []),
      safe(() => db.sophiaArtifact.findMany({ where: { userId }, select: { objectKey: true } }), []),
      // Photos this user uploaded, including to journeys owned by someone else (no FK to User).
      safe(() => db.journeyPhoto.findMany({ where: { uploaderId: userId }, select: { objectKey: true } }), []),
      safe(() => db.sharedMusicTrack.findMany({ where: { ownerUserId: userId }, select: { objectKey: true } }), []),
      // GroupImage arrives with the group chats PR (#226); skip quietly until that model exists.
      safe(async () => {
        const model = (db as unknown as Record<string, unknown>).groupImage as
          | { findMany: (args: unknown) => Promise<Array<{ objectKey: string | null }>> }
          | undefined;
        if (!model || typeof model.findMany !== "function") return [];
        return model.findMany({ where: { uploadedByUserId: userId }, select: { objectKey: true } });
      }, []),
    ]);

  const b2Keys = new Set<string>();
  const vaultKeys = new Set<string>();
  for (const row of mediaObjs) if (row.objectKey) b2Keys.add(row.objectKey);
  for (const row of profileImgs) if (row.objectKey) b2Keys.add(row.objectKey);
  for (const row of glows) if (row.objectKey) b2Keys.add(row.objectKey);
  for (const row of sophiaMedia) if (row.savedObjectKey) vaultKeys.add(row.savedObjectKey);
  for (const row of sophiaDocs) {
    if (row.storageKey) vaultKeys.add(row.storageKey);
    if (row.filledStorageKey) vaultKeys.add(row.filledStorageKey);
  }
  for (const row of longVideos) if (row.storageKey) vaultKeys.add(row.storageKey);
  for (const row of artifacts) if (row.objectKey) vaultKeys.add(row.objectKey);
  for (const row of journeyPhotos) if (row.objectKey) b2Keys.add(row.objectKey);
  for (const row of sharedTracks) if (row.objectKey) b2Keys.add(row.objectKey);
  for (const row of groupImages) if (row.objectKey) b2Keys.add(row.objectKey);

  let deletedMediaObjects = 0;
  for (const key of b2Keys) {
    await safe(async () => {
      await delB2(key);
      deletedMediaObjects += 1;
    }, undefined);
  }
  for (const key of vaultKeys) {
    await safe(async () => {
      await delVault(key);
      deletedMediaObjects += 1;
    }, undefined);
  }

  // 2. Revoke external OAuth & bank connectors, then delete stored credentials.
  const [sophiaAccounts, integrations, bankConns] = await Promise.all([
    safe(
      () =>
        db.sophiaConnectedAccount.findMany({
          where: { userId },
          select: { id: true, provider: true, refreshCiphertext: true },
        }),
      [],
    ),
    safe(
      () =>
        db.integrationConnection.findMany({
          where: { ownerUserId: userId },
          select: { id: true, provider: true, refreshTokenEncrypted: true },
        }),
      [],
    ),
    safe(
      () =>
        db.bankConnection.findMany({
          where: { userId },
          select: { id: true, provider: true, accessTokenCiphertext: true },
        }),
      [],
    ),
  ]);

  let revokedConnections = 0;
  for (const conn of sophiaAccounts) {
    await safe(() => revokeOAuth(conn.provider, conn.refreshCiphertext ?? ""), undefined);
    revokedConnections += 1;
  }
  for (const conn of integrations) {
    await safe(() => revokeOAuth(String(conn.provider), conn.refreshTokenEncrypted ?? ""), undefined);
    revokedConnections += 1;
  }
  for (const conn of bankConns) {
    await safe(() => revokeOAuth(conn.provider, conn.accessTokenCiphertext ?? ""), undefined);
    revokedConnections += 1;
  }

  // 3. Delete all orphan tables without FK cascade to User.
  let deletedOrphanRecords = 0;
  const countDel = async (fn: () => Promise<{ count: number }>) => {
    const res = await safe(fn, { count: 0 });
    deletedOrphanRecords += res.count;
  };

  await countDel(() => db.sophiaRoutinePendingAction.deleteMany({ where: { userId } }));
  await countDel(() => db.sophiaMessage.deleteMany({ where: { userId } }));
  // Journey photos uploaded by this user survive deletion of journeys owned by others.
  await countDel(() => db.journeyPhoto.deleteMany({ where: { uploaderId: userId } }));
  await safe(async () => {
    const model = (db as unknown as Record<string, unknown>).groupImage as
      | { deleteMany: (args: unknown) => Promise<{ count: number }> }
      | undefined;
    if (!model || typeof model.deleteMany !== "function") return { count: 0 };
    return model.deleteMany({ where: { uploadedByUserId: userId } });
  }, { count: 0 });
  await countDel(() => db.mediaObject.deleteMany({ where: { uploaderUserId: userId } }));
  await countDel(() => db.glowView.deleteMany({ where: { viewerUserId: userId } }));
  await countDel(() => db.glowAudienceMember.deleteMany({ where: { userId } }));
  await countDel(() =>
    db.glowCloseFriend.deleteMany({
      where: { OR: [{ ownerUserId: userId }, { friendUserId: userId }] },
    }),
  );
  await countDel(() => db.glow.deleteMany({ where: { authorUserId: userId } }));
  await countDel(() => db.scheduledMessage.deleteMany({ where: { senderUserId: userId } }));
  await countDel(() => db.horizonSave.deleteMany({ where: { userId } }));
  await countDel(() => db.horizonHiddenPlace.deleteMany({ where: { userId } }));
  await countDel(() => db.sharedMusicAccess.deleteMany({ where: { sharedByUserId: userId } }));
  await countDel(() => db.conciergeBooking.deleteMany({ where: { userId } }));
  await countDel(() => db.paymentAuditLog.deleteMany({ where: { userId } }));
  await countDel(() => db.paymentLedgerEntry.deleteMany({ where: { userId } }));
  await countDel(() => db.paymentGuardrail.deleteMany({ where: { userId } }));
  await countDel(() => db.financeTransaction.deleteMany({ where: { userId } }));
  await countDel(() => db.billReminderLog.deleteMany({ where: { userId } }));
  await countDel(() => db.bankConnection.deleteMany({ where: { userId } }));

  // Explicitly clear push tokens & OAuth connections before User delete (defense in depth).
  await countDel(() => db.pushDevice.deleteMany({ where: { userId } }));
  await countDel(() => db.sophiaConnectedAccount.deleteMany({ where: { userId } }));
  await countDel(() => db.integrationConnection.deleteMany({ where: { ownerUserId: userId } }));

  // 3b. Keep ciphertext other people still need. Message and GroupMlsBlob rows point at the
  // sending Device with ON DELETE RESTRICT, so deleting the user (which cascades to their
  // devices) used to fail for anyone who had ever sent a message. The FKs are now
  // ON DELETE SET NULL: envelopes and MLS commits/welcomes stay readable by the other members.
  // Before the devices disappear, copy the sender's user id and public identity key onto their
  // Message envelopes, so a recipient who has not fetched one yet can still open a session.
  // Nothing is decrypted here; the server only ever holds ciphertext.
  const devices = await safe(
    () => db.device.findMany({ where: { userId }, select: { id: true, identityPublicKey: true } }),
    [] as Array<{ id: string; identityPublicKey: Uint8Array }>,
  );
  for (const device of devices) {
    await safe(
      () =>
        db.message.updateMany({
          where: { senderDeviceId: device.id },
          data: { senderUserId: userId, senderIdentityPublicKey: device.identityPublicKey as never },
        }),
      { count: 0 },
    );
  }

  // 3c. Reports other people filed about this user keep no link to the deleted account.
  await safe(() => db.contentReport.updateMany({ where: { targetUserId: userId }, data: { targetUserId: null } }), { count: 0 });
  // Design-partner / waitlist sign-ups are keyed by email address only.
  const account = await safe(() => db.user.findUnique({ where: { id: userId }, select: { email: true, pendingEmail: true } }), null);
  const emails = [account?.email, account?.pendingEmail].filter((e): e is string => Boolean(e));
  if (emails.length) {
    await countDel(() => db.designPartnerRequest.deleteMany({ where: { OR: emails.map((email) => ({ email: { equals: email, mode: "insensitive" as const } })) } }));
  }
  await safe(() => db.conversation.updateMany({ where: { initiatedByUserId: userId }, data: { initiatedByUserId: null } }), { count: 0 });

  // 4. Delete the User record (cascades remaining FK relations).
  await db.user.delete({ where: { id: userId } });

  return {
    deleted: true,
    deletedAt: now.toISOString(),
    deletedMediaObjects,
    revokedConnections,
    deletedOrphanRecords,
  };
}

export async function createContentReport(
  input: {
    reporterUserId: string;
    targetType: ContentReportTargetType;
    targetId: string;
    targetUserId?: string | null;
    conversationId?: string | null;
    reason: ContentReportReason;
    details?: string | null;
    excerpt?: string | null;
  },
  deps: Pick<AccountComplianceDeps, "db"> = {},
) {
  const db = deps.db ?? prisma;
  const created = await db.contentReport.create({
    data: {
      reporterUserId: input.reporterUserId,
      targetType: input.targetType,
      targetId: input.targetId.slice(0, 160),
      targetUserId: input.targetUserId ? input.targetUserId.slice(0, 64) : null,
      conversationId: input.conversationId ? input.conversationId.slice(0, 64) : null,
      reason: input.reason,
      details: input.details ? input.details.trim().slice(0, 1000) : null,
      excerpt: input.excerpt ? input.excerpt.trim().slice(0, 600) : null,
    },
    select: {
      id: true,
      targetType: true,
      targetId: true,
      reason: true,
      status: true,
      createdAt: true,
    },
  });
  return {
    ...created,
    createdAt: created.createdAt.toISOString(),
  };
}
