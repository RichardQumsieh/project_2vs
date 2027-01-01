/**
 * Sophia legal constants, age-gate validation, and bilingual (EN/AR) policy documents
 * for in-app viewing.
 *
 * Keep versions and constants aligned with backend/src/legal-policy.ts and
 * frontend/lib/legal/policies.ts.
 */

export const LEGAL_CONTACT_EMAIL =
  (typeof process !== "undefined" && process.env?.EXPO_PUBLIC_LEGAL_CONTACT_EMAIL?.trim()) ||
  "sophia.app.team@gmail.com";

// TODO(richard): Update to the actual Google Play release date when publishing.
export const LEGAL_EFFECTIVE_DATE = "2027-01-25";

export const TERMS_VERSION = "2027-01-25.v1";
export const PRIVACY_VERSION = "2027-01-25.v1";
export const AI_POLICY_VERSION = "2027-01-25.v1";
export const CHILD_SAFETY_VERSION = "2027-01-25.v1";
export const ACCOUNT_DELETION_VERSION = "2027-01-25.v1";
export const REFUND_POLICY_VERSION = "2027-01-25.v1";

export const CLOUD_SOPHIA_CONSENT_VERSION = "cloud-sophia-v1";
export const CLOUD_SOPHIA_PURPOSE =
  "Sophia may read authorized mail, calendar, connected work items, and messages the user has allowed, in order to propose actions";

export const MINIMUM_AGE_YEARS = 18;
export const MAXIMUM_AGE_YEARS = 120;
export const CREDIT_TOPUP_EXPIRY_MONTHS = 12;

export type LegalLocale = "en" | "ar";
export type LegalPolicySlug =
  | "privacy"
  | "terms"
  | "ai-policy"
  | "child-safety"
  | "account-deletion"
  | "refunds";

export type PolicySection = {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
};

export type MobileLegalDocument = {
  slug: LegalPolicySlug;
  version: string;
  effectiveDate: string;
  title: string;
  summary: string;
  sections: PolicySection[];
};

export const LEGAL_WEB_BASE_URL = "https://sophia.apps.grok.bot";

export function legalWebUrl(slug: LegalPolicySlug): string {
  return `${LEGAL_WEB_BASE_URL}/${slug}`;
}

export const ALL_POLICY_SLUGS: readonly LegalPolicySlug[] = [
  "privacy",
  "terms",
  "ai-policy",
  "child-safety",
  "account-deletion",
  "refunds",
] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function computeAgeYears(dob: Date, now: Date = new Date()): number {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age;
}

export type MobileAgeGateCheck =
  | { ok: true; dateOfBirth?: string; ageAttested18Plus: true }
  | { ok: false; code: "age_required" | "invalid_dob" | "underage" };

export function validateMobileAgeGate(
  input: { dateOfBirth?: string; ageAttested18Plus: boolean },
  now: Date = new Date(),
): MobileAgeGateCheck {
  const dobText = (input.dateOfBirth ?? "").trim();
  if (dobText.length > 0) {
    const m = ISO_DATE_RE.exec(dobText);
    if (!m) return { ok: false, code: "invalid_dob" };
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const parsed = new Date(Date.UTC(y, mo - 1, d));
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== y ||
      parsed.getUTCMonth() !== mo - 1 ||
      parsed.getUTCDate() !== d ||
      parsed.getTime() > now.getTime()
    ) {
      return { ok: false, code: "invalid_dob" };
    }
    const age = computeAgeYears(parsed, now);
    if (age > MAXIMUM_AGE_YEARS) return { ok: false, code: "invalid_dob" };
    if (age < MINIMUM_AGE_YEARS) return { ok: false, code: "underage" };
    return { ok: true, dateOfBirth: dobText, ageAttested18Plus: true };
  }
  if (!input.ageAttested18Plus) {
    return { ok: false, code: "age_required" };
  }
  return { ok: true, ageAttested18Plus: true };
}

export function needsConsentPrompt(status: {
  needsReconsent?: boolean;
  needsAgeGate?: boolean;
  accepted?: { termsVersion: string | null; privacyVersion: string | null };
}): boolean {
  if (status.needsReconsent || status.needsAgeGate) return true;
  if (!status.accepted) return false;
  return (
    status.accepted.termsVersion !== TERMS_VERSION ||
    status.accepted.privacyVersion !== PRIVACY_VERSION
  );
}

export function getMobileLegalPolicy(
  slug: LegalPolicySlug,
  locale: LegalLocale,
): MobileLegalDocument {
  const email = LEGAL_CONTACT_EMAIL;
  const eff = LEGAL_EFFECTIVE_DATE;

  if (slug === "privacy") {
    return locale === "ar"
      ? {
          slug,
          version: PRIVACY_VERSION,
          effectiveDate: eff,
          title: "سياسة الخصوصية",
          summary: "محادثاتك الشخصية مشفّرة من طرف إلى طرف (SQLCipher) على جهازك ولا يمكن لخوادمنا قراءتها. تخضع المعالجة لـ GDPR وقانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023.",
          sections: [
            {
              id: "controller",
              heading: "1. مراقب البيانات",
              paragraphs: [
                `تُدار صوفيا بواسطة ريتشارد قمصية (مطوّر فردي، عمّان، الأردن). للتواصل بشأن الخصوصية: ${email}.`,
              ],
            },
            {
              id: "e2ee-ai",
              heading: "2. التشفير من طرف إلى طرف والذكاء الاصطناعي",
              paragraphs: [
                "تُحفظ محادثات الأشخاص محليًا على جهازك في قاعدة SQLCipher مشفّرة. الخادم لا يرى نص رسائلك الخاصة.",
                "تعمل الترجمة التلقائية محليًا عبر Google ML Kit دون رفع الرسائل. لا تُرسل البيانات إلى الذكاء الاصطناعي السحابي إلا بموافقتك المنفصلة عند التحدث مع صوفيا/أوسكار أو طلب تلخيص أو ترجمة أفضل.",
              ],
            },
            {
              id: "processors",
              heading: "3. مزوّدو الخدمة (Processors)",
              paragraphs: ["نستخدم المزوّدين الفعليين التاليين لتشغيل ميزات التطبيق:"],
              bullets: [
                "xAI (الدردشة، البحث الحي، الصوت، الصور والفيديو ودروس يومك) وElevenLabs (الموسيقى والصوت).",
                "Google (تسجيل الدخول، Gmail/التقويم الاختياري، Safe Browsing، Places/Maps، YouTube، Google Play Billing، وML Kit على الجهاز).",
                "Microsoft (Outlook/التقويم الاختياري)، Expo (الإشعارات)، Backblaze B2/S3 (تخزين الوسائط).",
                "Brave Search، Duffel وTravelpayouts/Aviasales (السفر)، Plaid وSalt Edge (نظرة المال الاختيارية)، GitHub/Linear/Slack، OpenStreetMap، ومزوّد SMTP والاستضافة.",
              ],
            },
            {
              id: "retention-rights",
              heading: "4. الاحتفاظ بالبيانات وحقوقك (18+ فقط)",
              paragraphs: [
                "صوفيا للبالغين 18+ فقط. تنتهي جلسات الدخول بعد 90 يومًا، وتُحذف القصص (Glows) بعد 24 ساعة، ويُعرض آخر 30 تشغيلًا لكل مهمة روتينية.",
                `لديك حقوق الوصول والتصدير (JSON) والتصحيح والحذف وسحب الموافقة والشكوى لهيئة حماية البيانات في الاتحاد الأوروبي أو مجلس حماية البيانات الأردني. للتواصل: ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: PRIVACY_VERSION,
          effectiveDate: eff,
          title: "Privacy Policy",
          summary: "Person-to-person chats are end-to-end encrypted in SQLCipher on your phone. Governed by EU GDPR and Jordan's Personal Data Protection Law No. 24 of 2023.",
          sections: [
            {
              id: "controller",
              heading: "1. Data Controller",
              paragraphs: [
                `Sophia is operated by Richard Qumsieh, an individual developer in Amman, Jordan. Privacy contact: ${email}.`,
              ],
            },
            {
              id: "e2ee-ai",
              heading: "2. End-to-End Encryption & Cloud AI",
              paragraphs: [
                "P2P chats are end-to-end encrypted and stored locally in SQLCipher on your device. Our server stores only opaque ciphertext and cannot read your P2P messages.",
                "Auto-translation on Android runs 100% on-device via Google ML Kit. Data is sent to cloud AI only with your separate Cloud AI consent when you message Sophia/Oscar, run a routine, or request a chat brief or 'Better translation'.",
              ],
            },
            {
              id: "processors",
              heading: "3. Processors & Sub-Processors",
              paragraphs: ["Service providers used in the Sophia codebase:"],
              bullets: [
                "xAI (chat, live search, voice, image/video generation, Daily You) & ElevenLabs (music & voice).",
                "Google (Sign-In, optional Gmail/Calendar OAuth, Safe Browsing, Places/Maps, YouTube search, Google Play Billing, and on-device ML Kit).",
                "Microsoft (optional Outlook/Calendar OAuth), Expo (push notifications), Backblaze B2 / S3 (media storage).",
                "Brave Search, Duffel & Travelpayouts/Aviasales (travel), Plaid & Salt Edge (optional Money Overview), GitHub/Linear/Slack, OpenStreetMap, SMTP email, and server hosting.",
              ],
            },
            {
              id: "retention-rights",
              heading: "4. Retention & Your Rights (18+ Only)",
              paragraphs: [
                "Sophia is strictly 18+. Sessions expire after 90 days; Glows expire after 24 hours; routine history keeps the latest 30 runs; account data is deleted upon account deletion.",
                `You may export your data as JSON, export local E2EE chats on-device, delete your account in-app or at /account-deletion, withdraw Cloud AI consent anytime, or complain to an EU Data Protection Authority or Jordan's Personal Data Protection Council. Contact: ${email}.`,
              ],
            },
          ],
        };
  }

  if (slug === "terms") {
    return locale === "ar"
      ? {
          slug,
          version: TERMS_VERSION,
          effectiveDate: eff,
          title: "شروط الخدمة",
          summary: "الاستخدام مخصّص لمن هم بعمر 18+ فقط. الاشتراكات عبر Google Play ومخرجات الذكاء الاصطناعي ليست استشارة طبية أو قانونية أو مالية.",
          sections: [
            {
              id: "eligibility-billing",
              heading: "1. الأهلية والاشتراكات والرصيد",
              paragraphs: [
                `يجب أن يكون عمرك ${MINIMUM_AGE_YEARS} عامًا على الأقل. تُدار اشتراكات Pro وStudio وتجديدها التلقائي وإلغاؤها عبر Google Play.`,
                `الرصيد غير قابل للتحويل وليس له قيمة نقدية. رصيد الخطة الشهرية يُعاد ضبطه كل شهر، وتبقى حزم الرصيد الإضافية صالحة لمدة ${CREDIT_TOPUP_EXPIRY_MONTHS} شهرًا.`,
              ],
            },
            {
              id: "disclaimer-affiliates",
              heading: "2. إخلاء مسؤولية الذكاء الاصطناعي وروابط الإحالة",
              paragraphs: [
                "قد تكون ردود الذكاء الاصطناعي غير دقيقة ولا تشكّل استشارة طبية أو نفسية أو قانونية أو مالية. في الطوارئ اتصل بخدمات الطوارئ المحلية.",
                "قد تعرض ميزات السفر روابط إحالة عبر Travelpayouts / Aviasales وBooking.com أو نتائج Duffel.",
              ],
            },
            {
              id: "law",
              heading: "3. القانون الحاكم وحقوق مستهلكي الاتحاد الأوروبي",
              paragraphs: [
                "تخضع هذه الشروط لقوانين المملكة الأردنية الهاشمية، مع الاحتفاظ الكامل بحقوق الحماية الإلزامية لمستهلكي الاتحاد الأوروبي والمنطقة الاقتصادية الأوروبية والمملكة المتحدة.",
                `للتواصل: ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: TERMS_VERSION,
          effectiveDate: eff,
          title: "Terms of Service",
          summary: "18+ only. Subscriptions renew and cancel in Google Play. AI outputs are informational only and not medical, legal, or financial advice.",
          sections: [
            {
              id: "eligibility-billing",
              heading: "1. Eligibility, Subscriptions & Credits",
              paragraphs: [
                `You must be at least ${MINIMUM_AGE_YEARS} years old. Paid plans (Pro/Studio) auto-renew via Google Play unless canceled in Google Play before the next billing period.`,
                `Credits are non-transferable and have no cash value. Monthly credit grants reset each billing cycle; purchased top-up packs remain valid for ${CREDIT_TOPUP_EXPIRY_MONTHS} months.`,
              ],
            },
            {
              id: "disclaimer-affiliates",
              heading: "2. AI Disclaimer & Affiliate Links",
              paragraphs: [
                "AI responses may be inaccurate and are never professional medical, mental-health, legal, or financial advice. In emergencies, contact local emergency services.",
                "Travel search may include affiliate links (Travelpayouts / Aviasales, Booking.com) or Duffel flight listings.",
              ],
            },
            {
              id: "law",
              heading: "3. Governing Law & EU Consumer Rights",
              paragraphs: [
                "Governed by the laws of the Hashemite Kingdom of Jordan, without depriving EU, EEA, or UK consumers of mandatory consumer protections under their local law.",
                `Contact: ${email}.`,
              ],
            },
          ],
        };
  }

  if (slug === "ai-policy") {
    return locale === "ar"
      ? {
          slug,
          version: AI_POLICY_VERSION,
          effectiveDate: eff,
          title: "سياسة الذكاء الاصطناعي والاستخدام المقبول",
          summary: "يُمنع استخدام صوفيا في الإساءة أو الأذى أو CSAE. يمكنك الإبلاغ عن أي رسالة أو صورة مولّدة بالذكاء الاصطناعي من داخل المحادثة.",
          sections: [
            {
              id: "rules",
              heading: "1. القواعد والإبلاغ",
              paragraphs: [
                "يُحظر تمامًا استخدام الذكاء الاصطناعي أو المراسلة في استغلال الأطفال (CSAE)، تشجيع إيذاء النفس، التحرش، خطاب الكراهية، العنف، أو الاحتيال.",
                `يحتوي كل رد وصورة من صوفيا أو أوسكار على زر «إبلاغ» لحفظ البلاغ ومراجعته. للتواصل: ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: AI_POLICY_VERSION,
          effectiveDate: eff,
          title: "AI & Acceptable Use Policy",
          summary: "Abuse, harassment, self-harm encouragement, and CSAE are strictly prohibited. Every AI message and image includes an in-app Report button.",
          sections: [
            {
              id: "rules",
              heading: "1. Acceptable Use & Reporting",
              paragraphs: [
                "You may not use Sophia or Oscar for CSAE/CSAM, suicide or self-harm encouragement, harassment, hate speech, unlawful violence, non-consensual sexual content, or fraud.",
                `Every AI message and generated image has an in-app Report action stored server-side for review. Contact: ${email}.`,
              ],
            },
          ],
        };
  }

  if (slug === "child-safety") {
    return locale === "ar"
      ? {
          slug,
          version: CHILD_SAFETY_VERSION,
          effectiveDate: eff,
          title: "معايير سلامة الأطفال (CSAE)",
          summary: "عدم تسامح مطلق تجاه CSAM وCSAE. التطبيق للبالغين 18+ فقط مع أدوات حظر وإبلاغ داخل التطبيق.",
          sections: [
            {
              id: "csae",
              heading: "1. الحماية والإبلاغ",
              paragraphs: [
                "تحظر صوفيا جميع أشكال CSAM وCSAE وتفرض بوابة عمر 18+ عند التسجيل. يمكن الإبلاغ عن أي مستخدم أو محتوى من قائمة المحادثة (⋯) أو من أي رد ذكاء اصطناعي.",
                `نُنهي الحسابات المخالفة فورًا ونبلّغ NCMEC والسلطات المختصة. نقطة الاتصال لسلامة الأطفال: ريتشارد قمصية — ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: CHILD_SAFETY_VERSION,
          effectiveDate: eff,
          title: "Child Safety Standards (CSAE)",
          summary: "Zero tolerance for CSAM and CSAE. 18+ only, with in-app reporting, blocking, and NCMEC/law-enforcement reporting.",
          sections: [
            {
              id: "csae",
              heading: "1. Standards & Point of Contact",
              paragraphs: [
                "Sophia strictly prohibits CSAM and CSAE and enforces an 18+ age gate. Use the chat overflow menu (⋯) to Report or Block any user, or tap Report on any AI output.",
                `Confirmed violations result in immediate account termination and reporting to NCMEC and law enforcement. Child Safety Point of Contact: Richard Qumsieh — ${email}.`,
              ],
            },
          ],
        };
  }

  if (slug === "account-deletion") {
    return locale === "ar"
      ? {
          slug,
          version: ACCOUNT_DELETION_VERSION,
          effectiveDate: eff,
          title: "حذف الحساب والبيانات",
          summary: "احذف حسابك وجميع بياناتك على الخادم نهائيًا من الإعدادات → الخصوصية والبيانات أو عبر الويب /account-deletion.",
          sections: [
            {
              id: "delete",
              heading: "1. ما يُحذف نهائيًا",
              paragraphs: [
                "يزيل حذف الحساب فورًا ملفك الشخصي، الجلسات، رموز الإشعارات، محادثات الذكاء الاصطناعي، المهام الروتينية، ملفات B2/S3، وجميع موصلات OAuth والبنوك.",
                `للحذف عبر الويب أو عند تعذّر الدخول، زر ${legalWebUrl("account-deletion")} أو راسل ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: ACCOUNT_DELETION_VERSION,
          effectiveDate: eff,
          title: "Account & Data Deletion",
          summary: "Permanently delete your account and all server-side data in Settings -> Privacy & data or on the web at /account-deletion.",
          sections: [
            {
              id: "delete",
              heading: "1. Full Deletion Cascade",
              paragraphs: [
                "Deleting your account immediately removes your profile, sessions, push tokens, AI chats, routines, S3/B2 media objects, and all OAuth & bank connectors.",
                `Web deletion page: ${legalWebUrl("account-deletion")} · Support: ${email}.`,
              ],
            },
          ],
        };
  }

  return locale === "ar"
    ? {
        slug: "refunds",
        version: REFUND_POLICY_VERSION,
        effectiveDate: eff,
        title: "سياسة الاسترداد",
        summary: "تتم جميع الاستردادات وإلغاء الاشتراكات على Android عبر Google Play.",
        sections: [
          {
            id: "refunds",
            heading: "1. الاسترداد والإلغاء عبر Google Play",
            paragraphs: [
              "لطلب استرداد، افتح سجل الطلبات في Google Play (play.google.com/store/account/orderhistory). يمكنك إلغاء الاشتراك في أي وقت لإيقاف التجديد التالي.",
              `للاستفسار عن أخطاء الفوترة: ${email}.`,
            ],
          },
        ],
      }
    : {
        slug: "refunds",
        version: REFUND_POLICY_VERSION,
        effectiveDate: eff,
        title: "Refund Policy",
        summary: "All Android subscriptions and refunds are managed through Google Play Billing.",
        sections: [
          {
            id: "refunds",
            heading: "1. Google Play Refunds & Cancellations",
            paragraphs: [
              "Request refunds at play.google.com/store/account/orderhistory. Cancel subscriptions anytime in Google Play to stop future auto-renewals while keeping access through the paid period.",
              `Billing support: ${email}.`,
            ],
          },
        ],
      };
}
