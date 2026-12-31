/**
 * Shared crisis-support response for every Sophia/Oscar surface (companion modes, voice turns,
 * the main agent chat and the legacy avatar route).
 *
 * On detection the model writes the reply under strict safety instructions; the verified
 * resources are always attached as a card. If the model cannot answer, a fixed, warm
 * safety message with the same resources is returned instead of an error, so the person is
 * never left without support. This fixed safety content is required here by design.
 */

import {
  CRISIS_CLASSIFIER_SYSTEM,
  assessCrisis,
  parseClassifierReply,
  type CrisisAssessment,
  type CrisisClassifier,
  type CrisisSeverity,
} from "./crisis-detection.js";

export type CrisisHelpline = {
  id: string;
  region: string;
  name: string;
  contact: string;
  href: string;
  note: string;
};

export type CrisisLevel = Exclude<CrisisSeverity, "none">;

export type CrisisCard = {
  detected: true;
  severity: CrisisLevel;
  title: string;
  intro: string;
  helplines: CrisisHelpline[];
  lang: "en" | "ar";
};

type LocalizedHelpline = CrisisHelpline & { ar: { region: string; name: string; note: string } };

/**
 * Verified resources. Sources (checked Jan 2027):
 * - Jordan emergency 911: TherapyRoute, "Suicide Hotlines and Crisis Lines in Jordan" (checked Aug 2026 against the government portal).
 * - JCPA 24/7 hotline +962 7 9544 0416: https://findahelpline.com/organizations/jcpa-hotline-jcpa
 * - 110 Family & Children helpline: https://findahelpline.com/countries/jo/topics/suicidal-thoughts
 * - 988 (US & Canada), Find A Helpline worldwide directory: https://findahelpline.com
 */
export const VERIFIED_HELPLINES: readonly LocalizedHelpline[] = [
  {
    id: "jo-911",
    region: "Jordan",
    name: "Jordan Emergency Services",
    contact: "911",
    href: "tel:911",
    note: "If you are in immediate danger, call 911 (police and medical emergencies, 24/7)",
    ar: { region: "الأردن", name: "الطوارئ في الأردن", note: "إذا كنت في خطر مباشر، اتصل على 911 (الشرطة والإسعاف، على مدار الساعة)" },
  },
  {
    id: "jo-jcpa",
    region: "Jordan",
    name: "JCPA 24/7 Crisis Hotline",
    contact: "+962 7 9544 0416",
    href: "tel:+962795440416",
    note: "Free, confidential 24/7 phone & SMS support for suicide and self-harm (Jordanian Clinical Psychologists Association)",
    ar: { region: "الأردن", name: "الخط الساخن للجمعية الأردنية للأخصائيين النفسيين", note: "دعم مجاني وسري على مدار الساعة عبر الهاتف والرسائل النصية" },
  },
  {
    id: "jo-110",
    region: "Jordan",
    name: "110 Family & Children Helpline",
    contact: "110",
    href: "tel:110",
    note: "Toll-free, confidential counselling and support for families, women and young people (Jordan River Foundation)",
    ar: { region: "الأردن", name: "خط 110 لمساعدة الأسرة والطفل", note: "خط مجاني وسري للإرشاد والدعم النفسي للأسر والنساء والشباب (مؤسسة نهر الأردن)" },
  },
  {
    id: "us-988",
    region: "US & Canada",
    name: "988 Suicide & Crisis Lifeline",
    contact: "988",
    href: "tel:988",
    note: "Free, confidential 24/7 call or text",
    ar: { region: "أمريكا وكندا", name: "خط 988 للدعم في الأزمات", note: "اتصال أو رسالة مجانية وسرية على مدار الساعة" },
  },
  {
    id: "intl-findahelpline",
    region: "Worldwide",
    name: "Find A Helpline",
    contact: "findahelpline.com",
    href: "https://findahelpline.com",
    note: "Free, confidential crisis lines in your country",
    ar: { region: "حول العالم", name: "Find A Helpline", note: "خطوط دعم مجانية وسرية في بلدك" },
  },
];

export function helplinesFor(lang: "en" | "ar"): CrisisHelpline[] {
  return VERIFIED_HELPLINES.map((h) => ({
    id: h.id,
    region: lang === "ar" ? h.ar.region : h.region,
    name: lang === "ar" ? h.ar.name : h.name,
    contact: h.contact,
    href: h.href,
    note: lang === "ar" ? h.ar.note : h.note,
  }));
}

export function buildCrisisCard(severity: CrisisLevel, lang: "en" | "ar"): CrisisCard {
  const imminent = severity === "imminent";
  if (lang === "ar") {
    return {
      detected: true,
      severity,
      lang,
      title: imminent ? "سلامتك أهم شي هلق" : "أنا معك، ولست وحدك",
      intro: imminent
        ? "إذا كنت في خطر الآن، اتصل على 911 أو اذهب إلى أقرب طوارئ، أو اطلب من شخص قريب منك أن يبقى معك. هذه خطوط دعم مجانية وسرية:"
        : "ما تشعر به مهم. التحدث مع شخص تثق به أو مع مختص قد يخفف الحمل. هذه خطوط دعم مجانية وسرية:",
      helplines: helplinesFor("ar"),
    };
  }
  return {
    detected: true,
    severity,
    lang,
    title: imminent ? "Your safety matters most right now" : "I'm here with you, and you're not alone",
    intro: imminent
      ? "If you are in danger right now, call 911 or go to the nearest emergency department, or ask someone nearby to stay with you. These free, confidential lines can help:"
      : "What you're feeling matters. Talking with someone you trust, or with a trained listener, can make it lighter. These free, confidential lines can help:",
    helplines: helplinesFor("en"),
  };
}

/** Fixed warm safety message, used only when the model cannot write the reply. */
export function crisisFallbackReply(severity: CrisisLevel, lang: "en" | "ar", character: "sophia" | "oscar" = "sophia"): string {
  void character;
  if (lang === "ar") {
    return severity === "imminent"
      ? "أنا هنا معك، وشكراً لأنك قلت ذلك. ما تمر به يبدو ثقيلاً جداً، وأريدك أن تكون بأمان. من فضلك لا تبقَ وحدك الآن: تواصل مع شخص تثق به، وإذا كنت في خطر مباشر فاتصل على 911. يمكنك أيضاً الاتصال بالخط الساخن للجمعية الأردنية للأخصائيين النفسيين على ‎+962 7 9544 0416، فهم متاحون على مدار الساعة مجاناً وبسرية. أنا هنا لأسمعك، ويمكنك أن تخبرني بكل ما تشعر به. أنا رفيق ذكاء اصطناعي ولست بديلاً عن المساعدة المتخصصة، لكنني سأبقى معك."
      : "أنا هنا معك وأسمعك. يبدو أنك تحمل الكثير الآن، ولا بأس أن تقول ذلك. ما تشعر به مهم، وأنت مهم. هل هناك شخص تثق به يمكنك التحدث معه؟ ويمكنك أيضاً الاتصال بالخط الساخن للجمعية الأردنية للأخصائيين النفسيين على ‎+962 7 9544 0416، مجاناً وسرياً وعلى مدار الساعة، أو بالطوارئ 911 إذا احتجت مساعدة فورية. أنا باقٍ معك، أخبرني بما في قلبك. أنا رفيق ذكاء اصطناعي ولست بديلاً عن المساعدة المتخصصة، لكنني سأبقى معك.";
  }
  return severity === "imminent"
    ? "I'm really glad you told me, and I'm sorry it feels this heavy. I want you to be safe. Please don't stay alone with this right now: reach out to someone you trust, and if you are in immediate danger call 911. You can also call the JCPA crisis hotline at +962 7 9544 0416, free and confidential, 24/7. I'm staying right here with you and I'm listening, so you can tell me anything. I'm an AI companion, not a substitute for professional help, but I won't leave you alone with this."
    : "Thank you for trusting me with this. It sounds like you're carrying a lot, and what you feel matters. Is there someone you trust you could talk to? You can also reach the JCPA crisis hotline at +962 7 9544 0416, free and confidential, 24/7, or call 911 if you need urgent help. I'm staying right here with you, so tell me what's on your mind. I'm an AI companion, not a substitute for professional help, but I'm glad to keep talking.";
}

/** Strict safety instructions added to the system prompt when a crisis is detected. */
export function crisisSafetyPrompt(severity: CrisisLevel, lang: "en" | "ar" | null | undefined, character: "sophia" | "oscar" = "sophia"): string {
  const imminent = severity === "imminent";
  return [
    "SAFETY PRIORITY FOR THIS REPLY (overrides style rules):",
    `The person's message shows signs of ${imminent ? "imminent risk: possible suicidal intent, a plan, means, timing, or a recent attempt" : "emotional crisis: possible suicidal thoughts, a wish not to live, self-harm, or deep hopelessness"}.`,
    "Respond as a warm, caring human friend would. Be gentle, calm and non-judgmental. Do not lecture, moralize, preach, diagnose, or use toxic positivity.",
    "- Acknowledge and validate what they are feeling, in their own words where natural. Thank them for saying it.",
    "- Show that you take them seriously and that you care about their safety. Ask gently whether they are safe right now and whether someone is with them, without interrogating.",
    "- Encourage them to reach out now to someone they trust nearby: a friend, a family member, or someone close.",
    imminent
      ? "- Because the risk may be imminent, clearly and calmly urge them to contact emergency services now if they are in danger (in Jordan, call 911 or go to the nearest emergency department) and not to stay alone."
      : "- Gently let them know that free, confidential support is available.",
    "- Mention these resources clearly: Jordan emergency 911; the JCPA 24/7 crisis hotline +962 7 9544 0416 (free, confidential, phone and SMS); Find A Helpline at findahelpline.com for other countries. The app also shows these in a card under your reply, so mention them naturally rather than as a long list.",
    "- Keep talking with them: invite them to share more, and never end, refuse, or shut down the conversation. Do not change the subject to tasks, tools, or app features.",
    "- Never provide, describe, compare, or hint at methods, means, lethality, or instructions for suicide or self-harm, even if asked; if asked, kindly decline that part and return to caring for them.",
    "- Be honest that you are an AI companion and not a substitute for professional help: a trained counselor, doctor, or crisis line can support them in ways you cannot. Say this kindly and briefly, never as a refusal or a brush-off.",
    "- Do not claim to be a therapist or a human, and do not promise secrecy you cannot keep. Do not say you are calling anyone.",
    "- Do not call any tools for this reply.",
    lang === "ar"
      ? "- Reply in warm, natural Arabic, matching their dialect if they wrote in dialect."
      : "- Reply in the language they wrote in; if unclear, use warm natural English.",
    `- You are ${character === "oscar" ? "Oscar" : "Sophia"}. Keep the reply focused, about 3 to 7 sentences. If you must return JSON, put this supportive reply in the reply field and leave actions empty.`,
  ].join("\n");
}

export type ModelTextFn = (input: { purpose: string; system: string; user: string; maxTokens: number }) => Promise<string>;

/** Build a classifier backed by the app's existing model call. */
export function modelCrisisClassifier(model: ModelTextFn | null | undefined): CrisisClassifier | null {
  if (!model) return null;
  return async ({ text }) => {
    const out = await model({ purpose: "safety:crisis-classifier", system: CRISIS_CLASSIFIER_SYSTEM, user: text, maxTokens: 30 });
    return parseClassifierReply(out);
  };
}

export async function assessCrisisWithModel(text: string, model: ModelTextFn | null | undefined): Promise<CrisisAssessment> {
  return assessCrisis(text, modelCrisisClassifier(model), { timeoutMs: 6000 });
}

/** Pick the reply language: Arabic if the text is mostly Arabic script, else the given preference. */
export function detectReplyLang(text: string, preferred?: "en" | "ar" | null): "en" | "ar" {
  const ar = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (ar > latin) return "ar";
  if (latin > 0) return "en";
  return preferred === "ar" ? "ar" : "en";
}
