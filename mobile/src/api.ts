export type UsageMeterSnapshot = {
  tier: "free" | "pro" | "studio";
  tierLabel: string;
  balanceCredits: number;
  reservedCredits: number;
  availableCredits: number;
  monthlyGrantCredits: number;
  maxVideoSeconds: number;
  videoAllowed?: boolean;
  fairUseDaily?: { maxVideoSecondsPerDay: number; maxImagesPerDay: number };
  recentReservations: Array<{
    id: string;
    kind: "video" | "chat";
    status: "reserved" | "settled" | "refunded";
    estimatedCredits: number;
    settledCredits: number | null;
    refundedCredits: number | null;
    createdAt: string;
    settledAt: string | null;
  }>;
};

import CookieManager from "@preeternal/react-native-cookie-manager";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { isMissingRoute } from "./sophia-errors";
import type { ProfileStatus, StatusPrivacy } from "../../frontend/lib/profile-status";
import { isSessionRejection, reportSessionRejected, SESSION_MAX_AGE_SECONDS } from "./session-guard";
import { connectivity } from "./connectivity";
import { classifyUpgradeTrigger } from "./billing-constants";
import { requestUpgradePrompt } from "./billing-nav";

export type PlayEntitlementsSnapshot = {
  tier: "free" | "pro" | "studio";
  tierLabel: string;
  balanceCredits: number;
  reservedCredits: number;
  monthlyGrantCredits: number;
  maxVideoSeconds: number;
  fairUseDaily: { maxVideoSecondsPerDay: number; maxImagesPerDay: number };
  topupCredits: number;
  nextTopupExpiry: string | null;
  subscription: {
    status: string;
    productId: string | null;
    basePlanId: string | null;
    expiresAt: string | null;
    autoRenewing: boolean;
    manageUrl: string;
  };
};

export const API_URL = (process.env.EXPO_PUBLIC_API_URL || "https://api.sophia-build.com").replace(/\/$/, "");
export const WEB_URL = (process.env.EXPO_PUBLIC_SOPHIA_WEB_URL || "https://sophia.apps.grok.bot").replace(/\/$/, "");
const REQUEST_ORIGIN = new URL(WEB_URL).origin;
const COOKIE_KEY = "sophia_api_session";
const COOKIE_NAME = "messenger_session";
const cookieOptions = Platform.OS === "ios" ? { iosCookieStore: "webKit" as const } : undefined;
let activeApiCookie: string | null = null;

export function setApiCookie(cookie: string | null) {
  activeApiCookie = cookie;
}

export async function getApiCookie() {
  if (activeApiCookie) return activeApiCookie;
  activeApiCookie = await SecureStore.getItemAsync(COOKIE_KEY);
  return activeApiCookie;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

async function persistCookieFromHeader(header: string | null) {
  if (!header) return;
  const token = header.match(new RegExp(`(?:^|[,;]\\s*)${COOKIE_NAME}=([^;,\\s]+)`))?.[1];
  if (!token) return;
  activeApiCookie = token;
  await SecureStore.setItemAsync(COOKIE_KEY, token);
  await CookieManager.set(API_URL, {
    name: COOKIE_NAME,
    value: token,
    path: "/",
    secure: API_URL.startsWith("https://"),
    httpOnly: true,
    sameSite: API_URL.startsWith("https://") ? "none" : "lax",
    maxAge: SESSION_MAX_AGE_SECONDS,
  }, cookieOptions);
}

export async function restoreApiCookie() {
  const token = await SecureStore.getItemAsync(COOKIE_KEY);
  if (!token) return null;
  activeApiCookie = token;
  await CookieManager.set(API_URL, {
    name: COOKIE_NAME,
    value: token,
    path: "/",
    secure: API_URL.startsWith("https://"),
    httpOnly: true,
    sameSite: API_URL.startsWith("https://") ? "none" : "lax",
    maxAge: SESSION_MAX_AGE_SECONDS,
  }, cookieOptions);
  return token;
}

export async function clearApiCookie() {
  activeApiCookie = null;
  await SecureStore.deleteItemAsync(COOKIE_KEY);
  await CookieManager.clearByName(API_URL, COOKIE_NAME, cookieOptions).catch(() => false);
}

export async function request<T>(path: string, options: RequestInit = {}, cookie?: string | null): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const fetchOnce = async (): Promise<Response> => {
    try {
      const res = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: {
          // React Native requests have no browser page origin. Use Sophia's
          // published web origin so the API's CSRF origin check recognizes this
          // first-party native client without opening the server allowlist.
          Origin: REQUEST_ORIGIN,
          ...(options.body && !(typeof FormData !== "undefined" && options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
          ...((cookie ?? activeApiCookie) ? { Cookie: `${COOKIE_NAME}=${cookie ?? activeApiCookie}` } : {}),
          ...options.headers,
        },
      });
      connectivity.reportNetworkSuccess();
      return res;
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
        const abortErr = new Error("Request cancelled.");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      connectivity.reportNetworkFailure();
      throw new ApiError(`Can’t reach Sophia at ${new URL(API_URL).host}. Check your connection and try again.`, 0);
    }
  };
  let response = await fetchOnce();
  if (response.status === 429 && (method === "GET" || method === "HEAD")) {
    const retryAfter = Number(response.headers.get("retry-after"));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(2000, retryAfter * 1000) : 800;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await fetchOnce();
  }
  const text = await response.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text || null; }
  await persistCookieFromHeader(response.headers.get("set-cookie"));
  if (!response.ok) {
    if (isSessionRejection({ path, status: response.status, sentSession: Boolean(cookie ?? activeApiCookie) })) reportSessionRejected();
    const message = typeof data?.error === "string" ? data.error : `Request failed (${response.status})`;
    const code = typeof data?.code === "string" ? data.code : isMissingRoute(response.status, data) ? "route_missing" : undefined;
    const upgradeReason = response.status === 402 ? (classifyUpgradeTrigger(code, message) ?? "insufficient_credits") : classifyUpgradeTrigger(code, message);
    if (upgradeReason) requestUpgradePrompt(upgradeReason);
    throw new ApiError(message, response.status, code);
  }
  return data as T;
}

/** Authenticated binary download (Sophia's generated media). Bytes stay on the device. */
/** Headers for authenticated media loads (expo-image / expo-video sources). */
export function authHeaders(cookie?: string | null): Record<string, string> {
  const session = cookie ?? activeApiCookie;
  return { Origin: REQUEST_ORIGIN, ...(session ? { Cookie: `${COOKIE_NAME}=${session}` } : {}) };
}

export async function requestBytes(path: string, cookie?: string | null): Promise<{ bytes: Uint8Array; mime: string }> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      headers: {
        Origin: REQUEST_ORIGIN,
        ...((cookie ?? activeApiCookie) ? { Cookie: `${COOKIE_NAME}=${cookie ?? activeApiCookie}` } : {}),
      },
    });
    connectivity.reportNetworkSuccess();
  } catch {
    connectivity.reportNetworkFailure();
    throw new ApiError(`Can’t reach Sophia at ${new URL(API_URL).host}. Check your connection and try again.`, 0);
  }
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try { const data = await response.json() as { error?: string }; if (data?.error) message = data.error; } catch { /* keep */ }
    throw new ApiError(message, response.status);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { bytes, mime: response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream" };
}

export type User = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** Wide profile cover photo. */
  coverUrl?: string | null;
  bio?: string | null;
  /** Status line, already filtered by the owner's privacy setting and expiry on the server. */
  status?: ProfileStatus | null;
  /** Only present on your own profile. */
  statusPrivacy?: StatusPrivacy;
};
export type TotpSetup = { setupRequired: true; setupToken: string; secret: string; otpauthUrl: string };
export type SessionUser = User & { vaultVersion: number; interests: string[] };
export type Conversation = {
  id: string; type: "DIRECT" | "GROUP"; title?: string | null; description?: string | null; photoUrl?: string | null; createdAt?: string; memberUserIds?: string[];
  members?: { userId: string; username: string; displayName: string | null; avatarUrl?: string | null; status?: ProfileStatus | null; role: "ADMIN" | "MEMBER"; readCursor?: { blobId: string; createdAt: string } | null }[];
  updatedAt: string; peer: User | null; lastMessageAt: string | null; unreadCount?: number;
  /** One-to-one chats: delivery/read cursors (peerReadAt is null unless both people share receipts). */
  receipts?: ReceiptView;
  requestStatus?: "accepted" | "pending" | "declined";
  initiatedByUserId?: string | null;
  blockedByMe?: boolean;
};
export type GroupReportReason = "csae" | "harassment" | "hate" | "violence" | "self_harm" | "sexual" | "spam" | "other";
export type ReceiptView = { enabled: boolean; myReadAt: string | null; peerDeliveredAt: string | null; peerReadAt: string | null };
export type Task = {
  id: string; title: string; dueAt: string | null; status: "OPEN" | "DONE" | "DISMISSED";
  source: "MANUAL" | "RADAR"; projectId: string | null; createdAt: string; updatedAt: string;
};
export type DailyBrief = {
  enabled: true;
  preference: { briefTime: string; language: "en" | "ar"; timeZone: string };
  pendingReason: "before_brief_time" | "not_connected" | null;
  brief: {
    localDate: string; narrative: string; mode: "mock" | "live";
    meetings: { id: string; title: string; startsAt: string; endsAt: string; prepNote: string; conflictsWith: string[] }[];
    needsReply: { id: string; subject: string; fromAddress: string; urgency: "high" | "medium" | "low"; reason: string }[];
    overdueFollowUps: { id: string; subject: string; fromAddress: string; daysOverdue: number }[];
    actions: { id: string; title: string; detail: string; approvalRequired: true }[];
  } | null;
};
export type Workspace = {
  id: string; name: string; kind: "FAMILY" | "TEAM"; role: "OWNER" | "ADMIN" | "MEMBER";
  seatCount: number; seatLimit: number; dailyBrief: boolean; billingStatus: string; billingEnabled: boolean;
};
export type WorkspaceMember = { userId: string; username: string; displayName: string | null; role: "OWNER" | "ADMIN" | "MEMBER"; joinedAt: string };
export type WorkspaceInvite = { id: string; hint: string; expiresAt: string; consumedAt: string | null; revokedAt: string | null; createdAt: string };

export type AuthProviders = { google: { enabled: boolean; webClientId: string | null } };
export type SignInResult =
  | { mfaRequired: true; reason: "new_browser" | "network_changed" }
  | TotpSetup
  | { setupRequired: false; user: User };
export type ContentReportTargetType = "ai_message" | "ai_media" | "user" | "p2p_message";
export type ContentReportReason = "csae" | "harassment" | "hate" | "violence" | "self_harm" | "sexual" | "spam" | "inaccurate" | "other";
export type LegalVersionsResponse = {
  effectiveDate: string;
  contactEmail: string;
  minimumAgeYears: number;
  creditTopupExpiryMonths: number;
  versions: { terms: string; privacy: string; aiPolicy: string; childSafety: string; refunds: string };
  urls: Record<string, string>;
};
export type LegalConsentResponse = {
  current: { terms: string; privacy: string };
  accepted: {
    termsVersion: string | null;
    termsAcceptedAt: string | null;
    privacyVersion: string | null;
    privacyAcceptedAt: string | null;
    ageAttestedAt: string | null;
    dateOfBirth: string | null;
  };
  needsReconsent: boolean;
  needsAgeGate: boolean;
  cloudSophiaConsentActive: boolean;
};
export type GdprExportResponse = Record<string, unknown>;

export type GoogleSignInResult = SignInResult & { provider: "google"; isNewAccount: boolean; profile: { name: string | null; email: string | null } };

export const api = {
  /** Which social sign-in buttons the server has turned on (public, no session). */
  authProviders: () => request<AuthProviders>("/auth/providers"),
  /** Exchanges a Google ID token for a session (or the same 2FA steps as password sign-in). */
  googleSignIn: (body: { idToken: string; code?: string }) =>
    request<GoogleSignInResult>("/auth/google", { method: "POST", body: JSON.stringify(body) }),
  login: (body: { email: string; password: string; code?: string }) => request<
    | { mfaRequired: true; reason: "new_browser" | "network_changed" }
    | TotpSetup
    | { setupRequired: false; user: User }
  >("/auth/login", { method: "POST", body: JSON.stringify(body) }),
  register: (body: {
    username: string;
    displayName: string;
    email: string;
    password: string;
    passwordConfirm: string;
    dateOfBirth?: string;
    ageAttested18Plus?: boolean;
    termsAcceptedVersion?: string;
    privacyAcceptedVersion?: string;
    cloudSophiaConsent?: { accepted: true; purposeText: string; versionId: string };
  }) =>
    request<TotpSetup>("/auth/register", { method: "POST", body: JSON.stringify(body) }),
  legalVersions: () => request<LegalVersionsResponse>("/legal/versions"),
  legalConsent: (cookie: string) => request<LegalConsentResponse>("/legal/consent", {}, cookie),
  acceptLegalConsent: (body: { termsVersion: string; privacyVersion: string; dateOfBirth?: string; ageAttested18Plus?: boolean }, cookie: string) =>
    request<{ ok: true; needsReconsent: boolean; needsAgeGate: boolean }>("/legal/consent", { method: "POST", body: JSON.stringify(body) }, cookie),
  setCloudSophiaConsent: (body: { action: "grant" | "withdraw"; purposeText: string; versionId: string }, cookie: string) =>
    request<{ consent: { active: boolean } }>("/sophia/cloud/consent", { method: "POST", body: JSON.stringify(body) }, cookie),
  exportAccountData: (cookie: string) => request<GdprExportResponse>("/account/export", {}, cookie),
  deleteAccount: (body: { confirm: "DELETE" }, cookie: string) =>
    request<{ ok: true; deleted: true; deletedAt: string }>("/account", { method: "DELETE", body: JSON.stringify(body) }, cookie),
  submitContentReport: (body: { targetType: ContentReportTargetType; targetId: string; targetUserId?: string; conversationId?: string; reason: ContentReportReason; details?: string; excerpt?: string }, cookie: string) =>
    request<{ report: { id: string; status: string; createdAt: string } }>("/reports", { method: "POST", body: JSON.stringify(body) }, cookie),
  confirmTotp: (body: { setupToken: string; code: string }) =>
    request<{ user: User; recoveryCodes: string[] }>("/auth/totp/confirm", { method: "POST", body: JSON.stringify(body) }),
  me: (cookie: string) => request<{ user: SessionUser; devices: { id: string; deviceName: string }[] }>("/me", {}, cookie),
  logout: (cookie: string) => request("/auth/logout", { method: "POST" }, cookie),
  conversations: (cookie: string) => request<{ conversations: Conversation[] }>("/conversations", {}, cookie),
  messageRequests: (cookie: string) => request<{ requests: Conversation[] }>("/conversations/requests", {}, cookie),
  acceptMessageRequest: (cookie: string, conversationId: string) => request<{ conversation: Conversation }>(`/conversations/${encodeURIComponent(conversationId)}/accept`, { method: "POST", body: JSON.stringify({}) }, cookie),
  declineMessageRequest: (cookie: string, conversationId: string) => request<{ declined: boolean; id: string }>(`/conversations/${encodeURIComponent(conversationId)}/decline`, { method: "POST", body: JSON.stringify({}) }, cookie),
  discoverySettings: (cookie: string) => request<{ discoverability: "everyone" | "exact" | "nobody"; showInSuggestions: boolean; interests: string[] }>("/me/discovery-settings", {}, cookie),
  updateDiscoverySettings: (cookie: string, body: { discoverability?: "everyone" | "exact" | "nobody"; showInSuggestions?: boolean; interests?: string[] }) => request<{ discoverability: "everyone" | "exact" | "nobody"; showInSuggestions: boolean; interests: string[] }>("/me/discovery-settings", { method: "PATCH", body: JSON.stringify(body) }, cookie),
  suggestions: (cookie: string) => request<{ suggestions: import("./discovery-model").SuggestionItem[]; showInSuggestions: boolean }>("/users/suggestions", {}, cookie),
  blocks: (cookie: string) => request<{ blocks: { user: User; blockedAt: string }[] }>("/blocks", {}, cookie),
  blockStatus: (userId: string) => request<{ blockedByMe: boolean }>(`/blocks/${encodeURIComponent(userId)}/status`),
  blockUser: (userId: string) => request<{ blocked: boolean; userId: string }>(`/blocks/${encodeURIComponent(userId)}`, { method: "POST", body: JSON.stringify({}) }),
  unblockUser: (userId: string) => request<{ blocked: boolean; userId: string }>(`/blocks/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  nearbyStatus: (cookie: string) => request<import("./discovery-model").NearbyStatus>("/nearby", {}, cookie),
  nearbyStart: (cookie: string, body: { lat?: number; lng?: number; roomCode?: string }) => request<{ active: boolean; expiresAt: string; hasArea: boolean; roomCode: string | null }>("/nearby/start", { method: "POST", body: JSON.stringify(body) }, cookie),
  nearbyStop: (cookie: string) => request<{ active: boolean }>("/nearby/stop", { method: "POST", body: JSON.stringify({}) }, cookie),
  lookupPeople: (cookie: string, query: string) => request<{ users: User[] }>(`/users/lookup?q=${encodeURIComponent(query)}`, {}, cookie),
  myContactInvite: () => request<{ code: string; url: string | null; appUrl: string }>("/me/contact-invite"),
  resetContactInvite: () => request<{ code: string; url: string | null; appUrl: string }>("/me/contact-invite/reset", { method: "POST" }),
  resolveContactInvite: (code: string) => request<{ user: User; self: boolean; conversationId: string | null }>(`/contact-invites/${encodeURIComponent(code)}`),
  addByContactInvite: (code: string) => request<{ conversation: Conversation; user: User }>(`/contact-invites/${encodeURIComponent(code)}/add`, { method: "POST" }),
  searchPeople: (query: string) => request<{ users: User[] }>(`/users/lookup?q=${encodeURIComponent(query)}`),
  addGroupMember: (conversationId: string, userId: string) => request<{ ok: true }>(`/conversations/${encodeURIComponent(conversationId)}/members`, { method: "POST", body: JSON.stringify({ userId }) }),
  removeGroupMember: (conversationId: string, userId: string) => request<{ ok: true }>(`/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  setGroupMemberRole: (conversationId: string, userId: string, role: "ADMIN" | "MEMBER") => request<{ ok: true }>(`/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`, { method: "PATCH", body: JSON.stringify({ role }) }),
  createDirect: (cookie: string, username: string) => request<Conversation>("/conversations/direct", { method: "POST", body: JSON.stringify({ username }) }, cookie),
  createGroup: (cookie: string, body: { memberUserIds: string[]; title?: string; description?: string }) => request<Conversation>("/conversations/group", { method: "POST", body: JSON.stringify(body) }, cookie),
  groupDevices: (conversationId: string) => request<{ devices: { userId: string; deviceId: string; signingPublicKey: string; role: "admin" | "member"; username: string; displayName: string | null }[] }>(`/conversations/${encodeURIComponent(conversationId)}/group-devices`),
  groupMls: (conversationId: string, deviceId: string, after?: string) => request<{ blobs: { id: string; clientId: string | null; kind: "key_package" | "welcome" | "commit" | "proposal" | "application"; senderDeviceId: string; recipientDeviceId: string | null; payload: string; bindingSignature: string | null; createdAt: string }[] }>(`/conversations/${encodeURIComponent(conversationId)}/mls?deviceId=${encodeURIComponent(deviceId)}&limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`),
  postGroupMls: (conversationId: string, body: { senderDeviceId: string; clientId?: string; kind: "key_package" | "welcome" | "commit" | "proposal" | "application"; payload: string; recipientDeviceId?: string; bindingSignature?: string }) => request<{ id: string; kind: string; payload: string; createdAt?: string }>(`/conversations/${encodeURIComponent(conversationId)}/mls`, { method: "POST", body: JSON.stringify(body) }),
  groupDetails: (conversationId: string) => request<{ id: string; title: string | null; description: string | null; photoUrl: string | null; muted: boolean; blockedByMe: boolean; members: { userId: string; role: "ADMIN" | "MEMBER" }[] }>("/conversations/" + encodeURIComponent(conversationId) + "/group"),
  updateGroupDetails: (conversationId: string, body: { title?: string; description?: string | null }) => request<{ ok: true; title: string | null; description: string | null }>("/conversations/" + encodeURIComponent(conversationId), { method: "PATCH", body: JSON.stringify(body) }),
  uploadGroupPhoto: (conversationId: string, base64: string) => request<{ ok: true; photoUrl: string }>("/conversations/" + encodeURIComponent(conversationId) + "/photo", { method: "POST", body: JSON.stringify({ mime: "image/jpeg", data: base64 }) }),
  removeGroupPhoto: (conversationId: string) => request<{ ok: true; photoUrl: null }>("/conversations/" + encodeURIComponent(conversationId) + "/photo", { method: "DELETE" }),
  reportGroup: (conversationId: string, body: { reason: GroupReportReason; details?: string }) => request<{ report: { id: string; status: string; createdAt: string } }>("/conversations/" + encodeURIComponent(conversationId) + "/report", { method: "POST", body: JSON.stringify(body) }),
  setGroupBlocked: (conversationId: string, blocked: boolean) => request<{ ok: true; blockedByMe: boolean; muted: boolean }>("/conversations/" + encodeURIComponent(conversationId) + "/block", { method: "PUT", body: JSON.stringify({ blocked }) }),
  renameGroup: (conversationId: string, title: string) => request<{ ok: true; title: string }>(`/conversations/${encodeURIComponent(conversationId)}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  markGroupRead: (conversationId: string, blobId?: string) => request<{ ok: true; blobId: string | null }>(`/conversations/${encodeURIComponent(conversationId)}/read`, { method: "POST", body: JSON.stringify(blobId ? { blobId } : {}) }),
  messages: (conversationId: string, deviceId: string, before?: { createdAt: string; id: string }, fromStart = false, after?: string, limit = 50) => {
    const query = new URLSearchParams({ deviceId, limit: String(limit) });
    if (after) query.set("after", after);
    if (fromStart) query.set("fromStart", "true");
    if (before) { query.set("before", before.createdAt); query.set("beforeId", before.id); }
    return request<{ messages: import("../../frontend/lib/crypto/types").WireMessage[] }>(`/conversations/${encodeURIComponent(conversationId)}/messages?${query}`);
  },
  sendMessage: (conversationId: string, body: {
    senderDeviceId: string; logicalMessageId: string;
    envelopes: { recipientDeviceId: string; ciphertext: string; nonce: string; ratchetHeader: unknown }[];
    archiveEnvelopes: { ownerUserId: string; recipientPublicKey: string; ephemeralPublicKey: string; nonce: string; ciphertext: string }[];
  }, options: { quiet?: boolean; pushHint?: "message" | "music" } = {}) => {
    const path = `/conversations/${encodeURIComponent(conversationId)}/messages`;
    type Sent = { logicalMessageId: string; createdAt: string };
    const extra: Record<string, unknown> = {};
    if (options.quiet) extra.quiet = true;
    if (options.pushHint) extra.pushHint = options.pushHint;
    if (Object.keys(extra).length === 0) return request<Sent>(path, { method: "POST", body: JSON.stringify(body) });
    // Older servers reject unknown flags (quiet/pushHint) with 400; retry once without extras.
    return request<Sent>(path, { method: "POST", body: JSON.stringify({ ...body, ...extra }) }).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 400) return request<Sent>(path, { method: "POST", body: JSON.stringify(body) });
      throw error;
    });
  },
  uploadMusicTrack: (body: {
    title: string;
    artist?: string;
    durationMs?: number;
    genre?: string;
    bpm?: number;
    key?: string;
    mimeType: "audio/mpeg" | "audio/mp3" | "audio/mp4" | "audio/m4a" | "audio/wav" | "audio/x-wav" | "audio/ogg" | "audio/webm";
    audioBase64: string;
    conversationIds?: string[];
  }) =>
    request<{
      track: {
        id: string;
        title: string;
        artist: string;
        durationMs: number | null;
        genre: string | null;
        bpm: number | null;
        key: string | null;
        mimeType: string;
        byteSize: number;
        createdAt: string;
      };
    }>("/music/tracks", { method: "POST", body: JSON.stringify(body) }),
  shareMusicTrack: (trackId: string, conversationIds: string[]) =>
    request<{ ok: true; trackId: string; conversationIds: string[] }>(
      `/music/tracks/${encodeURIComponent(trackId)}/share`,
      { method: "POST", body: JSON.stringify({ conversationIds }) },
    ),
  validateMusicShare: (body:
    | {
        kind: "youtube";
        videoId: string;
        title: string;
        artist?: string;
        channel?: string;
        artworkUrl?: string;
        durationMs?: number;
        conversationIds: string[];
      }
    | {
        kind: "generated";
        trackId: string;
        conversationIds: string[];
      }) =>
    request<{
      ok: true;
      kind: "youtube" | "generated";
      videoId: string;
      title: string;
      artist: string;
      channel: string;
      artworkUrl?: string;
      durationMs?: number;
      trackId?: string;
      conversationIds: string[];
    }>("/music/validate-share", { method: "POST", body: JSON.stringify(body) }),
  notifyGroupMusicShare: (conversationId: string) =>
    request<{ ok: true; notified: number }>("/music/notify-share", {
      method: "POST",
      body: JSON.stringify({ conversationId }),
    }),
  musicTrackStreamUrl: (trackId: string, conversationId?: string) => {
    const query = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : "";
    return request<{
      url: string;
      expiresInSeconds: number;
      mimeType: string;
      title: string;
      artist: string;
      durationMs: number | null;
    }>(`/music/tracks/${encodeURIComponent(trackId)}/stream-url${query}`);
  },
  receipts: (conversationId: string) => request<{ receipts: ReceiptView }>(`/conversations/${encodeURIComponent(conversationId)}/receipts`),
  directRead: (conversationId: string, through?: string) => request<{ ok: true; receipts: ReceiptView }>(`/conversations/${encodeURIComponent(conversationId)}/direct-read`, { method: "POST", body: JSON.stringify(through ? { through } : {}) }),
  readReceiptsSetting: () => request<{ enabled: boolean }>("/me/read-receipts"),
  setReadReceipts: (enabled: boolean) => request<{ enabled: boolean }>("/me/read-receipts", { method: "PUT", body: JSON.stringify({ enabled }) }),
  deleteConversation: (conversationId: string) => request<{ ok: true; action: "deleted" | "left" }>(`/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" }),
  deleteMessage: (conversationId: string, logicalMessageId: string) => request<{ ok: true; logicalMessageId: string }>(`/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(logicalMessageId)}`, { method: "DELETE" }),
  deletedMessages: (conversationId: string, after?: string) => request<{ deletions: { logicalMessageId: string; messageRecordIds: string[] }[] }>(`/conversations/${encodeURIComponent(conversationId)}/message-deletions?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`),
  tasks: (cookie: string) => request<{ tasks: Task[] }>("/tasks", {}, cookie),
  createTask: (cookie: string, title: string) => request<{ task: Task }>("/tasks", { method: "POST", body: JSON.stringify({ title }) }, cookie),
  updateTask: (cookie: string, id: string, status: Task["status"]) => request<{ task: Task }>(`/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) }, cookie),
  dailyBrief: (cookie: string) => request<DailyBrief>("/daily-brief", {}, cookie),
  generateBrief: (cookie: string) => request<DailyBrief>("/daily-brief", { method: "POST" }, cookie),
  workspaces: (cookie: string) => request<{ workspaces: Workspace[] }>("/workspaces", {}, cookie),
  createWorkspace: (cookie: string, name: string, kind: Workspace["kind"]) => request<{ workspace: Workspace }>("/workspaces", { method: "POST", body: JSON.stringify({ name, kind }) }, cookie),
  workspaceDetail: (cookie: string, id: string) => request<{ workspace: Workspace; members: WorkspaceMember[]; invites: WorkspaceInvite[] }>(`/workspaces/${encodeURIComponent(id)}`, {}, cookie),
  addWorkspaceMember: (cookie: string, id: string, username: string) => request<{ member: WorkspaceMember }>(`/workspaces/${encodeURIComponent(id)}/members`, { method: "POST", body: JSON.stringify({ username }) }, cookie),
  createWorkspaceInvite: (cookie: string, id: string) => request<{ invite: { id: string; code: string; hint: string; expiresAt: string; path: string } }>(`/workspaces/${encodeURIComponent(id)}/invites`, { method: "POST", body: JSON.stringify({}) }, cookie),
  revokeWorkspaceInvite: (cookie: string, id: string, inviteId: string) => request<{ ok: true }>(`/workspaces/${encodeURIComponent(id)}/invites/${encodeURIComponent(inviteId)}`, { method: "DELETE" }, cookie),
  workspaceDirect: (cookie: string, id: string, username: string) => request<Conversation>(`/workspaces/${encodeURIComponent(id)}/conversations/direct`, { method: "POST", body: JSON.stringify({ username }) }, cookie),
  workspaceGroup: (cookie: string, id: string, body: { title?: string; memberUserIds: string[] }) => request<Conversation>(`/workspaces/${encodeURIComponent(id)}/conversations/group`, { method: "POST", body: JSON.stringify(body) }, cookie),
  cloudConsent: (cookie: string) => request<{ active: boolean; purposeText: string; versionId: string }>("/sophia/cloud/consent", {}, cookie),
  grantCloudConsent: (cookie: string, purposeText: string, versionId: string) => request("/sophia/cloud/consent", { method: "POST", body: JSON.stringify({ accepted: true, purposeText, versionId }) }, cookie),
  completeCloudSophia: (cookie: string, prompt: string) => request<{ reply: string }>("/sophia/cloud/complete", { method: "POST", body: JSON.stringify({ prompt }) }, cookie),
  mediaUpload: (
    conversationId: string,
    byteSize: number,
    kind: "photo" | "video" | "voice" | "file",
  ) =>
    request<{
      mediaId: string;
      uploadUrl: string;
      headers: Record<string, string>;
    }>(`/conversations/${encodeURIComponent(conversationId)}/media`, {
      method: "POST",
      body: JSON.stringify({ byteSize, kind }),
      headers: { "X-Sophia-Client": "native-mobile" },
    }),
  mediaDownload: async (conversationId: string, mediaId: string) => {
    const result = await request<{ downloadUrl: string }>(
      `/conversations/${encodeURIComponent(conversationId)}/media/${encodeURIComponent(mediaId)}/download`,
      { method: "POST" },
    );
    let downloadUrl: URL;
    try {
      if (typeof result.downloadUrl !== "string") {
        throw new TypeError("Expected a download URL string.");
      }
      downloadUrl = new URL(result.downloadUrl);
    } catch {
      throw new ApiError("The media service returned an invalid download URL.", 502);
    }
    if (
      downloadUrl.protocol !== "https:" ||
      !downloadUrl.hostname.endsWith(".backblazeb2.com") ||
      downloadUrl.username ||
      downloadUrl.password
    ) {
      throw new ApiError("The media service returned an untrusted download URL.", 502);
    }
    return result;
  },
  generateSimilarImage: (body: {
    image: string;
    aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
    hint?: string;
  }) =>
    request<{ image: string; mime: string; bytes: number; model: string }>("/media/similar", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  checkUrlSafety: (urls: string[]) =>
    request<{
      results: {
        url: string;
        status: "clean" | "threat" | "unverifiable" | "unavailable";
        threatTypes: string[];
      }[];
    }>("/url-safety/check", {
      method: "POST",
      body: JSON.stringify({ urls }),
    }),
  callIceServers: () =>
    request<{ iceServers: { urls?: string | string[]; username?: string; credential?: string }[] }>("/calls/ice-servers"),
  dealRoomCapabilities: (cookie?: string | null) => request<{ search: boolean; model: boolean }>("/deal-rooms/capabilities", {}, cookie),
  dealRoomResearch: (body: import("../../frontend/lib/agents/deal-room").ResearchRequest, cookie?: string | null) =>
    request<{ ok: true; findings: import("../../frontend/lib/agents/deal-room").FindingDraft[]; searches: number; provider: string | null; degraded: "search_unconfigured" | "search_failed" | "model_unavailable" | null; notice: string | null }>("/deal-rooms/research", { method: "POST", body: JSON.stringify(body) }, cookie),
  livingGenerate: (body: { prompt: string; kind?: "auto" | "screen" | "miniapp" | "theme" }, cookie?: string | null) =>
    request<{ ok: true; kind: "screen" | "miniapp" | "theme"; screen?: unknown; app?: unknown; theme?: unknown; warnings: string[]; source: "model" | "mock" | "fallback"; notice: string | null }>("/living/generate", { method: "POST", body: JSON.stringify(body) }, cookie),
  studioGenerate: (body: { prompt: string; name?: string; files?: Record<string, string>; history?: { role: "user" | "assistant"; text: string }[] }, cookie?: string | null, signal?: AbortSignal) =>
    request<{ ok: true; mode: "create" | "edit"; name: string; emoji: string; description: string; reply: string; edit: { files?: Record<string, string>; patches?: { path: string; find: string; replace: string }[]; delete?: string[] }; bytes: number; warnings: string[]; source: "model"; notice: string | null; creditsCharged?: number }>("/studio/generate", { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) }, cookie),
  /** Sophia's cloud voice: base64 mp3 plus optional per-character timing for lip sync. */
  voiceTts: (body: { text: string; persona?: "masculine" | "feminine"; emotion?: string; language?: string }, cookie?: string | null) =>
    request<{ audio: string; mime: string; chars?: string[]; times?: number[]; duration?: number; voice: string; language: string; style: string; provider: string; cached: boolean }>("/voice/tts", { method: "POST", body: JSON.stringify(body) }, cookie),
  /** Cloud Speech-to-Text for Sophia & Oscar voice conversations. */
  voiceStt: (body: { audio: string; mime?: string; language?: string }, cookie?: string | null) =>
    request<{ text: string; language: string | null; provider: string; durationSeconds?: number }>("/voice/stt", { method: "POST", body: JSON.stringify(body) }, cookie),
  voiceStatus: (cookie?: string | null) =>
    request<{ available: boolean; provider: string; sttAvailable: boolean; sttProvider: string }>("/voice/status", { method: "GET" }, cookie),
  studioSketch3d: (body: { prompt?: string; image?: string | null }, cookie?: string | null, signal?: AbortSignal) =>
    request<{ ok: true; mode: "create"; name: string; emoji: string; description: string; reply: string; edit: { files?: Record<string, string> }; bytes: number; warnings: string[]; source: "model"; notice: string | null; creditsCharged?: number }>("/studio/sketch3d", { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) }, cookie),
  forgotPassword: (identifier: string) => request<{ ok: true; message: string }>("/auth/password/forgot", { method: "POST", body: JSON.stringify({ identifier }) }),
  resetPassword: (body: { identifier: string; emailCode: string; code: string; password: string; passwordConfirm: string }) =>
    request<{ ok: true; vaultResetRequired: true }>("/auth/password/reset", { method: "POST", body: JSON.stringify(body) }),
  resetPasswordWithRecoveryCode: (body: { identifier: string; recoveryCode: string; code: string; password: string; passwordConfirm: string }) =>
    request<{ ok: true; vaultResetRequired: true }>("/auth/password/reset-with-recovery-code", { method: "POST", body: JSON.stringify(body) }),
  securityInfo: (cookie?: string | null) => request<{ email: string; emailVerified: boolean; pendingEmail: string | null; emailPrefs: "off" | "essential" | "all"; timezone: string | null; mailAvailable: boolean; engagementActive: boolean; recoveryCodesRemaining: number }>("/me/security", {}, cookie),
  requestEmailVerification: (email: string | undefined, cookie?: string | null) => request<{ ok: true; sentTo: string; changing: boolean }>("/me/email/verification", { method: "POST", body: JSON.stringify(email ? { email } : {}) }, cookie),
  verifyEmail: (code: string, cookie?: string | null) => request<{ ok: true; email: string }>("/me/email/verify", { method: "POST", body: JSON.stringify({ code }) }, cookie),
  setEmailPreferences: (body: { emailPrefs?: "off" | "essential" | "all"; timezone?: string }, cookie?: string | null) => request<{ ok: true }>("/me/email/preferences", { method: "PUT", body: JSON.stringify(body) }, cookie),
  regenerateRecoveryCodes: (body: { password: string; code: string }, cookie?: string | null) => request<{ ok: true; recoveryCodes: string[] }>("/me/recovery-codes/regenerate", { method: "POST", body: JSON.stringify(body) }, cookie),
  usageMe: (cookie?: string | null) => request<import("./usage-format").MyUsage>("/usage/me", {}, cookie),
  usageMeter: (cookie?: string | null) => request<UsageMeterSnapshot>("/usage/meter", {}, cookie),
  playBillingEntitlements: (cookie?: string | null) =>
    request<PlayEntitlementsSnapshot>("/billing/play/entitlements", {}, cookie),
  verifyPlaySubscription: (
    body: { productId: string; purchaseToken: string; basePlanId?: string },
    cookie?: string | null,
  ) =>
    request<{
      ok: true;
      alreadyGranted: boolean;
      tier: "free" | "pro" | "studio";
      balanceCredits: number;
      monthlyGrantCredits: number;
      maxVideoSeconds: number;
      subscriptionStatus: string;
      expiresAt: string | null;
      autoRenewing: boolean;
    }>("/billing/play/verify/subscription", { method: "POST", body: JSON.stringify(body) }, cookie),
  verifyPlayTopup: (
    body: { productId: string; purchaseToken: string },
    cookie?: string | null,
  ) =>
    request<{
      ok: true;
      alreadyGranted: boolean;
      creditsGranted: number;
      creditsExpireAt: string | null;
      balanceCredits: number;
    }>("/billing/play/verify/topup", { method: "POST", body: JSON.stringify(body) }, cookie),
  restorePlayPurchases: (
    body: { purchases: { productId: string; purchaseToken: string; kind: "subscription" | "topup"; basePlanId?: string }[] },
    cookie?: string | null,
  ) =>
    request<{
      ok: true;
      restoredSubscriptions: number;
      restoredTopups: number;
      skipped: number;
      tier: "free" | "pro" | "studio";
      balanceCredits: number;
      maxVideoSeconds: number;
    }>("/billing/play/restore", { method: "POST", body: JSON.stringify(body) }, cookie),
  adminUsage: (cookie?: string | null) => request<{ asOf: string; users: import("./usage-format").RankedUser[] }>("/admin/usage", {}, cookie),
  adminUserUsage: (userId: string, cookie?: string | null) => request<import("./usage-format").UsageSummary & { userId: string; username: string | null }>("/admin/usage/" + encodeURIComponent(userId), {}, cookie),
  aiDesignTheme: (
    body: {
      prompt: string;
      kind: "full" | "live-wallpaper" | "static-wallpaper" | "icon" | "colors";
      refine?: string;
      previous?: unknown;
    },
    cookie?: string | null,
  ) =>
    request<{
      name: string;
      summary: string;
      source: string;
      notice?: string;
      imageNotice?: string;
      theme: unknown;
      liveWallpaper: import("./chat-live-bg-model").CustomLiveBgSpec;
      chatColors: import("./chat-colors-model").ChatColorConfig;
      matchedLauncherIcon: import("./app-icons").AppIconId;
      staticWallpaperPath?: string;
      iconAssetPath?: string;
    }>("/themes/ai-design", { method: "POST", body: JSON.stringify(body) }, cookie),
  generateTheme: (body: { prompt: string; tweak?: string; previous?: unknown }, cookie?: string | null) =>
    request<{ theme: unknown; adjustments: { path: string }[]; source: "model" | "mock" | "fallback"; notice: string | null }>("/themes/generate", { method: "POST", body: JSON.stringify(body) }, cookie),
  saveTheme: (body: { prompt: string; theme: unknown }, cookie?: string | null) =>
    request<Record<string, unknown>>("/themes", { method: "POST", body: JSON.stringify(body) }, cookie),
  myThemes: (cookie?: string | null) => request<{ themes: Record<string, unknown>[] }>("/themes", {}, cookie),
  themeGallery: (query: string, cookie?: string | null) =>
    request<{ themes: Record<string, unknown>[] }>(`/themes/gallery${query ? `?q=${encodeURIComponent(query)}` : ""}`, {}, cookie),
  publishTheme: (id: string, published: boolean, cookie?: string | null) =>
    request<Record<string, unknown>>(`/themes/${id}`, { method: "PATCH", body: JSON.stringify({ published }) }, cookie),
  installTheme: (id: string, cookie?: string | null) =>
    request<Record<string, unknown>>(`/themes/${id}/install`, { method: "POST" }, cookie),
  likeTheme: (id: string, cookie?: string | null) =>
    request<{ liked: boolean }>(`/themes/${id}/like`, { method: "POST" }, cookie),
  reportTheme: (id: string, cookie?: string | null) =>
    request<{ ok: true }>(`/themes/${id}/report`, { method: "POST", body: JSON.stringify({ reason: "other" }) }, cookie),
  appliedThemes: (cookie?: string | null) =>
    request<{ app: { wallpaperOnly: boolean; theme: Record<string, unknown> } | null; chats: { conversationId: string; wallpaperOnly: boolean; theme: Record<string, unknown> }[] }>("/themes/applied", {}, cookie),
  applyTheme: (body: { themeId: string; scope: "app" | "chat"; conversationId?: string; wallpaperOnly?: boolean }, cookie?: string | null) =>
    request<{ ok: true }>("/themes/applied", { method: "PUT", body: JSON.stringify(body) }, cookie),
  clearAppliedTheme: (body: { scope: "app" | "chat"; conversationId?: string }, cookie?: string | null) =>
    request<{ ok: true }>("/themes/applied", { method: "DELETE", body: JSON.stringify(body) }, cookie),
  notificationSettings: (cookie?: string | null) =>
    request<{ hidePreviews: boolean; badgeCount: number }>("/notifications/settings", {}, cookie),
  saveNotificationSettings: (hidePreviews: boolean, cookie?: string | null) =>
    request<{ hidePreviews: boolean }>("/notifications/settings", { method: "PUT", body: JSON.stringify({ hidePreviews }) }, cookie),
  registerPushDevice: (body: { platform: "ios" | "android" | "web"; token: string; channels?: string[] }, cookie?: string | null) =>
    request<{ id: string }>("/notifications/devices", { method: "POST", body: JSON.stringify(body) }, cookie),
  unregisterPushDevice: (token: string, cookie?: string | null) =>
    request<{ ok: true }>("/notifications/devices", { method: "DELETE", body: JSON.stringify({ token }) }, cookie),
  setNotificationPresence: (body: { conversationId: string | null; foreground: boolean }, cookie?: string | null) =>
    request<{ ok: true }>("/notifications/presence", { method: "PUT", body: JSON.stringify(body) }, cookie),
  clearNotificationBadge: (cookie?: string | null) =>
    request<{ badgeCount: number }>("/notifications/badge/clear", { method: "POST" }, cookie),
  setConversationMute: (conversationId: string, muted: boolean, cookie?: string | null) =>
    request<{ muted: boolean }>(`/notifications/mutes/${conversationId}`, { method: "PUT", body: JSON.stringify({ muted, mutedUntil: null }) }, cookie),
  groupCall: (conversationId: string, cookie?: string | null) =>
    request<{ call: null | { callId: string; conversationId: string; mode: "audio" | "video"; status: "ringing" | "active"; started: boolean; startedAt: number | null; callerId: string; participants: { id: string; username: string; displayName: string | null; avatarUrl: string | null }[]; joinedIds: string[]; joined: boolean } }>(`/conversations/${encodeURIComponent(conversationId)}/group-call`, {}, cookie),
  callInvite: (callId: string, cookie?: string | null) =>
    request<{ invite: { callId: string; conversationId: string; senderId: string; mode: "audio" | "video"; scope: "direct" | "group"; offer?: { type: "offer"; sdp: string } } }>(`/calls/${callId}/invite`, {}, cookie),
  avatarTurn: (cookie: string, text: string, language?: "en" | "ar") =>
    request<AvatarTurnResponse>("/sophia/avatar/turn", { method: "POST", body: JSON.stringify(language ? { text, language } : { text }) }, cookie),
  sophiaMemorySettings: (cookie: string) =>
    request<{ memoryEnabled: boolean }>("/sophia/memory/settings", {}, cookie),
  setSophiaMemoryEnabled: (memoryEnabled: boolean, cookie: string) =>
    request<{ memoryEnabled: boolean }>("/sophia/memory/settings", { method: "PUT", body: JSON.stringify({ memoryEnabled }) }, cookie),
  sophiaMemory: (cookie: string) => request<{ memories: SophiaMemoryItem[] }>("/sophia/memory", {}, cookie),
  deleteSophiaMemory: (cookie: string, id?: string) =>
    request<{ deleted: number }>(id ? `/sophia/memory/${encodeURIComponent(id)}` : "/sophia/memory", { method: "DELETE" }, cookie),
  interviewState: (cookie: string) => request<import("./interview-model").InterviewStateView>("/sophia/interview/state", {}, cookie),
  interviewNext: (cookie: string, body: { recent?: { question: string; answer: string }[]; locale?: string }) =>
    request<import("./interview-model").NextQuestionResponse>("/sophia/interview/next", { method: "POST", body: JSON.stringify(body) }, cookie),
  interviewAnswer: (cookie: string, body: { question: { key: string; category: string; text: string }; answer: string }) =>
    request<import("./interview-model").AnswerResponse>("/sophia/interview/answer", { method: "POST", body: JSON.stringify(body) }, cookie),
  interviewSkip: (cookie: string, body: { key?: string; later?: boolean }) =>
    request<{ state: import("./interview-model").InterviewStateView }>("/sophia/interview/skip", { method: "POST", body: JSON.stringify(body) }, cookie),
  interviewDismiss: (cookie: string) =>
    request<{ state: import("./interview-model").InterviewStateView }>("/sophia/interview/dismiss", { method: "POST", body: JSON.stringify({}) }, cookie),
  sophiaProfile: (cookie: string) => request<{ facts: import("./interview-model").ProfileFactView[]; progress: import("./interview-model").InterviewProgress }>("/sophia/profile", {}, cookie),
  updateSophiaProfileFact: (cookie: string, id: string, body: { value?: string; share?: "private" | "deals"; shareForDiscovery?: boolean }) =>
    request<{ fact: import("./interview-model").ProfileFactView }>(`/sophia/profile/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }, cookie),
  updateSophiaCategoryDiscovery: (cookie: string, category: string, shareForDiscovery: boolean) =>
    request<{ category: string; shareForDiscovery: boolean; updated: number }>(`/sophia/profile/category/${encodeURIComponent(category)}`, { method: "PATCH", body: JSON.stringify({ shareForDiscovery }) }, cookie),
  deleteSophiaProfile: (cookie: string, id?: string) =>
    request<{ deleted: number }>(id ? `/sophia/profile/${encodeURIComponent(id)}` : "/sophia/profile", { method: "DELETE" }, cookie),
  supportCreateTicket: (body: { category: string; message: string; screenshot?: string; language: string; appVersion?: string; appBuild?: string; device?: string; platform?: string }, cookie?: string | null) =>
    request<{ ticket: import("./support-api").SupportTicketDetail; replyWithinHours: number }>("/support/tickets", { method: "POST", body: JSON.stringify(body) }, cookie),
  supportTickets: (cookie?: string | null) => request<{ tickets: import("./support-api").SupportTicketSummary[] }>("/support/tickets", {}, cookie),
  supportTicket: (id: string, cookie?: string | null) => request<{ ticket: import("./support-api").SupportTicketDetail; replyWithinHours: number }>(`/support/tickets/${encodeURIComponent(id)}`, {}, cookie),
  supportReply: (id: string, body: { message: string; screenshot?: string }, cookie?: string | null) =>
    request<{ ticket: import("./support-api").SupportTicketDetail }>(`/support/tickets/${encodeURIComponent(id)}` + "/messages", { method: "POST", body: JSON.stringify(body) }, cookie),
};

export type SophiaMemoryItem = {
  id: string;
  kind: "fact" | "preference" | "tone" | "interest";
  text: string;
  createdAt: string;
};

export type AvatarTurnResponse = {
  reply: string;
  actions: unknown[];
  tools: unknown[];
  /** Timed gesture track and camera cues (newer servers); parsed by sophia-performance.ts. */
  performance?: unknown;
  mode: "model" | "rules";
  reason: "consent" | "unconfigured" | "model_error" | null;
  /** Why the model did not answer, when it did not. */
  failure?: { code: string; message: string } | null;
  /** False when the memory tables are missing on the server. Sophia still answers. */
  memoryAvailable?: boolean;
  learned: number;
  /** Plots, diagrams and charts drawn for this reply (STEM answers). */
  figures?: import("./sophia-figures").SophiaFigure[];
};

export function wsUrl() {
  const url = new URL(API_URL);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  return url.toString();
}

export function openSignalingSocket(session?: string | null) {
  const Socket = WebSocket as unknown as new (
    url: string,
    protocols?: string[] | null,
    options?: { headers?: Record<string, string> },
  ) => WebSocket;
  // Prefer the signed-in session the caller holds; the module copy can lag behind it.
  const cookie = session ?? activeApiCookie;
  return new Socket(wsUrl(), null, {
    headers: {
      Origin: REQUEST_ORIGIN,
      ...(cookie ? { Cookie: `${COOKIE_NAME}=${cookie}` } : {}),
    },
  });
}
