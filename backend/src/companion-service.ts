/**
 * Companion relief features: warm, low-pressure co-presence ("Company Mode"),
 * streak-free Little Wins reflections, and personalized Welcome-Back + Gentle Nudge.
 *
 * Safety: never presents Sophia as therapy. Any crisis or self-harm language triggers
 * immediate supportive messaging and verified official emergency/helpline contacts
 * (Jordan & international).
 */

export type { CrisisHelpline } from "./crisis-support.js";
import type { CrisisHelpline } from "./crisis-support.js";
import {
  assessCrisisWithModel,
  buildCrisisCard,
  crisisFallbackReply,
  crisisSafetyPrompt,
  helplinesFor,
  VERIFIED_HELPLINES as SUPPORT_HELPLINES,
  type CrisisCard,
  type CrisisLevel,
} from "./crisis-support.js";
import { isCrisisText as lexicalIsCrisisText } from "./crisis-detection.js";

export { buildCrisisCard, type CrisisCard, type CrisisLevel } from "./crisis-support.js";

/** English helplines (kept for compatibility with earlier clients and tests). */
export const VERIFIED_HELPLINES: readonly CrisisHelpline[] = SUPPORT_HELPLINES.map(({ ar: _ar, ...h }) => h);

export type CrisisSupportPayload = {
  crisis: true;
  reply: string;
  helplines: CrisisHelpline[];
  severity: CrisisLevel;
  crisisCard: CrisisCard;
};

/** Lexical crisis check (English + Arabic, normalized). */
export function isCrisisText(text: string): boolean {
  return lexicalIsCrisisText(text);
}

/** Fixed safety payload (used when no model reply is available). */
export function buildCrisisSupport(lang: "en" | "ar" = "en", severity: CrisisLevel = "concern"): CrisisSupportPayload {
  return {
    crisis: true,
    reply: crisisFallbackReply(severity, lang),
    helplines: helplinesFor(lang),
    severity,
    crisisCard: buildCrisisCard(severity, lang),
  };
}

/**
 * Crisis reply written by the model under strict safety instructions. Falls back to the fixed
 * safety message (never to an error) if the model is unavailable or fails.
 */
export async function composeCrisisReply(
  input: { message: string; lang: "en" | "ar"; severity: CrisisLevel; userName?: string | null; context?: string },
  model?: CompanionModelFn | null,
): Promise<CrisisSupportPayload> {
  const base = buildCrisisSupport(input.lang, input.severity);
  if (!model) return base;
  try {
    const system = [
      "You are Sophia, a warm AI companion.",
      crisisSafetyPrompt(input.severity, input.lang, "sophia"),
    ].join("\n");
    const user = JSON.stringify({ userName: input.userName || undefined, message: input.message.slice(0, 1200), context: input.context });
    const text = (await model({ purpose: "companion:crisis-support", system, user, maxTokens: 420 })).trim();
    if (text.length >= 20) return { ...base, reply: text };
  } catch {
    // Fixed safety message below.
  }
  return base;
}

export type CompanyActivity = "walking" | "eating" | "working" | "unwinding";

export type CompanionModelFn = (input: {
  purpose: string;
  system: string;
  user: string;
  maxTokens: number;
}) => Promise<string>;

const FALLBACK_COMPANY_REPLIES: Record<CompanyActivity, { en: string; ar: string }> = {
  walking: {
    en: "Walking alongside you. Notice one small detail around you — the air, a sound, or a light — no rush at all.",
    ar: "أمشي معك خطوة بخطوة. لاحظ تفصيلاً صغيراً حولك — الهواء أو صوتاً هادئاً — بلا أي استعجال.",
  },
  eating: {
    en: "Sitting at the table with you. Take your time with your meal — you don't have to fill the silence.",
    ar: "أجلس معك على الطاولة. خذ وقتك في طعامك بهدوء، لست مضطراً لملء الصمت.",
  },
  working: {
    en: "Right here beside you while you focus. Pick just one tiny piece to start, and we'll take it from there.",
    ar: "أنا هنا بجانبك بينما تركز. اختر خطوة صغيرة واحدة فقط للبدء وسنكمل من هناك.",
  },
  unwinding: {
    en: "You made it through today. Let your shoulders drop a little — I'm right here if you want to chat or just sit quietly.",
    ar: "لقد تجاوزت هذا اليوم. أرخِ كتفيك قليلاً — أنا هنا إن أردت الحديث أو مجرد الجلوس بهدوء.",
  },
};

export async function generateCompanyReply(
  input: { activity: CompanyActivity; message: string; lang: "en" | "ar"; userName?: string | null },
  model?: CompanionModelFn | null,
): Promise<{ crisis: boolean; reply: string; helplines?: CrisisHelpline[]; severity?: CrisisLevel; crisisCard?: CrisisCard }> {
  const crisis = await assessCrisisWithModel(input.message, model);
  if (crisis.severity !== "none") {
    return composeCrisisReply({ message: input.message, lang: input.lang, severity: crisis.severity, userName: input.userName }, model);
  }

  if (model) {
    try {
      const system = [
        "You are Sophia in Company Mode: a warm, calm, grounded AI companion keeping someone company while they walk, eat, work, or unwind.",
        "Keep replies concise (2 to 3 gentle sentences), natural, human, and low-pressure.",
        "Never pretend to be a human therapist, never preach, never use toxic positivity, and never mention religious holidays.",
        input.lang === "ar" ? "Reply in warm, natural Modern Standard Arabic." : "Reply in warm, natural English.",
      ].join(" ");
      const user = JSON.stringify({
        activity: input.activity,
        userName: input.userName || undefined,
        message: input.message.slice(0, 600),
      });
      const text = (await model({ purpose: "companion:company-mode", system, user, maxTokens: 180 })).trim();
      if (text) return { crisis: false, reply: text };
    } catch {
      // Fall back below
    }
  }

  return { crisis: false, reply: FALLBACK_COMPANY_REPLIES[input.activity][input.lang] };
}

export async function generateLittleWinsReflection(
  input: { wins: Array<{ text: string; mood: string; date: string }>; lang: "en" | "ar"; userName?: string | null },
  model?: CompanionModelFn | null,
): Promise<{ crisis: boolean; reflection: string; helplines?: CrisisHelpline[]; severity?: CrisisLevel; crisisCard?: CrisisCard }> {
  const combined = input.wins.map((w) => w.text).join(" ");
  const crisis = await assessCrisisWithModel(combined, model);
  if (crisis.severity !== "none") {
    const support = await composeCrisisReply({ message: combined, lang: input.lang, severity: crisis.severity, userName: input.userName, context: "Little Wins journal" }, model);
    return { crisis: true, reflection: support.reply, helplines: support.helplines, severity: support.severity, crisisCard: support.crisisCard };
  }

  if (model && input.wins.length > 0) {
    try {
      const system = [
        "You are Sophia, a kind, grounding AI companion reflecting on a person's recent 'Little Wins' (small everyday moments they got through).",
        "Write a warm, genuine 2 to 3 sentence reflection acknowledging their quiet effort. Never mention streaks, never guilt-trip, never claim to be therapy.",
        input.lang === "ar" ? "Reply in warm, natural Arabic." : "Reply in warm, natural English.",
      ].join(" ");
      const user = JSON.stringify({ userName: input.userName || undefined, recentWins: input.wins.slice(0, 10) });
      const text = (await model({ purpose: "companion:little-wins", system, user, maxTokens: 200 })).trim();
      if (text) return { crisis: false, reflection: text };
    } catch {
      // Fall back below
    }
  }

  const count = input.wins.length;
  const reflection =
    input.lang === "ar"
      ? count > 0
        ? `لقد سجّلت ${count} خطوات صغيرة مؤخراً — حتى الأيام الهادئة التي تحاول فيها فقط هي إنجاز حقيقي يستحق التقدير.`
        : "أي خطوة صغيرة اليوم — حتى كوب ماء أو دقيقتان من الهواء النقي — تستحق أن تُحسب."
      : count > 0
        ? `You logged ${count} small moment${count === 1 ? "" : "s"} recently — showing up for the quiet, ordinary steps counts more than people give themselves credit for.`
        : "Even the smallest step today — drinking water, stepping outside for two minutes, or just resting — is worth noticing.";
  return { crisis: false, reflection };
}
