/**
 * Getting to know you (mobile side): types for the interview API and small pure helpers.
 * Sophia always asks; the person answers, skips or says later.
 */
export type ProfileCategory = "identity" | "family" | "work" | "life" | "preferences" | "goals" | "negotiation" | "money" | "values" | "boundaries";
export type ProfileShare = "private" | "deals";
export type ProfileFactView = { id: string; key: string; label: string; category: ProfileCategory; value: string; confidence: number; source: "interview" | "edit" | "chat"; question?: string | null; share: ProfileShare; shareForDiscovery?: boolean; updatedAt?: string };
export type InterviewProgress = { known: number; total: number; percent: number; facts: number; byCategory: { category: ProfileCategory; known: number; total: number }[] };
export type InterviewStateView = { status: string; asked: number; answered: number; skipped: number; snoozeUntil: string | null; firstRunDone: boolean; due: boolean; firstRun: boolean; hasMore: boolean; progress: InterviewProgress };
export type InterviewQuestion = { key: string; category: ProfileCategory; label: string; text: string; why: string | null; followUp: boolean };
export type NextQuestionResponse = { question: InterviewQuestion | null; mode: "model" | "fallback"; reason: string | null; state: InterviewStateView };
export type AnswerResponse = { declined: boolean; ack: string; learned: ProfileFactView[]; mode: "model" | "fallback"; state: InterviewStateView };
export type Exchange = { question: string; answer: string };

export const CATEGORY_LABELS: Record<ProfileCategory, string> = {
  identity: "About you", family: "Family", work: "Work", life: "Life", preferences: "Preferences", goals: "Goals",
  negotiation: "How you negotiate", money: "Money", values: "What you value", boundaries: "Boundaries",
};

export const PRIVACY_NOTE = "What you tell Sophia here is your own data with your own agent. It is stored for your account on the Sophia server, encrypted at rest, like her other memory. It is not part of your end-to-end encrypted chats. Facts stay private to your Sophia unless you mark them \"Use in deals\".";

/** Keep the last few exchanges so the agent can ask natural follow-ups. */
export function pushExchange(list: readonly Exchange[], question: string, answer: string, max = 6): Exchange[] {
  return [...list, { question: question.slice(0, 400), answer: answer.slice(0, 1500) }].slice(-max);
}

export function progressLabel(progress: InterviewProgress | null | undefined) {
  if (!progress) return "Let Sophia get to know you";
  if (progress.known === 0) return "Sophia doesn't know you yet";
  if (progress.percent >= 100) return "Sophia knows the essentials. She'll keep asking now and then";
  return "Sophia knows " + progress.percent + "% of the essentials";
}

export function groupFacts(facts: readonly ProfileFactView[]) {
  const order = Object.keys(CATEGORY_LABELS) as ProfileCategory[];
  return order.map((category) => ({ category, label: CATEGORY_LABELS[category], facts: facts.filter((fact) => fact.category === category) })).filter((group) => group.facts.length > 0);
}

export type PersonaHints = { tone?: "warm" | "brief" | "formal" | "playful"; hours?: { start: string; end: string }; spendLimit?: { amount: number; currency: string } };

/** What the negotiating agent's settings could adopt from the interview (the person taps to apply). */
export function personaHints(facts: readonly ProfileFactView[]): PersonaHints {
  const get = (key: string) => facts.find((fact) => fact.key === key)?.value ?? "";
  const hints: PersonaHints = {};
  const style = get("negotiation.style").toLowerCase();
  const tone = (["warm", "brief", "formal", "playful"] as const).find((t) => style.startsWith(t)) ?? (/firm|direct|to the point|straight/.test(style) ? "brief" : /relationship|friendly|warm/.test(style) ? "warm" : undefined);
  if (tone) hints.tone = tone;
  const hours = get("work.hours").match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (hours) {
    const to24 = (h: string, m: string | undefined, ap: string | undefined) => {
      let hour = Number(h) % 24;
      if (ap?.toLowerCase() === "pm" && hour < 12) hour += 12;
      if (ap?.toLowerCase() === "am" && hour === 12) hour = 0;
      return String(hour).padStart(2, "0") + ":" + (m ?? "00");
    };
    const start = to24(hours[1]!, hours[2], hours[3]);
    const end = to24(hours[4]!, hours[5], hours[6] ?? (Number(hours[4]) < Number(hours[1]) ? "pm" : undefined));
    if (end > start) hints.hours = { start, end };
  }
  const money = (get("money.limit") || get("negotiation.authority")).match(/([A-Z]{3}|\$|€|£)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*([A-Z]{3})?/i);
  if (money) {
    const symbol: Record<string, string> = { "$": "USD", "€": "EUR", "£": "GBP" };
    const currency = (money[4] ?? (money[1] ? symbol[money[1]] ?? money[1] : "") ?? "").toUpperCase() || (get("money.currency").match(/[A-Z]{3}/i)?.[0] ?? "USD").toUpperCase();
    const amount = Number(money[2]!.replace(/,/g, "")) * (money[3] ? 1000 : 1);
    if (Number.isFinite(amount) && amount > 0) hints.spendLimit = { amount, currency };
  }
  return hints;
}
