/** Pure helpers for Help & support: FAQ search, ticket status labels, view stack. Unit tested. */
import { FAQ_CATEGORIES, FAQ_ENTRIES, SUPPORT_EMAIL, type FaqCategoryId } from "./support-faq";

export type HelpLanguage = "en" | "ar";

export type HelpView =
  | { name: "home" }
  | { name: "contact"; category?: string }
  | { name: "sent"; ticketId: string; reference: string }
  | { name: "tickets" }
  | { name: "thread"; ticketId: string; from: "tickets" | "sent" | "notification" };

/** Where the in-screen back arrow goes. Null means leave Help (the app's own back button handles it). */
export function parentView(view: HelpView): HelpView | null {
  switch (view.name) {
    case "home":
      return null;
    case "thread":
      return view.from === "tickets" ? { name: "tickets" } : { name: "home" };
    default:
      return { name: "home" };
  }
}

/** Normalizes Arabic text for search: removes diacritics and tatweel, unifies alef, ya and ta marbuta. */
export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type FaqResult = { id: string; category: FaqCategoryId; question: string; answer: string };

export function faqEntries(language: HelpLanguage): FaqResult[] {
  return FAQ_ENTRIES.map((entry) => ({
    id: entry.id,
    category: entry.category,
    question: entry.question[language],
    answer: entry.answer[language].replace(/\{email\}/g, SUPPORT_EMAIL),
  }));
}

export function faqCategories(language: HelpLanguage) {
  return FAQ_CATEGORIES.map((category) => ({ id: category.id, icon: category.icon, title: category.title[language] }));
}

/** Case-insensitive search across question, answer and category title, in the current language. Every word must match. */
export function searchFaq(language: HelpLanguage, query: string, category: FaqCategoryId | null): FaqResult[] {
  const titles = new Map(faqCategories(language).map((item) => [item.id, item.title]));
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  return faqEntries(language).filter((entry) => {
    if (category && entry.category !== category) return false;
    if (words.length === 0) return true;
    const haystack = normalizeSearch(`${entry.question} ${entry.answer} ${titles.get(entry.category) ?? ""}`);
    return words.every((word) => haystack.includes(word));
  });
}

export type TicketStatus = "open" | "awaiting_user" | "resolved";

export function statusKey(status: string): "support.statusOpen" | "support.statusAwaiting" | "support.statusResolved" {
  if (status === "awaiting_user") return "support.statusAwaiting";
  if (status === "resolved") return "support.statusResolved";
  return "support.statusOpen";
}

export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 4000;

export function canSendTicket(category: string | null, message: string): boolean {
  const length = message.trim().length;
  return Boolean(category) && length >= MESSAGE_MIN && length <= MESSAGE_MAX;
}

export function canSendReply(message: string): boolean {
  const length = message.trim().length;
  return length >= 1 && length <= MESSAGE_MAX;
}

/** Reads a support push payload. Returns the ticket to open, or null. */
export function supportPushTarget(data: unknown): { ticketId: string; admin: boolean } | null {
  if (!data || typeof data !== "object") return null;
  const record = data as { kind?: unknown; ticketId?: unknown };
  if (record.kind !== "support_reply" && record.kind !== "support_admin") return null;
  if (typeof record.ticketId !== "string" || !record.ticketId) return null;
  return { ticketId: record.ticketId, admin: record.kind === "support_admin" };
}
