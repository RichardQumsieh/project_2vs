/** Client for Sophia's agent chat, studio scene and generated media. */

import type { StudioScene } from "../../frontend/lib/sophia/studio-scene";
import type { ConnectionPromptData, ConnectionProviderId } from "./connection-card-model";
import { request, requestBytes } from "./api";
import type { SophiaDocSummary } from "./sophia-docs-api";
import type { SophiaFigure } from "./sophia-figures";
import type { ConciergeBookingView, MoneySummaryEffect, PaymentGuardrailView, PaymentLedgerView } from "./concierge-api";

export type SophiaAppState = {
  /** Active companion speaking this turn ("sophia" default or "oscar"). */
  character?: "sophia" | "oscar" | null;
  /** True when in full-screen distraction-free Chat-only mode (no 3D studio). */
  chatOnly?: boolean | null;
  /** App language the person picked; Sophia replies in it. */
  language?: "en" | "ar" | null;
  themeName?: string | null;
  scheme?: "light" | "dark" | null;
  sceneLabel?: string | null;
  openChat?: { id: string; name: string } | null;
  miniWindow?: "open" | "minimised" | "closed" | null;
  autoSend?: boolean | null;
  voiceMuted?: boolean | null;
  avatarAutomatic?: boolean | null;
  locale?: string | null;
  localTime?: string | null;
  lastMediaId?: string | null;
  timeZone?: string | null;
  connectedApps?: string[] | null;
  deviceCalendar?: boolean | null;
};

export type ClientToolName =
  | "list_chats" | "open_chat" | "close_chat" | "read_chat" | "draft_message"
  | "send_message" | "send_media" | "wait_for_media" | "change_setting" | "start_call"
  | "open_link" | "open_app" | "control_music" | "send_email" | "list_events" | "find_free_time" | "create_event" | "update_event";

export type PendingClientCall = { id: string; name: ClientToolName; args: Record<string, unknown> };

export type SophiaMedia = {
  id: string;
  kind: "image" | "video";
  status: "pending" | "ready" | "failed" | "queued" | "planning" | "rendering" | "stitching" | "uploading" | "canceled";
  progress: number;
  prompt: string;
  mime: string | null;
  bytes: number | null;
  durationSeconds?: number | null;
  error: string | null;
  saved: boolean;
  sendable?: boolean;
  fileUrl?: string | null;
  expiresAt: string;
  createdAt: string;
  savedAt?: string | null;
  /** Present for background multi-clip long video jobs stored in the cloud vault. */
  longVideo?: boolean;
  stage?: string;
  requestedSeconds?: number;
  actualSeconds?: number | null;
  clipCount?: number;
  completedClips?: number;
  estimatedCredits?: number;
  settledCredits?: number | null;
  storageBackend?: string | null;
  streamUrl?: string | null;
  completedAt?: string | null;
};

export type ClientEffect =
  | { type: "theme"; themeId: string; name: string; source: string }
  | { type: "scene"; scene: StudioScene }
  | { type: "media"; media: SophiaMedia }
  | { type: "memory"; kind: string; text: string }
  | { type: "results"; results: SearchResults }
  | { type: "media_collage"; collage: MediaCollage }
  | { type: "booking_options"; booking: ConciergeBookingView }
  | { type: "payment_proposal"; proposal: PaymentLedgerView; guardrails: PaymentGuardrailView }
  | { type: "money_summary"; summary: MoneySummaryEffect }
  | { type: "document"; document: Record<string, unknown> }
  | { type: "routine"; routine: Record<string, unknown> }
  | { type: "doc"; doc: SophiaDocSummary };

export type SearchResultItem = {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  snippet: string;
  author?: string | null;
  handle?: string | null;
  metrics?: { likes?: number; reposts?: number; replies?: number; views?: number } | null;
};

export type CollageImage = {
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  proxyThumbnailUrl: string;
  proxyImageUrl: string;
  sourceUrl: string;
  sourceDomain: string;
  width: number | null;
  height: number | null;
  credit: string | null;
};

export type CollageVideo = {
  id: string;
  title: string;
  videoId: string | null;
  watchUrl: string;
  thumbnailUrl: string;
  proxyThumbnailUrl: string;
  sourceDomain: string;
  channel: string | null;
  durationLabel: string | null;
  provider: "youtube" | "brave";
};

export type MediaCollage = {
  query: string;
  images: CollageImage[];
  videos: CollageVideo[];
  providers: string[];
  totalFound: number;
};

export type SearchResults = {
  kind: "web" | "news" | "x" | "page";
  query: string;
  provider: string;
  items: SearchResultItem[];
  summary: string | null;
  approximateMetrics: boolean;
  note?: string;
};

export type ConnectionProvider = {
  /** "gmail" appears only when Gmail uses its own Google OAuth client. */
  id: "google" | "microsoft" | "gmail";
  label: string;
  configured: boolean;
  connected: boolean;
  status: string | null;
  email: string | null;
  scopes: string[];
  connectedAt: string | null;
};

export type CalendarEvent = { id: string; provider: string; title: string; start: string; end: string; allDay: boolean; location: string | null; attendees: string[]; link: string | null };

export type EventPayload = { title?: string; start?: string; end?: string; timeZone?: string; location?: string; description?: string; attendees?: string[]; allDay?: boolean; provider?: "google" | "microsoft" };
export type EmailPayload = { to: string[]; cc?: string[]; subject: string; body: string; replyToId?: string; provider?: "google" | "microsoft" };

export type ToolEvent = { id: string; tool: string; ok: boolean; summary: string };

export type AgentTurnResponse = {
  conversationId: string;
  title: string;
  character?: "sophia" | "oscar";
  status: "final" | "awaiting_client";
  reply: string | null;
  actions: unknown[];
  performance?: unknown;
  pending: PendingClientCall[];
  effects: ClientEffect[];
  events: ToolEvent[];
  mode: "model" | "rules";
  reason: "consent" | "unconfigured" | "model_error" | null;
  failure?: { code: string; message: string } | null;
  memoryAvailable?: boolean;
  learned: number;
  /** Plots, diagrams and charts drawn for this reply (STEM answers). */
  figures?: SophiaFigure[];
  /** Inline connect card when the request needs Google or Outlook. */
  connection?: ConnectionPromptData;
  /** Crisis support card when the server detected crisis or self-harm signs. */
  crisis?: import("./crisis-card-model").CrisisCardData | null;
};

export type ClientToolResult = { id: string; ok: boolean; summary: string; error?: string; data?: unknown };

export type SophiaSearchConversationHit = {
  id: string;
  title: string;
  updatedAt: string;
};

export type SophiaSearchMessageHit = {
  conversationId: string;
  conversationTitle: string;
  seq: number;
  role: "user" | "sophia";
  character?: "sophia" | "oscar";
  snippet: string;
  createdAt: string;
};

export type SophiaSearchResult = {
  conversations: SophiaSearchConversationHit[];
  messages: SophiaSearchMessageHit[];
};

export type SophiaConversationSummary = { id: string; title: string; createdAt: string; updatedAt: string; messageCount: number };
export type SophiaHistoryLine = { connection?: ConnectionPromptData; seq: number; role: "user" | "sophia" | "tool"; text: string; character?: "sophia" | "oscar"; tool?: string; ok?: boolean; figures?: SophiaFigure[]; crisis?: import("./crisis-card-model").CrisisCardData | null };

export const sophiaAgentApi = {
  turn: (cookie: string, body: { conversationId?: string; text: string; appState: SophiaAppState; clientMessageId?: string }) =>
    request<AgentTurnResponse>("/sophia/chat/turn", { method: "POST", body: JSON.stringify(body) }, cookie),
  toolResults: (cookie: string, body: { conversationId: string; appState: SophiaAppState; results: ClientToolResult[] }) =>
    request<AgentTurnResponse>("/sophia/chat/tool-results", { method: "POST", body: JSON.stringify(body) }, cookie),
  resumeConnection: (cookie: string, body: { conversationId: string; promptId: string; provider: ConnectionProviderId; appState: SophiaAppState }) =>
    request<AgentTurnResponse>("/sophia/chat/connect-resume", { method: "POST", body: JSON.stringify(body) }, cookie),
  search: (cookie: string, query: string, limit = 20) =>
    request<SophiaSearchResult>(`/sophia/search?q=${encodeURIComponent(query)}&limit=${limit}`, {}, cookie),
  conversations: (cookie: string) => request<{ conversations: SophiaConversationSummary[] }>("/sophia/conversations", {}, cookie),
  newConversation: (cookie: string) => request<SophiaConversationSummary>("/sophia/conversations", { method: "POST", body: "{}" }, cookie),
  history: (cookie: string, id: string) =>
    request<{ conversation: SophiaConversationSummary; messages: SophiaHistoryLine[]; pending: { id: string; name: string }[] }>(`/sophia/conversations/${id}/messages`, {}, cookie),
  rename: (cookie: string, id: string, title: string) =>
    request<{ ok: true; title: string }>(`/sophia/conversations/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }, cookie),
  remove: (cookie: string, id: string) => request<{ deleted: number }>(`/sophia/conversations/${id}`, { method: "DELETE" }, cookie),
  studio: (cookie: string) => request<{ scene: StudioScene }>("/sophia/studio", {}, cookie),
  saveStudio: (cookie: string, scene: StudioScene) => request<{ scene: StudioScene }>("/sophia/studio", { method: "PUT", body: JSON.stringify({ scene }) }, cookie),
  media: (cookie: string) => request<{ media: SophiaMedia[]; enabled: boolean }>("/sophia/media", {}, cookie),
  /** Only the media the person saved. */
  savedMedia: (cookie: string) => request<{ media: SophiaMedia[]; enabled: boolean }>("/sophia/media?saved=1", {}, cookie),
  mediaItem: (cookie: string, id: string) => request<{ media: SophiaMedia }>(`/sophia/media/${id}`, {}, cookie),
  saveMedia: (cookie: string, id: string, saved: boolean) => request<{ media: SophiaMedia }>(`/sophia/media/${id}/save`, { method: "POST", body: JSON.stringify({ saved }) }, cookie),
  deleteMedia: (cookie: string, id: string) => request<{ deleted: number }>(`/sophia/media/${id}`, { method: "DELETE" }, cookie),
  mediaBytes: (cookie: string, id: string) => requestBytes(`/sophia/media/${id}/file`, cookie),
  videos: (cookie: string) => request<{ videos: SophiaMedia[]; storageBackend: string }>("/sophia/videos", {}, cookie),
  videoItem: (cookie: string, id: string) => request<{ video: SophiaMedia }>(`/sophia/videos/${id}`, {}, cookie),
  saveVideo: (cookie: string, id: string, saved: boolean) => request<{ video: SophiaMedia }>(`/sophia/videos/${id}/save`, { method: "POST", body: JSON.stringify({ saved }) }, cookie),
  cancelVideo: (cookie: string, id: string) => request<{ video: SophiaMedia }>(`/sophia/videos/${id}/cancel`, { method: "POST", body: "{}" }, cookie),
  deleteVideo: (cookie: string, id: string) => request<{ deleted: number }>(`/sophia/videos/${id}`, { method: "DELETE" }, cookie),
  connections: (cookie: string) => request<{ enabled: boolean; schemaReady?: boolean; redirectUri?: string | null; providers: ConnectionProvider[] }>("/sophia/connections", {}, cookie),
  startConnection: (cookie: string, provider: string) => request<{ url: string; returnUrl: string }>(`/sophia/connections/${provider}/start`, { method: "POST", body: "{}" }, cookie),
  disconnect: (cookie: string, provider: string) => request<{ removed: boolean; revoked: boolean }>(`/sophia/connections/${provider}`, { method: "DELETE" }, cookie),
  events: (cookie: string, from: string, to: string) =>
    request<{ accounts: string[]; events: CalendarEvent[]; errors: Array<{ provider: string; error: string }> }>(`/sophia/connections/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {}, cookie),
  createEvent: (cookie: string, body: EventPayload) => request<{ event: CalendarEvent }>("/sophia/connections/calendar/events", { method: "POST", body: JSON.stringify(body) }, cookie),
  updateEvent: (cookie: string, id: string, body: EventPayload) => request<{ event: CalendarEvent }>(`/sophia/connections/calendar/events/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }, cookie),
  sendEmail: (cookie: string, body: EmailPayload) => request<{ sent: true; provider: string; id: string | null }>("/sophia/connections/mail/send", { method: "POST", body: JSON.stringify(body) }, cookie),
};
