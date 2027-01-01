import { z } from "zod";

/** Pure rules for group profile details (description, photo, reports). No database access. */

export const GROUP_DESCRIPTION_MAX = 500;

export const GROUP_REPORT_REASONS = ["csae", "harassment", "hate", "violence", "self_harm", "sexual", "spam", "other"] as const;
export type GroupReportReason = (typeof GROUP_REPORT_REASONS)[number];

const imageData = z.string().min(16).max(Math.ceil((1024 * 1024 * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const createGroupDetailsSchema = z.object({
  description: z.string().trim().max(GROUP_DESCRIPTION_MAX).optional(),
}).strict();

export const updateGroupDetailsSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(GROUP_DESCRIPTION_MAX).nullable().optional(),
}).strict().refine((body) => body.title !== undefined || body.description !== undefined, {
  message: "Nothing to change",
});

export const uploadGroupPhotoSchema = z.object({
  mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: imageData,
}).strict();

export const createGroupPhotoSchema = z.object({
  mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: imageData,
}).strict();

export const reportGroupSchema = z.object({
  reason: z.enum(GROUP_REPORT_REASONS),
  details: z.string().trim().max(1000).optional(),
}).strict();

export const blockGroupSchema = z.object({
  blocked: z.boolean(),
}).strict();

/** Empty or whitespace descriptions are stored as null. */
export function normalizeDescription(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export type ProfileActor = { userId: string; role: "ADMIN" | "MEMBER" } | undefined;

/** Only admins change the group photo or description. Non-members see the same 404 as a missing group. */
export function planGroupProfileEdit(
  members: readonly { userId: string; role: "ADMIN" | "MEMBER" }[],
  actorUserId: string,
): { ok: true } | { ok: false; status: 403 | 404; error: string } {
  const actor = members.find((member) => member.userId === actorUserId);
  if (!actor) return { ok: false, status: 404, error: "Conversation not found" };
  if (actor.role !== "ADMIN") return { ok: false, status: 403, error: "Only a group admin can change the group photo or description" };
  return { ok: true };
}

export function groupImageUrl(origin: string, id: string) {
  return origin.replace(/\/$/, "") + "/group-images/" + id;
}

/** Pull the image id back out of a stored group photo URL. */
export function groupImageIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /\/group-images\/([0-9a-f-]{36})$/i.exec(url);
  return match ? match[1]! : null;
}
