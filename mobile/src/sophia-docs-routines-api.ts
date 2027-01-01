/** Client for Sophia's Document Reading, PDF Form Filling, and Routines APIs. */

import { request, requestBytes } from "./api";

export type DocumentParty = { name: string; role?: string };
export type DocumentAmount = { label: string; amount: string; currency?: string; dueDate?: string };
export type DocumentKeyDate = { date: string; label: string; urgency: "high" | "medium" | "low"; reminderPrompt: string };
export type DocumentObligation = { party: string; obligation: string; deadline?: string };
export type DocumentRiskyClause = { clause: string; risk: string; severity: "high" | "medium" | "low"; suggestion: string };
export type PdfFormField = {
  name: string;
  type: "text" | "checkbox" | "dropdown" | "radio" | "option_list" | "unknown";
  value: string | boolean;
  options?: string[];
  readOnly?: boolean;
};

export type DocumentAnalysis = {
  title: string;
  docType: "contract" | "invoice" | "form" | "receipt" | "letter" | "other";
  language: "en" | "ar" | "mixed";
  summary: string;
  parties: DocumentParty[];
  amounts: DocumentAmount[];
  keyDates: DocumentKeyDate[];
  obligations: DocumentObligation[];
  riskyClauses: DocumentRiskyClause[];
  formFields: PdfFormField[];
  ocrUsed: boolean;
  pageCount: number | null;
};

export type SophiaDocumentItem = {
  id: string;
  fileName: string;
  mime: string;
  byteSize: number;
  pageCount: number | null;
  docType: string;
  language: string;
  hasFormFields: boolean;
  saved: boolean;
  expiresAt: string;
  createdAt: string;
  analysis: DocumentAnalysis | null;
  filledUrl: string | null;
};

export type FillPdfResponse = {
  documentId: string;
  filledFields: Array<{ name: string; type: PdfFormField["type"]; value: string | boolean }>;
  skippedFields: Array<{ name: string; reason: string }>;
  allFields: PdfFormField[];
  filledUrl: string;
  byteSize: number;
};

export type SophiaRoutineItem = {
  id: string;
  title: string;
  kind: "schedule" | "watch" | "event";
  eventConfig?: Record<string, unknown> | null;
  recentRuns?: RoutineRunHistoryItem[];
  scheduleText: string;
  cronExpr: string;
  timeZone: string;
  prompt: string;
  status: "active" | "paused";
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastResult: string | null;
  runCount: number;
  maxRunsPerDay: number;
  runsToday: number;
  createdAt: string;
};

export type RoutineRunHistoryItem = {
  id: string;
  status: string;
  triggerKind: string;
  eventKey?: string | null;
  summary: string;
  toolSteps: number;
  notified?: boolean;
  ranAt: string;
};

export type RoutinePendingAction = {
  id: string;
  routineId: string;
  actionType: string;
  title: string;
  summary: string;
  status: string;
  expiresAt: string;
  createdAt: string;
};

export type RoutineLimits = {
  count: number;
  maxRoutines: number;
  watchCount: number;
  maxWatchRoutines: number;
  eventCount?: number;
  maxEventRoutines?: number;
};

export const sophiaDocsApi = {
  upload: (
    cookie: string,
    body: { fileName: string; mime: string; dataBase64: string; conversationId?: string; language?: "en" | "ar"; save?: boolean },
  ) =>
    request<{ document: SophiaDocumentItem }>("/sophia/documents/upload", {
      method: "POST",
      body: JSON.stringify(body),
    }, cookie),

  list: (cookie: string) =>
    request<{ documents: SophiaDocumentItem[] }>("/sophia/documents", {}, cookie),

  ask: (cookie: string, id: string, question: string, language?: "en" | "ar") =>
    request<{ answer: string; documentId: string }>(`/sophia/documents/${id}/ask`, {
      method: "POST",
      body: JSON.stringify({ question, language }),
    }, cookie),

  fill: (cookie: string, id: string, fields: Record<string, string | boolean | number>, flatten = false) =>
    request<FillPdfResponse>(`/sophia/documents/${id}/fill`, {
      method: "POST",
      body: JSON.stringify({ fields, flatten }),
    }, cookie),

  downloadFilledBytes: (cookie: string, id: string) =>
    requestBytes(`/sophia/documents/${id}/filled`, cookie),

  save: (cookie: string, id: string) =>
    request<{ ok: boolean; saved: boolean }>(`/sophia/documents/${id}/save`, {
      method: "POST",
      body: JSON.stringify({}),
    }, cookie),

  remove: (cookie: string, id: string) =>
    request<{ deleted: number }>(`/sophia/documents/${id}`, {
      method: "DELETE",
    }, cookie),
};

export const sophiaRoutinesApi = {
  list: (cookie: string) =>
    request<{ routines: SophiaRoutineItem[]; pendingActions?: RoutinePendingAction[]; limits: RoutineLimits }>("/sophia/routines", {}, cookie),

  create: (
    cookie: string,
    body: { text: string; title?: string; timeZone?: string; kind?: "schedule" | "watch" | "event"; conversationId?: string },
  ) =>
    request<{ routine: SophiaRoutineItem }>("/sophia/routines", {
      method: "POST",
      body: JSON.stringify(body),
    }, cookie),

  update: (
    cookie: string,
    id: string,
    body: { status?: "active" | "paused"; title?: string; text?: string; timeZone?: string },
  ) =>
    request<{ routine: SophiaRoutineItem }>(`/sophia/routines/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }, cookie),

  remove: (cookie: string, id: string) =>
    request<{ deleted: number }>(`/sophia/routines/${id}`, {
      method: "DELETE",
    }, cookie),

  approvePendingAction: (cookie: string, id: string) =>
    request<{ id: string; status: string; result: string | null }>(`/sophia/routines/pending-actions/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      body: JSON.stringify({}),
    }, cookie),

  declinePendingAction: (cookie: string, id: string) =>
    request<{ id: string; status: string; result: string | null }>(`/sophia/routines/pending-actions/${encodeURIComponent(id)}/decline`, {
      method: "POST",
      body: JSON.stringify({}),
    }, cookie),

  phoneSteps: (cookie: string) =>
    request<{ steps: Array<{ id: string; routineId: string; title: string; from: string; to: string; expiresAt: string }> }>("/sophia/routines/phone-steps", {}, cookie),

  completePhoneStep: (
    cookie: string,
    id: string,
    body: { available: boolean; events?: Array<{ id?: string; title?: string; start: string; end: string; allDay?: boolean; location?: string | null }> },
  ) =>
    request<{ id: string; routineId: string; status: string; result: string }>(
      `/sophia/routines/phone-steps/${encodeURIComponent(id)}/complete`,
      { method: "POST", body: JSON.stringify(body) },
      cookie,
    ),

  runNow: (cookie: string, id: string) =>
    request<{ ok: boolean; run: RoutineRunHistoryItem; routine: SophiaRoutineItem | null }>(
      `/sophia/routines/${encodeURIComponent(id)}/run`,
      { method: "POST", body: JSON.stringify({}) },
      cookie,
    ),

  listRuns: (cookie: string, id: string) =>
    request<{ runs: RoutineRunHistoryItem[] }>(
      `/sophia/routines/${encodeURIComponent(id)}/runs`,
      {},
      cookie,
    ),
};
