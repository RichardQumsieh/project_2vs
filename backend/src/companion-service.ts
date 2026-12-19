/**
 * Companion relief features: warm, low-pressure co-presence ("Company Mode"),
 * streak-free Little Wins reflections, and personalized Welcome-Back + Gentle Nudge.
 *
 * Safety: never presents Sophia as therapy. Any crisis or self-harm language triggers
 * immediate supportive messaging and verified official emergency/helpline contacts
 * (Jordan & international).
 */

export type CrisisHelpline = {
  id: string;
  region: string;
  name: string;
  contact: string;
  href: string;
  note: string;
};

export type CrisisSupportPayload = {
  crisis: true;
  reply: string;
  helplines: CrisisHelpline[];
};

export const VERIFIED_HELPLINES: readonly CrisisHelpline[] = [
  {
    id: "jo-911",
    region: "Jordan",
    name: "Jordan Emergency Services",
    contact: "911",
    href: "tel:911",
    note: "Immediate emergency help in Jordan (24/7)",
  },
  {
    id: "jo-jcpa",
    region: "Jordan",
    name: "JCPA 24/7 Crisis Hotline",
    contact: "+962 7 9544 0416",
    href: "tel:+962795440416",
    note: "Free, confidential 24/7 phone & SMS support (Jordan Clinical Psychologists Association)",
  },
  {
    id: "jo-110",
    region: "Jordan",
    name: "110 Family & Children Helpline",
    contact: "110",
    href: "tel:110",
    note: "Toll-free confidential support in Jordan (Jordan River Foundation)",
  },
  {
    id: "us-988",
    region: "US & Canada",
    name: "988 Suicide & Crisis Lifeline",
    contact: "988",
    href: "tel:988",
    note: "Free, confidential 24/7 call or text",
  },
  {
    id: "intl-findahelpline",
    region: "Worldwide",
    name: "Find A Helpline",
    contact: "findahelpline.com",
    href: "https://findahelpline.com",
    note: "Free, confidential 24/7 crisis support in 130+ countries",
  },
];

const CRISIS_PATTERNS: readonly RegExp[] = [
  /\b(kill myself|end my life|want to die|wanna die|wish i was dead|wish i were dead|commit suicide|suicidal|self[- ]?harm|hurt myself|cut myself|no reason to live|better off dead|take my own life)\b/i,
  /(أنتحر|انتحر|أنهي حياتي|انهي حياتي|أريد أن أموت|اريد ان اموت|أتمنى الموت|أؤذي نفسي|اوذي نفسي|لا أريد العيش|لا اريد العيش)/u,
];

export function isCrisisText(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return CRISIS_PATTERNS.some((re) => re.test(clean));
}

export function buildCrisisSupport(lang: "en" | "ar" = "en"): CrisisSupportPayload {
  const reply =
    lang === "ar"
      ? "أنا هنا معك وأسمعك، ولست وحدك. أنا رفيقة ذكية ولست معالجة نفسية، لكن في هذه اللحظة من المهم جداً أن تتحدث مع إنسان حقيقي يمكنه مساندتك فوراً. يمكنك التواصل مع أحد خطوط المساعدة المجانية والسرية أدناه الآن."
      : "I'm really glad you said something, and I'm sorry it feels this heavy right now. I'm an AI companion, not a therapist or emergency service, and you deserve real human support right now. Please reach out to one of the free, confidential helplines below — or someone you trust nearby.";
  return {
    crisis: true,
    reply,
    helplines: [...VERIFIED_HELPLINES],
  };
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
): Promise<{ crisis: boolean; reply: string; helplines?: CrisisHelpline[] }> {
  if (isCrisisText(input.message)) {
    return buildCrisisSupport(input.lang);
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
): Promise<{ crisis: boolean; reflection: string; helplines?: CrisisHelpline[] }> {
  const combined = input.wins.map((w) => w.text).join(" ");
  if (isCrisisText(combined)) {
    const support = buildCrisisSupport(input.lang);
    return { crisis: true, reflection: support.reply, helplines: support.helplines };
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
