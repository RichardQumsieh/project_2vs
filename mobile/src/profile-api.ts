import { request, type User } from "./api";
import type { ClearAfter, StatusPrivacy } from "../../frontend/lib/profile-status";
import { expiryFor } from "../../frontend/lib/profile-status";

export type ProfileImageKind = "avatar" | "cover";

/** Your own profile, or the read-only card of someone else. */
export type ProfileView = User & { avatarConfig?: unknown };

type ProfileReply = { profile: ProfileView };

export const profileApi = {
  me: () => request<ProfileReply>("/me/profile"),
  user: (userId: string) => request<ProfileReply & { relation?: "contact" | "stranger" }>("/users/" + encodeURIComponent(userId) + "/profile"),
  setStatus: (input: { text: string; emoji: string | null; clearAfter: ClearAfter; privacy?: StatusPrivacy }, now = new Date()) => {
    const expiresAt = expiryFor(input.clearAfter, now);
    return request<ProfileReply>("/me/status", {
      method: "PUT",
      body: JSON.stringify({
        text: input.text.trim(),
        emoji: input.emoji,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        ...(input.privacy ? { privacy: input.privacy } : {}),
      }),
    });
  },
  clearStatus: () => request<ProfileReply>("/me/status", { method: "DELETE" }),
  updateAbout: (input: { displayName?: string; bio?: string | null; statusPrivacy?: StatusPrivacy }) =>
    request<ProfileReply>("/me/about", { method: "PATCH", body: JSON.stringify(input) }),
  uploadImage: (kind: ProfileImageKind, base64: string, mime: "image/jpeg" | "image/png" | "image/webp" = "image/jpeg") =>
    request<ProfileReply & { url: string }>("/me/profile-images", { method: "POST", body: JSON.stringify({ kind, mime, data: base64 }) }),
  removeImage: (kind: ProfileImageKind) => request<ProfileReply>("/me/profile-images/" + kind, { method: "DELETE" }),
};
