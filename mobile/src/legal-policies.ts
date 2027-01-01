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
export const PRIVACY_VERSION = "2027-01-25.v2";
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
    // Kept identical to the web privacy policy in frontend/lib/legal/policies.ts (EN and AR).
    return locale === "ar"
      ? {
          slug,
          version: PRIVACY_VERSION,
          effectiveDate: eff,
          title: "سياسة الخصوصية",
          summary: "محادثاتك الشخصية مشفّرة من طرف إلى طرف على جهازك ولا يمكن لخوادمنا قراءتها. لا تُرسل البيانات إلى الذكاء الاصطناعي السحابي إلا بطلبك وموافقتك الصريحة.",
          sections: [
            {
              id: "controller",
              heading: "1. هوية مراقب البيانات",
              paragraphs: [
                `تُدار خدمة «صوفيا» (تطبيق Android: com.sophia.messenger وموقع الويب sophia.apps.grok.bot) بواسطة ريتشارد قمصية بصفته مطوّرًا فرديًا مقيمًا في عمّان، المملكة الأردنية الهاشمية.`,
                `لجميع استفسارات الخصوصية وطلبات الحقوق أو الشكاوى، يمكنك التواصل معنا عبر البريد الإلكتروني: ${email}.`,
              ],
            },
            {
              id: "categories",
              heading: "2. البيانات التي نجمعها",
              paragraphs: ["نجمع الحد الأدنى من البيانات اللازم لتشغيل الحساب والمراسلة والميزات التي تختار تفعيلها:"],
              bullets: [
                "بيانات الحساب والمصادقة: اسم المستخدم، البريد الإلكتروني، كلمة المرور المجزّأة (Argon2id)، إعدادات المصادقة الثنائية (TOTP)، تاريخ الميلاد أو تأكيد بلوغ 18 عامًا، وإصدارات الموافقة القانونية.",
                "الملف الشخصي: الاسم المعروض، الصورة الشخصية، النبذة، الحالة، التفضيلات واللغة.",
                "المراسلة المشفّرة (E2EE): مفاتيح الهوية العامة، وحزم نصية ووسائط مشفّرة غير قابلة للقراءة على الخادم، والبيانات الوصفية اللازمة لتسليم الرسائل. يتم تخزين رسائلك المفكّكة محليًا على جهازك فقط داخل قاعدة بيانات SQLCipher مشفّرة.",
                "المحادثات مع صوفيا وأوسكار والمهام الروتينية: الرسائل التي ترسلها صراحةً إلى الذكاء الاصطناعي، والملفات أو الصور أو الموسيقى التي تطلب إنشاءها، وسجل المهام الروتينية، وذكريات صوفيا التي تحفظها.",
                "الموصلات الاختيارية (OAuth): رموز الوصول المشفّرة والبيانات الوصفية من Gmail أو Outlook أو تقويم Google/Microsoft أو GitHub/Linear/Slack فقط عند ربطها صراحةً.",
                "نظرة عامة على المال والسفر (اختياري): بيانات البنوك للقراءة فقط عبر Plaid أو Salt Edge، أو ملفات CSV التي ترفعها، أو عمليات البحث عن الرحلات عبر Duffel أو Travelpayouts عند استخدامها.",
                "أذونات الجهاز (اختيارية وعند الطلب فقط): الميكروفون للمكالمات والمحادثة الصوتية، الكاميرا والصور، الموقع عند مشاركته، جهات الاتصال عند مشاركتها، والتقويم عند التخطيط.",
                "الإشعارات والبيانات التقنية: رموز Expo Push، معرفات الأجهزة، سجلات النشاط الأمني، وحدود معدل الطلبات للحماية من إساءة الاستخدام.",
                "المكالمات الصوتية ومكالمات الفيديو (فردية وجماعية): بيانات الاتصال اللازمة لإعداد المكالمة (من يتصل بمن، وقت البدء والانتهاء، ونوع المكالمة) تمر عبر خادمنا. الصوت والفيديو ينتقلان مباشرة بين الأجهزة بتشفير WebRTC، أو عبر خادم ترحيل TURN الخاص بنا عندما يتعذر الاتصال المباشر. لا نسجّل المكالمات ولا نحتفظ بمحتواها.",
                "المحادثات الجماعية: اسم المجموعة ووصفها وصورتها وقائمة الأعضاء وأدوارهم، إضافة إلى رسائل MLS المشفّرة التي لا يستطيع الخادم قراءتها.",
                "الاستوديو ثلاثي الأبعاد: إعدادات مظهر الشخصية الرمزية. لا يستخدم الاستوديو الكاميرا لتحليل وجهك، ولا نجمع بيانات بيومترية.",
                "الصوت مع صوفيا: تُرسل التسجيلات الصوتية للتحويل إلى نص إلى ElevenLabs أو OpenAI (حسب الإعداد) فقط بعد موافقتك على الذكاء الاصطناعي السحابي، ولا يحفظ خادمنا هذه التسجيلات.",
                "استوديو الموسيقى وYouTube: عمليات البحث تُرسل إلى YouTube Data API عبر خادمنا، وتشغيل الفيديو يتم عبر مشغّل YouTube المضمّن الذي قد يتلقى عنوان IP الخاص بك وبيانات الجهاز وفق سياسة Google.",
                "الاستوديو الحي (تطبيقات مصغّرة): وصف التطبيق الذي تكتبه يُرسل إلى xAI لإنشائه. التطبيقات تعمل داخل عارض معزول على هاتفك، وبياناتها المحفوظة تبقى على جهازك، ولا تصل إلى الكاميرا أو الميكروفون أو الصور إلا بعد موافقتك لكل تطبيق.",
                "يومك والقصص (Glows) والرحلات: محتوى يومك المحفوظ، والقصص التي تنشرها ومن شاهدها، وصور الرحلات والمواقع التي تختار مشاركتها.",
                "الدعم والبلاغات: رسائل الدعم التي ترسلها من مركز المساعدة (مع لقطات الشاشة إن أرفقتها) وبلاغات المحتوى.",
                "الفوترة: حالة اشتراك Google Play وعمليات شراء الرصيد. لا نستلم بيانات بطاقتك؛ تتولى Google معالجتها.",
              ],
            },
            {
              id: "legal-bases",
              heading: "3. أغراض المعالجة والأسس القانونية",
              paragraphs: ["نعالج بياناتك استنادًا إلى الأسس القانونية التالية وفق المادة 6 من GDPR وقانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023:"],
              bullets: [
                "تنفيذ العقد (المادة 6(1)(ب)): إنشاء حسابك، تسليم الرسائل المشفّرة، إدارة اشتراكات Google Play، وتشغيل الميزات الأساسية التي تطلبها.",
                "الموافقة الصريحة (المادة 6(1)(أ)): تفعيل المعالجة السحابية للذكاء الاصطناعي (صوفيا/أوسكار)، ربط البريد والتقويم والبنوك، الرسائل الترحيبية أو التذكيرية بالبريد، وتلخيص محادثة معينة عند طلبك.",
                "المصلحة المشروعة (المادة 6(1)(و)): أمن الحساب، منع الاحتيال وإساءة الاستخدام، تحديد معدل الطلبات، وتشخيص الأعطال.",
                "الالتزام القانوني (المادة 6(1)(ج)): التحقق من الأهلية العمرية (18+)، مراجعة البلاغات المتعلقة بسلامة الأطفال (CSAE)، والامتثال لأوامر الجهات المختصة.",
              ],
            },
            {
              id: "e2ee-and-ai",
              heading: "4. التشفير من طرف إلى طرف ومعالجة الذكاء الاصطناعي",
              paragraphs: [
                "المحادثات بين الأشخاص مشفّرة من طرف إلى طرف (E2EE) وتُحفظ محليًا على جهازك في قاعدة بيانات SQLCipher محمية بمفتاح في مخزن الجهاز الآمن. لا يمتلك الخادم مفاتيح فك التشفير ولا يستطيع قراءة رسائلك الخاصة أو تصديرها.",
                "تعمل الترجمة التلقائية للمحادثات على Android محليًا بالكامل على جهازك عبر Google ML Kit دون إرسال نص الرسائل إلى أي خادم سحابي.",
                "تُرسل البيانات إلى نماذج الذكاء الاصطناعي السحابية فقط عندما تختار أنت الدردشة مع صوفيا أو أوسكار، أو تشغيل مهمة روتينية، أو الضغط على «تلخيص هذه المحادثة» أو «ترجمة أفضل» (بعد تأكيدك). تتطلب المعالجة السحابية موافقة منفصلة وصريحة يمكنك سحبها في أي وقت من الإعدادات → الخصوصية والبيانات. لا نطلب منك الاشتراك في تدريب النماذج على رسائلك.",
              ],
            },
            {
              id: "processors",
              heading: "5. معالجو البيانات والجهات الفرعية (Sub-processors)",
              paragraphs: ["نعتمد على مزوّدي خدمة موثوقين لتشغيل الميزات الفعلية في التطبيق، وتقتصر البيانات المرسلة لكل مزوّد على الغرض المحدد له:"],
              bullets: [
                "xAI (api.x.ai): نماذج الدردشة والبحث الحي والصوت وإنشاء الصور والفيديو لصوفيا وأوسكار ودروس «يومك».",
                "ElevenLabs (api.elevenlabs.io): إنشاء الموسيقى والصوت عند استخدام استوديو الموسيقى أو الصوت.",
                "OpenAI وReplicate وStability AI (عند تفعيلها كبديل للصوت أو الوسائط).",
                "Google: تسجيل الدخول عبر Google، ربط Gmail وتقويم Google الاختياري، Google Safe Browsing لفحص الروابط، Google Places/Maps، بحث YouTube في استوديو الموسيقى، Google Play Billing للاشتراكات، وGoogle ML Kit للترجمة على الجهاز فقط.",
                "Microsoft (login.microsoftonline.com / graph.microsoft.com): ربط Outlook Mail والتقويم الاختياري.",
                "Expo (exp.host): تسليم الإشعارات الفورية.",
                "Backblaze B2 / تخزين كائنات متوافق مع S3: حفظ مرفقات الوسائط المشفّرة وصور الملف الشخصي وملفات الذكاء الاصطناعي المحفوظة.",
                "Brave Search: خيار بديل للبحث على الويب عند تفعيله.",
                "Duffel وTravelpayouts / Aviasales وBooking.com: البحث عن الرحلات وروابط الإحالة الاختيارية.",
                "Plaid وSalt Edge: ربط الحسابات البنكية للقراءة فقط في نظرة المال (عند تفعيلها وموافقتك فقط).",
                "GitHub وLinear وSlack: موصلات العمل الاختيارية على الويب عند ربطها.",
                "OpenStreetMap / Nominatim / Overpass / Photon: البحث الجغرافي والخرائط.",
                "مزوّد SMTP للبريد الصادر واستضافة الخادم (PostgreSQL وRedis).",
              ],
            },
            {
              id: "transfers",
              heading: "6. النقل الدولي للبيانات",
              paragraphs: [
                "تعمل الخدمة من الأردن وتعتمد على مزوّدي ذكاء اصطناعي وسحابة في الولايات المتحدة والاتحاد الأوروبي. عند نقل البيانات خارج المنطقة الاقتصادية الأوروبية (EEA) أو المملكة المتحدة أو الأردن، نعتمد على البنود التعاقدية القياسية (SCCs) والضمانات التعاقدية المناسبة، إضافةً إلى موافقتك الصريحة عند تفعيل الميزات السحابية الاختيارية.",
              ],
            },
            {
              id: "retention",
              heading: "7. مدد الاحتفاظ بالبيانات",
              paragraphs: ["نحتفظ بالبيانات فقط للمدة اللازمة لتقديم الخدمة وفق الإعدادات الفعلية في الكود:"],
              bullets: [
                "بيانات الحساب والملف الشخصي ومحادثات الذكاء الاصطناعي والملفات المحفوظة: حتى تحذفها أو تحذف حسابك.",
                "جلسات تسجيل الدخول (AuthSession): تنتهي تلقائيًا بعد 90 يومًا أو فور تسجيل الخروج أو الإلغاء.",
                "القصص (Glows): تُحذف تلقائيًا بعد 24 ساعة من النشر.",
                "سجل المهام الروتينية: يُعرض آخر 30 تشغيلًا لكل مهمة، ويُحذف فور حذف المهمة أو الحساب.",
                "بلاغات المحتوى والسلامة: تُحذف البلاغات المغلقة بعد 12 شهرًا من تقديمها لأغراض السلامة والامتثال القانوني، ما لم يفرض القانون مدة أطول. تبقى البلاغات المفتوحة حتى تتم مراجعتها.",
                "جلسات الدخول والرموز المنتهية أو الملغاة والمتصفحات الموثوقة ورموز التحقق بالبريد: تُحذف خلال 7 أيام بعد انتهائها أو إلغائها.",
                "سجل نشاط الحساب الأمني: يُحذف بعد 12 شهرًا.",
                "سجلات رسائل البريد الصادرة من الخدمة: تُحذف بعد 90 يومًا.",
                "رسائل الدردشة أثناء الاستماع معًا (Listen together): تُحفظ على الخادم وتُحذف بعد 30 يومًا.",
                "التسجيلات الصوتية المرسلة للتحويل إلى نص: تُعالج لحظيًا ولا تُحفظ على خادمنا، ويُحذف الملف المؤقت من هاتفك بعد الإرسال.",
                "تقارير الأعطال المجهولة: تُنقّى من البيانات الشخصية، ولا تتضمن أي محتوى رسائل، وتُكتب فقط في سجلات الخادم (ولا تُحفظ في قاعدة البيانات أبدًا)، وتُحفظ السجلات لمدة 30 يومًا.",
              ],
            },
            {
              id: "children",
              heading: "8. خصوصية الأطفال (18+ فقط)",
              paragraphs: [
                `صوفيا مخصّصة حصريًا للبالغين بعمر ${MINIMUM_AGE_YEARS} عامًا فأكثر. نفرض بوابة تحقق من العمر عند التسجيل، ولا نجمع بيانات من هم دون 18 عامًا عن علم. إذا تبيّن أن حسابًا يعود لشخص دون 18 عامًا، فسيتم حذفه فورًا. للإبلاغ، راسلنا على ${email}.`,
              ],
            },
            {
              id: "rights",
              heading: "9. حقوقك (GDPR وقانون حماية البيانات الأردني)",
              paragraphs: ["لديك الحقوق التالية ويمكنك ممارستها مباشرةً من داخل التطبيق أو بالتواصل معنا:"],
              bullets: [
                "حق الوصول ونقل البيانات: يمكنك تنزيل نسخة JSON كاملة من بياناتك على الخادم في أي وقت عبر الإعدادات → الخصوصية والبيانات → تنزيل بياناتي، كما يمكنك تصدير محادثاتك المشفّرة محليًا من جهازك.",
                "حق التصحيح: يمكنك تعديل بيانات ملفك الشخصي من داخل التطبيق في أي وقت.",
                "حق المحو (حذف الحساب): يمكنك حذف حسابك وجميع بياناتك وملفاتك ورموز الموصلات فورًا من داخل التطبيق أو عبر صفحة /account-deletion.",
                "حق سحب الموافقة: يمكنك إيقاف صوفيا السحابية أو فصل أي تطبيق مربوط في أي وقت دون المساس بقانونية المعالجة السابقة.",
                "حق الاعتراض وتقييد المعالجة وحق تقديم شكوى: يمكنك التواصل معنا على " + email + "، كما يحق لك تقديم شكوى إلى هيئة حماية البيانات المختصة في بلدك بالاتحاد الأوروبي أو إلى مجلس حماية البيانات الشخصية في الأردن.",
              ],
            },
            {
              id: "security-changes",
              heading: "10. الأمن والتحديثات",
              paragraphs: [
                "نستخدم التشفير من طرف إلى طرف لمحادثات الأشخاص، وArgon2id لكلمات المرور، والمصادقة الثنائية (TOTP)، وتشفير HTTPS/TLS أثناء النقل، وتشفير رموز OAuth في قاعدة البيانات.",
                "عند إجراء تغييرات جوهرية على هذه السياسة، نرفع رقم الإصدار ونطلب منك مراجعة الإصدار الجديد والموافقة عليه داخل التطبيق.",
              ],
            },
          ],
        }
      : {
          slug,
          version: PRIVACY_VERSION,
          effectiveDate: eff,
          title: "Privacy Policy",
          summary: "Person-to-person chats are end-to-end encrypted on your device and unreadable by our servers. Cloud AI processing happens only when you explicitly consent and invoke an AI feature.",
          sections: [
            {
              id: "controller",
              heading: "1. Data Controller",
              paragraphs: [
                "Sophia (Android package com.sophia.messenger and web service at sophia.apps.grok.bot) is operated by Richard Qumsieh, an individual solo developer based in Amman, Hashemite Kingdom of Jordan.",
                `For privacy questions, data-subject requests, or complaints, contact: ${email}.`,
              ],
            },
            {
              id: "categories",
              heading: "2. Categories of Data We Process",
              paragraphs: ["We process only the data needed to run your account, deliver encrypted messages, and operate the features you choose to enable:"],
              bullets: [
                "Account & Authentication: username, email address, Argon2id password hash, TOTP two-factor metadata, recovery-code hashes, date of birth or 18+ attestation, and accepted policy versions/timestamps.",
                "Profile: display name, avatar image, bio, cover image, status text/emoji, interests, timezone, and language preferences.",
                "End-to-End Encrypted (E2EE) Messaging: public identity/prekeys, opaque encrypted message and media ciphertexts, and delivery metadata. Decrypted P2P messages are stored only on your device inside an encrypted SQLCipher database.",
                "AI Companions (Sophia & Oscar) & Routines: prompts and replies in AI chats, requested generated images/videos/music/documents, routine prompts and run history, and memories you choose to keep.",
                "Optional OAuth Connectors: encrypted OAuth tokens and requested metadata from Gmail, Outlook, Google/Microsoft Calendar, GitHub, Linear, or Slack — only if you explicitly connect them.",
                "Optional Money Overview & Travel: read-only bank account/transaction data via Plaid or Salt Edge, uploaded CSV statements, and flight search queries via Duffel or Travelpayouts — only when you use those features.",
                "Optional Device Permissions (on demand only): microphone (voice messages, calls, hands-free voice), camera & media library, location (only when shared in chat), contacts (only when shared), and device calendar (only when asked to schedule).",
                "Notifications & Technical Security: Expo push tokens, device labels, security activity logs, and IP-based rate-limiting counters.",
                "Voice & Video Calls (one-to-one and group): signaling data needed to set up the call (who calls whom, start and end time, call type) passes through our server. Audio and video travel directly between devices with WebRTC encryption, or through our own TURN relay when a direct connection is not possible. We do not record calls or keep their content.",
                "Group Chats: group name, description, photo, member list and roles, plus MLS-encrypted messages that the server cannot read.",
                "3D Studio: avatar appearance settings. The studio does not use the camera to analyze your face, and we do not collect biometric data.",
                "Voice with Sophia: voice recordings are sent for transcription to ElevenLabs or OpenAI (depending on configuration) only after you consent to cloud AI, and our server does not store these recordings.",
                "Music Studio & YouTube: searches go to the YouTube Data API through our server, and playback uses the embedded YouTube player, which may receive your IP address and device data under Google's policy.",
                "Living Studio (mini apps): the app description you write is sent to xAI to build it. Generated apps run in an isolated viewer on your phone, their saved data stays on your device, and they reach the camera, microphone or photos only after you allow it for each app.",
                "Daily You, Glows & Journeys: saved Daily You content, Glows you post and who viewed them, and journey photos and locations you choose to share.",
                "Support & Reports: support messages you send from the Help center (including screenshots if you attach them) and content reports.",
                "Billing: Google Play subscription status and credit purchases. We never receive your card details; Google processes them.",
              ],
            },
            {
              id: "legal-bases",
              heading: "3. Purposes and Legal Bases",
              paragraphs: ["We process personal data under Article 6 of the EU GDPR and Jordan's Personal Data Protection Law No. 24 of 2023 on the following bases:"],
              bullets: [
                "Performance of a Contract (Art. 6(1)(b)): creating and securing your account, delivering E2EE messages, managing Google Play subscriptions/credits, and operating requested features.",
                "Explicit Consent (Art. 6(1)(a)): cloud AI processing (Sophia/Oscar, routines, chat briefs, paid 'Better translation'), OAuth email/calendar/work/bank connectors, and optional engagement emails.",
                "Legitimate Interests (Art. 6(1)(f)): fraud prevention, rate limiting, service reliability, and security auditing.",
                "Legal Obligation (Art. 6(1)(c)): enforcing our 18+ age requirement, reviewing safety/CSAE reports, and complying with lawful requests.",
              ],
            },
            {
              id: "e2ee-and-ai",
              heading: "4. End-to-End Encryption & AI Processing Disclosure",
              paragraphs: [
                "Person-to-person chats use end-to-end encryption (Signal / MLS) and local SQLCipher storage with keys protected in your device's secure store. Our server stores only opaque ciphertext and cannot read, search, or export your P2P chat plaintext.",
                "Automatic chat translation on Android runs 100% on-device using Google ML Kit; message text is never sent to Google or our cloud for auto-translation.",
                "Messages are sent to cloud AI providers only when you explicitly chat with Sophia or Oscar, run a routine, tap 'Brief this chat' (which sends only that selected chat window on demand), or confirm 'Better translation' for a single message. Cloud AI requires your separate, explicit Cloud AI consent, which you can withdraw anytime in Settings -> Privacy & data. We do not ask you to opt into AI model training.",
              ],
            },
            {
              id: "processors",
              heading: "5. Processors & Sub-Processors",
              paragraphs: ["We share only the minimum data required with the following service providers actually used in the Sophia codebase:"],
              bullets: [
                "xAI (api.x.ai): Sophia/Oscar chat models, live web/X search, cloud voice TTS, image & video generation, and shared Daily You lessons.",
                "ElevenLabs (api.elevenlabs.io): music and voice synthesis when used.",
                "OpenAI, Replicate, Stability AI: optional fallback speech or media providers when configured.",
                "Google: Google Sign-In, optional Gmail & Google Calendar OAuth, Google Safe Browsing (URL safety checks), Google Places/Maps, YouTube Data API (Music Studio search), Google Play Billing (Android subscriptions & top-ups), and on-device Google ML Kit (no cloud upload).",
                "Microsoft (login.microsoftonline.com / graph.microsoft.com): optional Outlook Mail & Calendar OAuth.",
                "Expo (exp.host): push notification delivery.",
                "Backblaze B2 / S3-compatible object storage: encrypted chat media blobs, profile images, glows, and saved AI files/documents.",
                "Brave Search (api.search.brave.com): optional web search fallback.",
                "Duffel & Travelpayouts / Aviasales & Booking.com: optional flight search and travel affiliate links.",
                "Plaid & Salt Edge: optional read-only bank aggregation for Money Overview (only if enabled and connected by you).",
                "GitHub, Linear & Slack: optional web workspace OAuth connectors.",
                "OpenStreetMap / Nominatim / Overpass / Photon: place search and map data.",
                "SMTP Email Provider & Core Infrastructure Hosting (PostgreSQL database and Redis cache).",
              ],
            },
            {
              id: "transfers",
              heading: "6. International Data Transfers",
              paragraphs: [
                "Sophia is operated from Jordan and uses cloud and AI processors located in the United States and the European Union. Where personal data is transferred outside the EEA, UK, or Jordan, we rely on Standard Contractual Clauses (SCCs), processor safeguards, and your explicit consent when enabling optional cloud AI and OAuth features.",
              ],
            },
            {
              id: "retention",
              heading: "7. Data Retention",
              paragraphs: ["Retention periods match our actual server implementation:"],
              bullets: [
                "Account, profile, AI chats, memories, and saved files: kept until you delete them or delete your account.",
                "Authentication sessions: expire after 90 days or immediately upon sign-out or revocation.",
                "Glows (stories): automatically expire and are purged after 24 hours.",
                "Routine run history: latest 30 runs per routine displayed; deleted when you delete the routine or your account.",
                "Safety & content reports: closed reports are deleted 12 months after they were filed, for abuse prevention and legal compliance, unless the law requires longer. Open reports are kept until they are reviewed.",
                "Expired or revoked sign-in sessions, tokens, trusted browsers and email verification codes: deleted within 7 days after they expire or are revoked.",
                "Account security activity log: deleted after 12 months.",
                "Records of emails sent by the service: deleted after 90 days.",
                "Listen-together chat messages: stored on the server and deleted after 30 days.",
                "Voice recordings sent for transcription: processed immediately, not stored on our server, and the temporary file on your phone is deleted after sending.",
                "Anonymous crash reports: scrubbed of personal details, contain no message content, are written only to server logs (never stored in the database), and logs are kept for 30 days.",
              ],
            },
            {
              id: "children",
              heading: "8. Children's Privacy (18+ Only)",
              paragraphs: [
                `Sophia is strictly for adults aged ${MINIMUM_AGE_YEARS} and older. We enforce an 18+ age gate at sign-up and do not knowingly collect data from anyone under 18. If we learn an account belongs to someone under 18, we will promptly delete it. Report concerns to ${email}.`,
              ],
            },
            {
              id: "rights",
              heading: "9. Your Rights (GDPR & Jordan PDPL)",
              paragraphs: ["You have the following rights and can exercise most of them directly inside Sophia:"],
              bullets: [
                "Access & Data Portability: download a machine-readable JSON export of all your server-side data anytime in Settings -> Privacy & data -> Download my data, plus export your local E2EE chats directly from your device.",
                "Rectification: update your profile and account details in-app at any time.",
                "Erasure (Right to be Forgotten): permanently delete your account, server DB records, S3/B2 media, push tokens, routines, and OAuth connections in-app or at /account-deletion.",
                "Withdraw Consent: toggle off Cloud AI consent or disconnect any OAuth app anytime without affecting prior lawful processing.",
                "Restriction, Objection & Complaints: contact " + email + ". You also have the right to lodge a complaint with your EU Data Protection Authority or Jordan's Personal Data Protection Council.",
              ],
            },
            {
              id: "security-changes",
              heading: "10. Security & Policy Changes",
              paragraphs: [
                "We protect your data using end-to-end encryption for P2P chats, Argon2id password hashing, TOTP two-factor authentication, TLS in transit, and encrypted OAuth token storage.",
                "When we make material updates to this Policy, we increment its version and prompt you in-app to review and accept the updated version.",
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
