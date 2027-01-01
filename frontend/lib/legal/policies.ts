/**
 * Sophia legal & policy documents (English + Arabic).
 * Versioned single source of truth for the public web pages.
 *
 * Keep versions and constants aligned with backend/src/legal-policy.ts and
 * mobile/src/legal-policies.ts.
 */

export const LEGAL_CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_LEGAL_CONTACT_EMAIL?.trim() || "sophia.app.team@gmail.com";

// TODO(richard): Update to the actual Google Play release date when publishing.
export const LEGAL_EFFECTIVE_DATE = "2027-01-25";

export const LEGAL_VERSIONS = {
  privacy: "2027-01-25.v2",
  terms: "2027-01-25.v1",
  aiPolicy: "2027-01-25.v1",
  childSafety: "2027-01-25.v1",
  accountDeletion: "2027-01-25.v1",
  refunds: "2027-01-25.v1",
} as const;

export const MINIMUM_AGE_YEARS = 18;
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

export type LegalPolicyDocument = {
  slug: LegalPolicySlug;
  version: string;
  effectiveDate: string;
  title: string;
  subtitle: string;
  summary: string;
  sections: PolicySection[];
};

export const LEGAL_NAV_ITEMS: Array<{ slug: LegalPolicySlug; labelEn: string; labelAr: string }> = [
  { slug: "privacy", labelEn: "Privacy Policy", labelAr: "سياسة الخصوصية" },
  { slug: "terms", labelEn: "Terms of Service", labelAr: "شروط الخدمة" },
  { slug: "ai-policy", labelEn: "AI & Acceptable Use", labelAr: "سياسة الذكاء الاصطناعي والاستخدام المقبول" },
  { slug: "child-safety", labelEn: "Child Safety (CSAE)", labelAr: "سلامة الأطفال" },
  { slug: "account-deletion", labelEn: "Account Deletion", labelAr: "حذف الحساب" },
  { slug: "refunds", labelEn: "Refund Policy", labelAr: "سياسة الاسترداد" },
];

export function getLegalPolicy(slug: LegalPolicySlug, locale: LegalLocale): LegalPolicyDocument {
  const email = LEGAL_CONTACT_EMAIL;
  const eff = LEGAL_EFFECTIVE_DATE;

  if (slug === "privacy") {
    return locale === "ar"
      ? {
          slug,
          version: LEGAL_VERSIONS.privacy,
          effectiveDate: eff,
          title: "سياسة الخصوصية",
          subtitle: "كيف تحمي صوفيا بياناتك الشخصية وتشرح حقوقك بموجب اللائحة الأوروبية (GDPR) وقانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023.",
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
          version: LEGAL_VERSIONS.privacy,
          effectiveDate: eff,
          title: "Privacy Policy",
          subtitle: "How Sophia collects, protects, and lets you control your data under the EU GDPR and Jordan's Personal Data Protection Law No. 24 of 2023.",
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
          version: LEGAL_VERSIONS.terms,
          effectiveDate: eff,
          title: "شروط الخدمة",
          subtitle: "الشروط المنظّمة لاستخدام تطبيق صوفيا والاشتراكات والرصيد ومخرجات الذكاء الاصطناعي.",
          summary: "يجب أن يكون عمرك 18 عامًا على الأقل. تُدار الاشتراكات عبر Google Play، ومخرجات الذكاء الاصطناعي للأغراض المعلوماتية فقط وليست بديلاً عن الاستشارة الطبية أو القانونية أو المالية.",
          sections: [
            {
              id: "eligibility",
              heading: "1. الأهلية والحسابات",
              paragraphs: [
                `باستخدامك لصوفيا، فإنك تقرّ بأن عمرك لا يقل عن ${MINIMUM_AGE_YEARS} عامًا وأن لديك الأهلية القانونية لإبرام هذه الشروط.`,
                "أنت مسؤول عن الحفاظ على سرية كلمة المرور ورموز المصادقة الثنائية (TOTP) ورموز الاسترداد ومفاتيح جهازك. قد يؤدي فقدان رمز المرور أو الجهاز إلى عدم إمكانية استرداد المحادثات المشفّرة محليًا.",
              ],
            },
            {
              id: "billing",
              heading: "2. الاشتراكات والتجديد التلقائي والرصيد",
              paragraphs: [
                "تتوفر صوفيا بخطة مجانية وخطط مدفوعة (Pro وStudio) وحزم رصيد إضافية يتم شراؤها على Android عبر نظام فوترة Google Play.",
                "تتجدّد الاشتراكات تلقائيًا ما لم تقم بإلغائها قبل 24 ساعة على الأقل من نهاية فترة الفوترة الحالية عبر متجر Google Play (الحساب → الدفعات والاشتراكات → الاشتراكات).",
              ],
              bullets: [
                "الرصيد غير قابل للتحويل وليس له قيمة نقدية ولا يمكن استبداله بمال.",
                "رصيد الخطة الشهرية يُمنح في كل دورة فوترة ويعاد ضبطه في الدورة التالية (لا يرحّل).",
                `حزم الرصيد الإضافية المشتراة (Top-ups) تبقى صالحة لمدة ${CREDIT_TOPUP_EXPIRY_MONTHS} شهرًا من تاريخ الشراء ما لم يُنص على غير ذلك.`,
              ],
            },
            {
              id: "ai-disclaimer",
              heading: "3. إخلاء مسؤولية الذكاء الاصطناعي",
              paragraphs: [
                "تقدّم صوفيا وأوسكار ودروس «يومك» والمهام الروتينية محتوى مولّدًا بالذكاء الاصطناعي لأغراض المساعدة العامة والتنظيم والتعلّم فقط. قد تكون المخرجات غير دقيقة أو غير مكتملة.",
                "لا تشكّل مخرجات صوفيا استشارة طبية أو نفسية أو قانونية أو مالية أو استثمارية مهنية. في حالات الطوارئ أو الأزمات النفسية، تواصل فورًا مع خدمات الطوارئ المحلية أو خطوط المساعدة المعروضة في التطبيق.",
              ],
            },
            {
              id: "acceptable-use",
              heading: "4. الاستخدام المقبول وحقوق المحتوى",
              paragraphs: [
                "تحتفظ بملكية المحتوى الذي تنشئه. تمنحنا ترخيصًا محدودًا وغير حصري فقط لتخزينه ومعالجته ونقله حسب الضرورة لتشغيل الخدمة التي طلبتها.",
                "تلتزم بعدم استخدام صوفيا لأي نشاط غير قانوني، أو استغلال أو إساءة معاملة الأطفال (CSAE)، أو المضايقة أو التهديد، أو انتحال الشخصية، أو نشر البرمجيات الخبيثة، أو التحايل على حدود الاستخدام، وذلك وفق سياسة الذكاء الاصطناعي والاستخدام المقبول.",
              ],
            },
            {
              id: "affiliates",
              heading: "5. الإفصاح عن روابط الإحالة والشركاء",
              paragraphs: [
                "عند البحث عن رحلات أو فنادق، قد تعرض صوفيا روابط إحالة عبر شركاء مثل Travelpayouts / Aviasales وBooking.com أو نتائج عبر Duffel. قد نحصل على عمولة بسيطة عند إتمامك حجزًا لدى الشريك دون أي تكلفة إضافية عليك. تتم الحجوزات والمدفوعات وفق شروط الشريك الخارجي.",
              ],
            },
            {
              id: "termination-liability",
              heading: "6. الإنهاء وحدود المسؤولية",
              paragraphs: [
                "يمكنك إنهاء حسابك في أي وقت من الإعدادات → الخصوصية والبيانات → حذف الحساب أو عبر /account-deletion. يحق لنا تعليق أو إنهاء الحسابات التي تنتهك هذه الشروط أو سياسة سلامة الأطفال.",
                "إلى أقصى حد يسمح به القانون المعمول به، تُقدّم الخدمة «كما هي»، ولا تتحمل صوفيا أو مطوّرها المسؤولية عن الأضرار غير المباشرة أو التبعية، ولا تتجاوز المسؤولية الإجمالية المبالغ التي دفعتها لنا خلال الاثني عشر (12) شهرًا السابقة للواقعة. لا يحدّ هذا البند من المسؤولية عن الغش أو الإهمال الجسيم أو الوفاة أو الإصابة الشخصية حيث يمنع القانون ذلك.",
              ],
            },
            {
              id: "governing-law",
              heading: "7. القانون الحاكم وحقوق المستهلك في الاتحاد الأوروبي",
              paragraphs: [
                "تخضع هذه الشروط لقوانين المملكة الأردنية الهاشمية وتُفسّر وفقًا لها.",
                "استثناء مستهلكي الاتحاد الأوروبي والمملكة المتحدة: إذا كنت مستهلكًا مقيمًا في الاتحاد الأوروبي أو المنطقة الاقتصادية الأوروبية أو المملكة المتحدة، فلا تسلبك هذه الشروط أي حماية إلزامية يمنحك إياها قانون بلد إقامتك المعتاد (بما في ذلك المادة 6(2) من لائحة روما الأولى)، ويجوز لك رفع الدعوى أمام محاكم بلد إقامتك.",
                `للتواصل القانوني: ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: LEGAL_VERSIONS.terms,
          effectiveDate: eff,
          title: "Terms of Service",
          subtitle: "The rules governing your use of Sophia, subscriptions, credits, and AI features.",
          summary: "You must be at least 18 years old. Subscriptions are billed and canceled through Google Play. AI outputs are informational only and not professional medical, legal, or financial advice.",
          sections: [
            {
              id: "eligibility",
              heading: "1. Eligibility & Accounts",
              paragraphs: [
                `You must be at least ${MINIMUM_AGE_YEARS} years old and legally able to enter into these Terms to create a Sophia account.`,
                "You are responsible for safeguarding your password, TOTP authenticator, recovery codes, and device passcode. Because P2P chats are end-to-end encrypted on your device, losing your credentials or device may result in permanent loss of local chat history.",
              ],
            },
            {
              id: "billing",
              heading: "2. Subscriptions, Auto-Renewal & Credits",
              paragraphs: [
                "Sophia offers a Free tier alongside paid subscription plans (Pro and Studio) and optional credit top-up packs purchased on Android through Google Play Billing.",
                "Subscriptions renew automatically unless canceled at least 24 hours before the end of the current billing period in Google Play (Google Play -> Payments & subscriptions -> Subscriptions).",
              ],
              bullets: [
                "Credits are non-transferable, have no cash value, and cannot be redeemed for currency.",
                "Monthly plan credit grants reset each billing cycle and do not roll over.",
                `Purchased credit top-ups remain valid for ${CREDIT_TOPUP_EXPIRY_MONTHS} months from the date of purchase.`,
              ],
            },
            {
              id: "ai-disclaimer",
              heading: "3. AI Output Disclaimer",
              paragraphs: [
                "Sophia, Oscar, Daily You lessons, and scheduled routines generate AI outputs for general productivity, reflection, and informational purposes only. AI outputs may be inaccurate, incomplete, or outdated — always verify important facts.",
                "Nothing generated by Sophia constitutes professional medical, mental-health, legal, tax, or financial advice. In an emergency or crisis, contact local emergency services or a qualified crisis helpline immediately.",
              ],
            },
            {
              id: "acceptable-use",
              heading: "4. User Content License & Acceptable Use",
              paragraphs: [
                "You retain ownership of the content you create. You grant us a limited, non-exclusive, revocable license solely to host, transmit, and process your content as necessary to provide the features you request.",
                "You agree not to use Sophia for unlawful activity, Child Sexual Abuse and Exploitation (CSAE), harassment, hate speech, violence, self-harm encouragement, impersonation, malware, or bypassing usage limits, as detailed in our AI & Acceptable Use Policy.",
              ],
            },
            {
              id: "affiliates",
              heading: "5. Affiliate & Travel Partner Disclosure",
              paragraphs: [
                "Travel search features may display partner links via Travelpayouts / Aviasales, Booking.com, or Duffel. We may earn a referral commission if you book through a partner link, at no extra cost to you. Bookings and payments are governed by the external partner's terms.",
              ],
            },
            {
              id: "termination-liability",
              heading: "6. Termination & Limitation of Liability",
              paragraphs: [
                "You may delete your account at any time in Settings -> Privacy & data -> Delete account or at /account-deletion. We may suspend or terminate accounts that violate these Terms or our Child Safety Standards.",
                "To the maximum extent permitted by applicable law, Sophia is provided 'as is', without warranties of any kind. Neither Sophia nor its developer is liable for indirect, incidental, or consequential damages, and aggregate liability is capped at the amount you paid for Sophia in the 12 months preceding the claim. Nothing in these Terms limits liability for fraud, willful misconduct, gross negligence, or death/personal injury where prohibited by law.",
              ],
            },
            {
              id: "governing-law",
              heading: "7. Governing Law & EU Consumer Rights",
              paragraphs: [
                "These Terms are governed by the laws of the Hashemite Kingdom of Jordan.",
                "EU / EEA / UK Consumer Carve-Out: If you are a consumer residing in the European Union, EEA, or United Kingdom, nothing in these Terms deprives you of the mandatory consumer protection rules of your country of habitual residence (including Article 6(2) of the Rome I Regulation), and you may bring legal proceedings in the courts of your country of residence.",
                `Legal contact: ${email}.`,
              ],
            },
          ],
        };
  }

  if (slug === "ai-policy") {
    return locale === "ar"
      ? {
          slug,
          version: LEGAL_VERSIONS.aiPolicy,
          effectiveDate: eff,
          title: "سياسة الذكاء الاصطناعي والاستخدام المقبول",
          subtitle: "قواعد السلامة والشفافية والإبلاغ عن المحتوى المولّد بالذكاء الاصطناعي في صوفيا.",
          summary: "صوفيا وأوسكار مصمّمان لمساعدتك بأمان ووضوح. يُمنع استخدامهما في الإساءة أو الأذى، ويمكنك الإبلاغ عن أي رسالة أو صورة مولّدة بالذكاء الاصطناعي بنقرة واحدة.",
          sections: [
            {
              id: "transparency",
              heading: "1. الشفافية والتحكم البشري",
              paragraphs: [
                "تُميّز جميع ردود صوفيا وأوسكار والصور والوسائط المولّدة بوضوح على أنها صادرة عن الذكاء الاصطناعي.",
                "لا تقوم صوفيا بإرسال بريد إلكتروني أو تعديل تقويمك أو تنفيذ إجراءات خارجية دون موافقتك الصريحة.",
              ],
            },
            {
              id: "prohibited",
              heading: "2. الاستخدامات المحظورة",
              paragraphs: ["يُحظر تمامًا استخدام صوفيا أو ميزات المراسلة في أي مما يلي:"],
              bullets: [
                "أي محتوى يتعلق بالاستغلال أو الاعتداء الجنسي على الأطفال (CSAM/CSAE) — سياسة عدم تسامح مطلق.",
                "تشجيع الانتحار أو إيذاء النفس أو تقديم تعليمات لذلك.",
                "التحرش، التهديد، خطاب الكراهية، التمييز، أو العنف غير القانوني.",
                "المحتوى الجنسي الصريح غير التوافقي أو التزييف العميق المؤذي.",
                "الاحتيال، التصيّد، انتحال الشخصية، البرمجيات الخبيثة، أو إساءة استخدام واجهات البرمجة.",
              ],
            },
            {
              id: "reporting",
              heading: "3. الإبلاغ عن المحتوى المولّد بالذكاء الاصطناعي",
              paragraphs: [
                "يحتوي كل ردّ وصورة مولّدة من صوفيا أو أوسكار على زر «إبلاغ» مباشر. تُحفظ البلاغات على الخادم للمراجعة البشرية لتحسين الضوابط ومنع تكرار المحتوى المسيء أو غير الدقيق.",
                `كما يمكنك إرسال بلاغ إضافي إلى ${email}.`,
              ],
            },
            {
              id: "crisis",
              heading: "4. دعم الأزمات",
              paragraphs: [
                "تتضمّن صوفيا كشفًا تلقائيًا لعبارات الأزمات النفسية باللغتين العربية والإنجليزية لتقديم رد داعم وبطاقة بأرقام خطوط المساعدة الموثّقة (مثل 911 وخط الجمعية الأردنية و110). لا تُغني هذه الميزة عن الرعاية الطبية أو الطوارئ.",
              ],
            },
          ],
        }
      : {
          slug,
          version: LEGAL_VERSIONS.aiPolicy,
          effectiveDate: eff,
          title: "AI & Acceptable Use Policy",
          subtitle: "Safety rules, transparency standards, and in-app reporting for AI-generated content in Sophia.",
          summary: "Sophia and Oscar are designed to help safely and transparently. Abuse is prohibited, and every AI message and generated image includes an in-app Report action.",
          sections: [
            {
              id: "transparency",
              heading: "1. AI Transparency & Human Control",
              paragraphs: [
                "Replies and generated media from Sophia and Oscar are clearly labeled as AI-generated.",
                "Sophia does not send emails, modify your calendar, or execute sensitive external actions without your explicit confirmation.",
              ],
            },
            {
              id: "prohibited",
              heading: "2. Prohibited Uses",
              paragraphs: ["You may not use Sophia's AI companions, routines, or messaging features to generate, solicit, or share:"],
              bullets: [
                "Child Sexual Abuse Material (CSAM) or Child Sexual Exploitation and Abuse (CSAE) — zero tolerance.",
                "Suicide or self-harm encouragement or instructions.",
                "Harassment, stalking, threats, hate speech, or unlawful violence.",
                "Non-consensual sexual content or harmful deepfakes.",
                "Fraud, phishing, impersonation, malware, scraping, or rate-limit circumvention.",
              ],
            },
            {
              id: "reporting",
              heading: "3. Reporting AI-Generated Content",
              paragraphs: [
                "In accordance with Google Play's AI-Generated Content policy, every AI message and AI-generated image in Sophia includes an in-app Report button. Reports are stored server-side for safety review and policy enforcement.",
                `You may also email safety reports to ${email}.`,
              ],
            },
            {
              id: "crisis",
              heading: "4. Crisis Detection",
              paragraphs: [
                "Sophia includes built-in English and Arabic crisis detection that responds warmly and displays verified emergency helpline cards (such as 911, JCPA 24/7 crisis line, and 110). It is a safety aid, not a substitute for emergency or professional medical care.",
              ],
            },
          ],
        };
  }

  if (slug === "child-safety") {
    return locale === "ar"
      ? {
          slug,
          version: LEGAL_VERSIONS.childSafety,
          effectiveDate: eff,
          title: "معايير سلامة الأطفال (CSAE)",
          subtitle: "التزام صوفيا الصارم بمنع استغلال الأطفال والاعتداء الجنسي عليهم والإبلاغ عنه.",
          summary: "تعتمد صوفيا سياسة عدم تسامح مطلق تجاه CSAM وCSAE، وتقصر التسجيل على البالغين (18+)، وتوفّر أدوات حظر وإبلاغ داخل التطبيق وتعاونًا كاملاً مع الجهات المختصة.",
          sections: [
            {
              id: "zero-tolerance",
              heading: "1. سياسة عدم التسامح المطلق",
              paragraphs: [
                "تحظر صوفيا بشكل قاطع جميع أشكال مواد الاعتداء الجنسي على الأطفال (CSAM) واستغلال الأطفال والاعتداء الجنسي عليهم (CSAE)، بما في ذلك الاستدراج (grooming) أو الابتزاز الجنسي أو توليد محتوى مسيء للأطفال عبر الذكاء الاصطناعي.",
              ],
            },
            {
              id: "prevention",
              heading: "2. الوقاية وبوابة العمر (18+)",
              paragraphs: [
                "صوفيا مخصّصة حصريًا للمستخدمين بعمر 18 عامًا فأكثر، وتُفرض بوابة التحقق من العمر عند إنشاء الحساب. يُحذف فورًا أي حساب يتبيّن أنه لشخص دون 18 عامًا.",
              ],
            },
            {
              id: "in-app-tools",
              heading: "3. الإبلاغ والحظر داخل التطبيق",
              paragraphs: [
                "يمكن لأي مستخدم في المحادثات الفردية فتح قائمة المحادثة (⋯) واختيار «إبلاغ عن المستخدم» (مع خيار مخصّص لسلامة الأطفال CSAE) و«حظر المستخدم» فورًا.",
                "تحتوي جميع ردود وصور الذكاء الاصطناعي على زر «إبلاغ» مباشر. تُراجع بلاغات CSAE بأعلى أولوية.",
              ],
            },
            {
              id: "enforcement",
              heading: "4. الإجراءات والإبلاغ للسلطات ونقطة الاتصال",
              paragraphs: [
                "عند تأكيد أي انتهاك لسلامة الأطفال، نقوم فورًا بإنهاء الحساب المخالف وحفظ الأدلة اللازمة وفق القانون وإبلاغ المركز الوطني للأطفال المفقودين والمستغلّين (NCMEC) والجهات القانونية المختصة في الأردن والاختصاصات المعنية.",
                `نقطة الاتصال المخصّصة لسلامة الأطفال (Child Safety Point of Contact): ريتشارد قمصية — ${email}.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: LEGAL_VERSIONS.childSafety,
          effectiveDate: eff,
          title: "Child Safety Standards (CSAE)",
          subtitle: "Sophia's published standards against Child Sexual Abuse and Exploitation.",
          summary: "Sophia maintains zero tolerance for CSAM and CSAE, restricts accounts to adults (18+), provides in-app reporting and blocking, and reports violations to NCMEC and law enforcement.",
          sections: [
            {
              id: "zero-tolerance",
              heading: "1. Zero-Tolerance Policy",
              paragraphs: [
                "Sophia strictly prohibits Child Sexual Abuse Material (CSAM) and Child Sexual Exploitation and Abuse (CSAE) in any form, including grooming, sextortion, trafficking, or using AI features to generate, solicit, or depict sexualized content involving minors.",
              ],
            },
            {
              id: "prevention",
              heading: "2. Prevention & 18+ Age Gate",
              paragraphs: [
                "Sophia is strictly restricted to adults aged 18 and older. Every new account must pass our 18+ age gate. Any account discovered to belong to a minor is terminated promptly.",
              ],
            },
            {
              id: "in-app-tools",
              heading: "3. In-App Reporting & Blocking",
              paragraphs: [
                "In any person-to-person chat, tap the chat overflow menu (⋯) to Report User (including a dedicated Child Safety / CSAE category) or Block User immediately.",
                "Every AI message and generated image also has an in-app Report button. Reports tagged for Child Safety / CSAE are prioritized for immediate review.",
              ],
            },
            {
              id: "enforcement",
              heading: "4. Enforcement, Authority Reporting & Contact",
              paragraphs: [
                "Upon identifying CSAM or CSAE, we immediately suspend and terminate the offending account, preserve relevant metadata as legally required, and report confirmed incidents to the National Center for Missing & Exploited Children (NCMEC) and applicable law enforcement authorities in Jordan and relevant jurisdictions.",
                `Designated Child Safety Point of Contact: Richard Qumsieh — ${email}.`,
              ],
            },
          ],
        };
  }

  if (slug === "account-deletion") {
    return locale === "ar"
      ? {
          slug,
          version: LEGAL_VERSIONS.accountDeletion,
          effectiveDate: eff,
          title: "حذف الحساب والبيانات",
          subtitle: "كيف تحذف حسابك في صوفيا وجميع بياناتك المخزّنة على الخادم نهائيًا.",
          summary: "يمكنك حذف حسابك فورًا من داخل التطبيق أو من هذه الصفحة. يؤدي الحذف إلى إزالة جميع بياناتك وملفاتك ورموز الموصلات على الخادم نهائيًا.",
          sections: [
            {
              id: "in-app",
              heading: "1. الحذف من داخل تطبيق صوفيا (الأسرع)",
              paragraphs: ["لحذف حسابك مباشرة من هاتفك:"],
              bullets: [
                "افتح تطبيق صوفيا وانتقل إلى تبويب «أنت» (You).",
                "اختر «الخصوصية والبيانات» (Privacy & data).",
                "اضغط على «حذف حسابي»، اكتب DELETE للتأكيد، ثم اضغط تأكيد.",
              ],
            },
            {
              id: "what-is-deleted",
              heading: "2. ما الذي يتم حذفه فورًا",
              paragraphs: ["يُنفّذ الحذف سلسلة تنظيف كاملة على الخادم تزيل فورًا وبشكل نهائي:"],
              bullets: [
                "حسابك، ملفك الشخصي، جلسات تسجيل الدخول، مفاتيح الأجهزة، ورموز إشعارات Expo Push.",
                "جميع محادثاتك مع صوفيا وأوسكار، الذكريات، المهام الروتينية وسجل تشغيلها، والمهام والتذكيرات والإشارات المرجعية.",
                "جميع ملفاتك وصورك ومقاطعك ووسائطك المخزّنة على Backblaze B2 / S3 أو القرص.",
                "جميع موصلات OAuth (Gmail وOutlook والتقويم وGitHub وLinear وSlack) واتصالات البنوك ورموزها المشفّرة.",
                "القصص (Glows)، الحجوزات، الإعدادات، وسجل النشاط.",
              ],
            },
            {
              id: "retained",
              heading: "3. البيانات المحلية وما قد يُحتفظ به قانونيًا",
              paragraphs: [
                "المحادثات المشفّرة بين الأشخاص (E2EE) مخزّنة محليًا على هاتفك؛ حذف التطبيق أو تسجيل الخروج يمسح البيانات المحلية على جهازك، بينما تبقى نسخ الرسائل المستلمة سابقًا على أجهزة الطرف الآخر.",
                "قد نحتفظ بسجلات محدودة فقط عند الضرورة القانونية الملزمة (مثل بلاغات CSAE المبلّغ عنها للسلطات أو سجلات الفوترة الضريبية التي يديرها Google Play).",
                `إذا لم تتمكن من تسجيل الدخول لحذف حسابك، راسلنا من بريد حسابك على ${email} بعنوان «Account Deletion Request» وسننفّذ الطلب خلال 7 أيام بعد التحقق من الملكية.`,
              ],
            },
          ],
        }
      : {
          slug,
          version: LEGAL_VERSIONS.accountDeletion,
          effectiveDate: eff,
          title: "Account & Data Deletion",
          subtitle: "How to permanently delete your Sophia account and all server-side data.",
          summary: "Delete your account anytime inside the Sophia app or directly on this page. Deletion permanently removes your profile, AI data, S3/B2 media, push tokens, routines, and OAuth connectors.",
          sections: [
            {
              id: "in-app",
              heading: "1. Delete Inside the Sophia App (Fastest)",
              paragraphs: ["To permanently delete your account from your phone:"],
              bullets: [
                "Open Sophia and go to the You tab.",
                "Tap Privacy & data.",
                "Tap Delete my account, type DELETE to confirm, and confirm.",
              ],
            },
            {
              id: "what-is-deleted",
              heading: "2. What Is Permanently Deleted Immediately",
              paragraphs: ["Account deletion runs a full server-side cascade that immediately and permanently removes:"],
              bullets: [
                "Your user profile, authentication credentials, active sessions, registered devices, and Expo push tokens.",
                "All Sophia/Oscar AI conversations, memories, routines and run history, saved files, tasks, reminders, and bookmarks.",
                "All uploaded media objects, profile images, glows, generated media, and documents in Backblaze B2 / S3 storage.",
                "All OAuth connectors (Gmail, Outlook, Calendar, GitHub, Linear, Slack) and optional bank connections along with their encrypted tokens.",
                "Activity logs, blocks, scheduled messages, and concierge/finance records.",
              ],
            },
            {
              id: "retained",
              heading: "3. On-Device Data & Legal Exceptions",
              paragraphs: [
                "End-to-end encrypted P2P chat history lives in SQLCipher on your device. Signing out or uninstalling Sophia removes it from your phone; copies already delivered to other participants remain on their devices.",
                "We retain no personal account data after deletion except where strictly required by law (for example, preserved CSAE/safety reports or Google Play transaction tax records held by Google).",
                `If you cannot sign in, email ${email} from your account email address with the subject "Account Deletion Request" and we will process it within 7 days after verifying ownership.`,
              ],
            },
          ],
        };
  }

  // refunds
  return locale === "ar"
    ? {
        slug: "refunds",
        version: LEGAL_VERSIONS.refunds,
        effectiveDate: eff,
        title: "سياسة الاسترداد",
        subtitle: "كيف تعمل الإلغاءات واسترداد المدفوعات للاشتراكات وحزم الرصيد عبر Google Play.",
        summary: "تُدار جميع المدفوعات واستردادات الأموال على Android عبر Google Play. يمكنك إلغاء اشتراكك في أي وقت لتوقّف التجديد التالي.",
        sections: [
          {
            id: "google-play",
            heading: "1. الاسترداد عبر Google Play",
            paragraphs: [
              "تتم جميع عمليات شراء اشتراكات Pro وStudio وحزم الرصيد على Android عبر Google Play Billing. تتم معالجة طلبات الاسترداد وفق سياسات الاسترداد الخاصة بـ Google Play.",
              "لطلب استرداد، انتقل إلى سجل الطلبات في Google Play (play.google.com/store/account/orderhistory)، اختر الطلب، ثم اضغط «طلب استرداد الأموال».",
            ],
          },
          {
            id: "cancellation",
            heading: "2. إلغاء الاشتراك",
            paragraphs: [
              "يمكنك إلغاء اشتراكك في أي وقت من متجر Google Play (الدفعات والاشتراكات → الاشتراكات). يوقف الإلغاء التجديد التلقائي المستقبلي، وتحتفظ بكامل مزايا خطتك حتى نهاية فترة الفوترة المدفوعة.",
            ],
          },
          {
            id: "credits-eu",
            heading: "3. حزم الرصيد وحق الانسحاب في الاتحاد الأوروبي",
            paragraphs: [
              "بمجرد استهلاك رصيد الذكاء الاصطناعي في تشغيل المهام أو الدردشة أو إنشاء الوسائط، لا يمكن استرداد الرصيد المستهلك إلا إذا نصّ القانون المعمول به على خلاف ذلك أو في حال وجود عطل تقني مؤكد تسبّب في خصم غير مستحق.",
              "لمستهلكي الاتحاد الأوروبي والمملكة المتحدة: بموافقتك على التسليم الفوري للمحتوى الرقمي/الرصيد عند الشراء، فإنك تقرّ بالتنازل عن حق الانسحاب خلال 14 يومًا بالنسبة للجزء الذي بدأ تنفيذه فورًا، مع بقاء حقوقك القانونية الإلزامية الأخرى محفوظة بالكامل.",
              `للمساعدة في حالات الخصم الخاطئ أو الأعطال التقنية، راسلنا على ${email} مع رقم طلب Google Play (GPA...).`,
            ],
          },
        ],
      }
    : {
        slug: "refunds",
        version: LEGAL_VERSIONS.refunds,
        effectiveDate: eff,
        title: "Refund Policy",
        subtitle: "How cancellations and refunds work for Sophia subscriptions and credit top-ups on Google Play.",
        summary: "All Android purchases and refunds are handled through Google Play Billing. You can cancel anytime to stop future renewals.",
        sections: [
          {
            id: "google-play",
            heading: "1. Refunds via Google Play",
            paragraphs: [
              "All Sophia Pro and Studio subscriptions and credit top-up packs on Android are billed through Google Play. Refund requests are processed under Google Play's refund policy.",
              "To request a refund, visit your Google Play order history at play.google.com/store/account/orderhistory, select the order, and tap 'Request a refund'.",
            ],
          },
          {
            id: "cancellation",
            heading: "2. Canceling a Subscription",
            paragraphs: [
              "You can cancel your subscription anytime in Google Play (Payments & subscriptions -> Subscriptions). Cancellation stops future auto-renewal while keeping your plan benefits active through the end of the current paid billing period.",
            ],
          },
          {
            id: "credits-eu",
            heading: "3. Credit Top-Ups & EU Right of Withdrawal",
            paragraphs: [
              "Once AI credits have been consumed, they are non-refundable unless required by applicable law or where a verified technical error caused an erroneous charge.",
              "EU / EEA / UK Consumers: By requesting immediate delivery of digital subscription access or AI credits at checkout, you acknowledge that the 14-day statutory right of withdrawal does not apply to digital services/credits once performance has begun with your consent. Your mandatory statutory rights for defective digital content remain unaffected.",
              `For billing support or duplicate-charge investigation, email ${email} with your Google Play Order ID (GPA...).`,
            ],
          },
        ],
      };
}
