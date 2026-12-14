import { publicAvatar } from "./avatar.js";
import { cleanBio, statusFor, type ProfileRelation, type StatusFields } from "./profile.js";

export function b64ToBytes(value: string) {
  return Buffer.from(value, "base64");
}

export function bytesToB64(value: Buffer | Uint8Array) {
  return Buffer.from(value).toString("base64");
}

export function publicUser(user: {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarModelUrl?: string | null;
  avatarConfig?: unknown;
  greetingText?: string | null;
  greetingAnimation?: string | null;
  coverUrl?: string | null;
  bio?: string | null;
} & StatusFields, options: { relation?: ProfileRelation; now?: Date } = {}) {
  // Default to the most private view: a status set to "contacts" or "nobody" stays hidden
  // unless the caller knows the viewer shares a conversation (or is the owner).
  const relation = options.relation ?? "stranger";
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    avatarModelUrl: user.avatarModelUrl ?? null,
    ...publicAvatar(user),
    coverUrl: user.coverUrl ?? null,
    bio: cleanBio(user.bio),
    status: statusFor(user, relation, options.now ?? new Date()),
  };
}

export function directKeyFor(a: string, b: string) {
  return [a, b].sort().join(":");
}
