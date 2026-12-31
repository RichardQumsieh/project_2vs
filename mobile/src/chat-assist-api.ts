/** Client for Sophia's chat assist (catch-up summaries, chat briefs, and polished translation) plus the cloud opt-in. */
import { ApiError, api, request } from "./api";
import type { CatchUpLine } from "./chat-extras-model";

export type CatchUpAnswer = { summary: string[]; replies: string[]; urgent: boolean };
export type BriefLine = { from: string; text: string; at?: string };
export type BriefAnswer = {
  headline: string;
  period: string | null;
  keyPoints: string[];
  decisions: string[];
  openQuestions: string[];
  forYou: string[];
};
export type TranslateAnswer = { text: string; from: string | null; to: string | null };

export function isConsentRequired(error: unknown) {
  return error instanceof ApiError && error.status === 403 && error.code === "cloud_sophia_consent_required";
}

export const chatAssistApi = {
  catchUp: (body: { language: "en" | "ar"; chat: string; lines: CatchUpLine[] }) =>
    request<CatchUpAnswer & { task: "catchup" }>("/sophia/chat/assist", { method: "POST", body: JSON.stringify({ task: "catchup", ...body }) }),
  brief: (body: { language: "en" | "ar"; chat: string; rangeLabel?: string; lines: BriefLine[] }) =>
    request<BriefAnswer & { task: "brief" }>("/sophia/chat/assist", { method: "POST", body: JSON.stringify({ task: "brief", ...body }) }),
  translate: (body: { language: "en" | "ar"; text: string }) =>
    request<TranslateAnswer & { task: "translate" }>("/sophia/chat/assist", { method: "POST", body: JSON.stringify({ task: "translate", ...body }) }),
  /** Records the same cloud Sophia opt-in as the web setting and the Avatar Studio button. */
  allowCloud: async (cookie: string) => {
    const status = await api.cloudConsent(cookie);
    if (!status.active) await api.grantCloudConsent(cookie, status.purposeText, status.versionId);
  },
};

const translations = new Map<string, TranslateAnswer>();

/** Translations are cached in memory for this app session only (never written to disk). */
export async function translateCached(key: string, language: "en" | "ar", text: string) {
  const cacheKey = language + ":" + key;
  const hit = translations.get(cacheKey);
  if (hit) return hit;
  const answer = await chatAssistApi.translate({ language, text });
  if (translations.size > 300) translations.clear();
  translations.set(cacheKey, { text: answer.text, from: answer.from, to: answer.to });
  return answer;
}

export function clearCloudTranslationCache() {
  translations.clear();
}

let consentConfirmed = false;

/** Checks the cloud opt-in before any message text leaves the phone. */
export async function hasCloudConsent(cookie: string) {
  if (consentConfirmed) return true;
  const status = await api.cloudConsent(cookie);
  consentConfirmed = status.active;
  return status.active;
}

export function noteCloudConsentGranted() {
  consentConfirmed = true;
}
