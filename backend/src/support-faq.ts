/** Help center FAQ. Keep identical to mobile/src/support-faq.ts (a test checks this). */
/**
 * Help center FAQ, versioned data. Edit the entries below; bump FAQ_VERSION when answers change.
 * Used by the server. The app bundles an identical copy in mobile/src/support-faq.ts;
 * edit both and the test checks they match. AI draft replies are grounded in it. Keep answers factual: only describe what the app does.
 *
 * Placeholders: {email} is replaced with SUPPORT_EMAIL.
 */

export const FAQ_VERSION = 2;

/** Public support email shown as the fallback contact. Tickets still go through the in-app form. */
export const SUPPORT_EMAIL = "sophia.app.team@gmail.com";

export const SUPPORT_CATEGORIES = [
  "account",
  "billing",
  "creation",
  "voice",
  "translation",
  "routines",
  "daily_you",
  "privacy",
  "safety",
  "updates",
  "other",
] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export type FaqCategoryId = Exclude<SupportCategory, "other">;

export type FaqText = { en: string; ar: string };

export type FaqCategory = {
  id: FaqCategoryId;
  icon: string;
  title: FaqText;
};

export type FaqEntry = {
  id: string;
  category: FaqCategoryId;
  question: FaqText;
  answer: FaqText;
};

export const FAQ_CATEGORIES: readonly FaqCategory[] = [
  { id: "account", icon: "person-circle-outline", title: { en: "Account & login", ar: "الحساب وتسجيل الدخول" } },
  { id: "billing", icon: "card-outline", title: { en: "Credits & plans", ar: "الرصيد والخطط" } },
  { id: "creation", icon: "musical-notes-outline", title: { en: "Songs, Studio & video", ar: "الأغاني والاستوديو والفيديو" } },
  { id: "voice", icon: "headset-outline", title: { en: "Voice & hands-free", ar: "الصوت والتحدث دون لمس" } },
  { id: "translation", icon: "language-outline", title: { en: "Translation", ar: "الترجمة" } },
  { id: "routines", icon: "repeat-outline", title: { en: "Routines", ar: "الروتين والمواعيد" } },
  { id: "daily_you", icon: "sunny-outline", title: { en: "Daily You", ar: "يومك اليومي" } },
  { id: "privacy", icon: "shield-checkmark-outline", title: { en: "Privacy & data deletion", ar: "الخصوصية وحذف البيانات" } },
  { id: "safety", icon: "alert-circle-outline", title: { en: "Safety & reporting", ar: "الأمان والإبلاغ" } },
  { id: "updates", icon: "cloud-download-outline", title: { en: "App updates", ar: "تحديثات التطبيق" } },
];

export const FAQ_ENTRIES: readonly FaqEntry[] = [
  {
    id: "account-signin",
    category: "account",
    question: { en: "How do I sign in?", ar: "كيف أسجّل الدخول؟" },
    answer: {
      en: "Sign in with your username or email and your password, or use Continue with Google if you created your account with Google. If two-step verification is on, you'll also enter the code from your authenticator app.",
      ar: "سجّل الدخول باسم المستخدم أو البريد الإلكتروني وكلمة المرور، أو استخدم «المتابعة باستخدام Google» إذا أنشأت حسابك عبر Google. إذا كان التحقق بخطوتين مفعّلًا، فستُدخل أيضًا الرمز من تطبيق المصادقة.",
    },
  },
  {
    id: "account-forgot",
    category: "account",
    question: { en: "I forgot my password. What can I do?", ar: "نسيت كلمة المرور. ماذا أفعل؟" },
    answer: {
      en: "On the sign-in screen, tap Forgot password? and follow the steps. If your account has a verified email, we'll send you a 6-digit code. If you use two-step verification or need to recover your account another way, the screen tells you when to use your authenticator code or a recovery code. Keep your recovery codes somewhere safe; you can create new ones from your account security settings.",
      ar: "في شاشة تسجيل الدخول، اضغط «نسيت كلمة المرور؟» واتبع الخطوات. إذا كان لحسابك بريد إلكتروني مؤكَّد، فسنرسل إليك رمزًا من 6 أرقام. وإذا كنت تستخدم التحقق بخطوتين أو تحتاج إلى استعادة حسابك بطريقة أخرى، فستوضح لك الشاشة متى تستخدم رمز تطبيق المصادقة أو رمز الاسترداد. احتفظ برموز الاسترداد في مكان آمن، ويمكنك إنشاء رموز جديدة من إعدادات أمان الحساب.",
    },
  },
  {
    id: "account-language",
    category: "account",
    question: { en: "How do I switch between English and Arabic?", ar: "كيف أبدّل بين العربية والإنجليزية؟" },
    answer: {
      en: "Open You, then Language, and choose English or العربية. Sophia restarts so the text and layout direction change together. In Arabic the layout is right-to-left.",
      ar: "افتح «أنت»، ثم «اللغة»، واختر العربية أو English. يُعاد تشغيل Sophia ليتغيّر النص واتجاه التخطيط معًا. في العربية يكون التخطيط من اليمين إلى اليسار.",
    },
  },
  {
    id: "billing-credits",
    category: "billing",
    question: { en: "What are credits and where do I see them?", ar: "ما هو الرصيد وأين أراه؟" },
    answer: {
      en: "Credits are what AI work such as long videos uses. Open You, then Usage, to see your Usage & Credits card: your plan (Free, Pro or Studio), the credits available, and any credits reserved by work still in progress. Credits are reserved up front so videos and long replies always finish, and only what was actually used is kept.",
      ar: "الرصيد هو ما يستخدمه عمل الذكاء الاصطناعي مثل الفيديوهات الطويلة. افتح «أنت» ثم «الاستخدام» لترى بطاقة «الاستهلاك والرصيد»: خطتك (مجاني أو Pro أو Studio)، والرصيد المتاح، وأي رصيد محجوز لعمل قيد التنفيذ. يُحجز الرصيد مسبقًا حتى تكتمل الفيديوهات والردود الطويلة دائمًا، ولا يُحتسب إلا ما استُخدم فعلًا.",
    },
  },
  {
    id: "billing-failed",
    category: "billing",
    question: { en: "A song, image or video failed to generate. Was I charged?", ar: "فشل إنشاء أغنية أو صورة أو فيديو. هل تم خصم الرصيد؟" },
    answer: {
      en: "No. A generation that fails or is canceled charges nothing: any credits reserved for it are returned to your balance. If your balance looks wrong after a failure, send us a ticket with a screenshot of You, then Usage.",
      ar: "لا. الإنشاء الذي يفشل أو يُلغى لا يخصم شيئًا: يُعاد أي رصيد محجوز له إلى رصيدك. إذا بدا رصيدك غير صحيح بعد فشل، أرسل لنا تذكرة مع لقطة شاشة من «أنت» ثم «الاستخدام».",
    },
  },
  {
    id: "billing-plans",
    category: "billing",
    question: { en: "How do paid plans and payments work?", ar: "كيف تعمل الخطط المدفوعة والدفع؟" },
    answer: {
      en: "When paid plans are available in the app, payment goes through Google Play Billing, so Google handles the payment. Prices are shown in your local currency before you confirm. Sophia never asks for your card details.",
      ar: "عندما تتوفر الخطط المدفوعة في التطبيق، يتم الدفع عبر Google Play Billing، أي أن Google تتولى عملية الدفع. تظهر الأسعار بعملتك المحلية قبل التأكيد. لا تطلب Sophia بيانات بطاقتك أبدًا.",
    },
  },
  {
    id: "billing-cancel",
    category: "billing",
    question: { en: "How do I cancel a subscription?", ar: "كيف ألغي اشتراكًا؟" },
    answer: {
      en: "Open the Google Play Store, tap your profile picture, then Payments & subscriptions, then Subscriptions, choose Sophia and tap Cancel. You keep the plan until the end of the period you paid for. Refunds for Google Play purchases follow Google Play's refund policy.",
      ar: "افتح متجر Google Play، واضغط على صورة ملفك الشخصي، ثم «المدفوعات والاشتراكات»، ثم «الاشتراكات»، واختر Sophia واضغط «إلغاء الاشتراك». تحتفظ بالخطة حتى نهاية الفترة المدفوعة. تخضع المبالغ المستردة لمشتريات Google Play لسياسة الاسترداد في Google Play.",
    },
  },
  {
    id: "creation-music",
    category: "creation",
    question: { en: "How do I make a song or music?", ar: "كيف أصنع أغنية أو موسيقى؟" },
    answer: {
      en: "Ask Sophia or Oscar in chat, for example: “Make a calm piano and strings piece for a rainy evening.” Describe the mood, instruments or topic. You can ask to change the mood or instruments afterwards. What Sophia makes for you is kept in You, then My files.",
      ar: "اطلب من Sophia أو Oscar في المحادثة، مثلًا: «اصنع مقطوعة هادئة بالبيانو والوتريات لأمسية ماطرة». صِف المزاج أو الآلات أو الموضوع. يمكنك طلب تغيير المزاج أو الآلات لاحقًا. ما تصنعه Sophia لك يُحفظ في «أنت» ثم «ملفاتي».",
    },
  },
  {
    id: "creation-files",
    category: "creation",
    question: { en: "Where are the images, videos and documents Sophia made for me?", ar: "أين الصور والفيديوهات والمستندات التي صنعتها Sophia لي؟" },
    answer: {
      en: "Open You, then My files. It keeps every presentation, document, image, video and song Sophia or Oscar made for you.",
      ar: "افتح «أنت» ثم «ملفاتي». تحتفظ بكل عرض تقديمي ومستند وصورة وفيديو وأغنية صنعتها Sophia أو Oscar لك.",
    },
  },
  {
    id: "creation-video",
    category: "creation",
    question: { en: "Why is my video taking a while?", ar: "لماذا يستغرق الفيديو وقتًا؟" },
    answer: {
      en: "Longer videos render in the background in several stages: queued, planning scenes, rendering each scene, stitching them together and saving. You can leave the screen and come back. The Free plan makes videos up to 10 seconds; Pro and Studio allow longer videos. If a render fails, reserved credits are returned.",
      ar: "تُجهَّز الفيديوهات الأطول في الخلفية على عدة مراحل: في الانتظار، ثم تخطيط المشاهد، ثم تجهيز كل مشهد، ثم دمجها وحفظها. يمكنك مغادرة الشاشة والعودة لاحقًا. تتيح الخطة المجانية فيديوهات حتى 10 ثوانٍ، وتتيح Pro وStudio فيديوهات أطول. إذا فشل التجهيز يُعاد الرصيد المحجوز.",
    },
  },
  {
    id: "creation-studio",
    category: "creation",
    question: { en: "What is the Studio tab?", ar: "ما هو تبويب الاستوديو؟" },
    answer: {
      en: "Studio is where Sophia builds small apps and screens from your description, such as a planner or a tracker. Describe what you want, review it, and save it. You can also open Living Studio from You.",
      ar: "الاستوديو هو المكان الذي تبني فيه Sophia تطبيقات وشاشات صغيرة من وصفك، مثل مخطط أو أداة تتبّع. صِف ما تريد، وراجعه، ثم احفظه. يمكنك أيضًا فتح «استوديو الحياة» من «أنت».",
    },
  },
  {
    id: "creation-cloud",
    category: "creation",
    question: { en: "Sophia only gives simple reactions and doesn't really answer.", ar: "ترد Sophia بردود بسيطة فقط ولا تجيب فعليًا." },
    answer: {
      en: "Cloud Sophia is probably off. When it is off, replies stay simple reactions. Turn on Cloud Sophia in your chat with Sophia to get real AI answers, songs, images and videos.",
      ar: "على الأرجح أن Sophia السحابية متوقفة. عندما تكون متوقفة تبقى الردود مجرد تفاعلات بسيطة. فعّل Sophia السحابية في محادثتك مع Sophia للحصول على إجابات حقيقية من الذكاء الاصطناعي وأغانٍ وصور وفيديوهات.",
    },
  },
  {
    id: "voice-handsfree",
    category: "voice",
    question: { en: "How does hands-free voice conversation work?", ar: "كيف تعمل المحادثة الصوتية دون لمس؟" },
    answer: {
      en: "In your chat with Sophia or Oscar, tap the headphones button in the message box. Sophia listens, notices when you stop speaking, answers out loud, and listens again. Tap the headphones button again, or Stop, to end it. Allow microphone access when asked.",
      ar: "في محادثتك مع Sophia أو Oscar، اضغط زر سماعات الرأس في مربع الرسالة. تستمع Sophia، وتلاحظ متى تتوقف عن الكلام، وتجيب بصوت مسموع، ثم تستمع مرة أخرى. اضغط زر سماعات الرأس مرة أخرى أو «إيقاف» للإنهاء. اسمح بالوصول إلى الميكروفون عند الطلب.",
    },
  },
  {
    id: "voice-interrupt",
    category: "voice",
    question: { en: "Can I interrupt Sophia while she is speaking?", ar: "هل يمكنني مقاطعة Sophia أثناء حديثها؟" },
    answer: {
      en: "Yes. While Sophia or Oscar is speaking in hands-free mode, tap the voice bar to interrupt and start speaking.",
      ar: "نعم. أثناء حديث Sophia أو Oscar في وضع التحدث دون لمس، اضغط على شريط الصوت للمقاطعة وابدأ الكلام.",
    },
  },
  {
    id: "voice-problems",
    category: "voice",
    question: { en: "Hands-free isn't hearing me. What should I check?", ar: "وضع التحدث دون لمس لا يسمعني. ماذا أتحقق منه؟" },
    answer: {
      en: "Check that Sophia has microphone permission in your phone settings, that you are online (voice pauses while offline), and that no other app is using the microphone. If it still fails, send us a ticket and tell us your phone model.",
      ar: "تحقق من أن Sophia لديها إذن الميكروفون في إعدادات هاتفك، ومن أنك متصل بالإنترنت (يتوقف الصوت مؤقتًا دون اتصال)، ومن عدم استخدام تطبيق آخر للميكروفون. إذا استمرت المشكلة، أرسل لنا تذكرة واذكر طراز هاتفك.",
    },
  },
  {
    id: "translation-auto",
    category: "translation",
    question: { en: "How do I translate chat messages?", ar: "كيف أترجم رسائل المحادثة؟" },
    answer: {
      en: "Open You, then Auto-translate chats. Incoming messages are detected and translated on your phone with Google ML Kit, and nothing leaves your phone in automatic mode. The first time a language is used, its language pack is downloaded. You can also set auto-translate for one chat only.",
      ar: "افتح «أنت» ثم «الترجمة التلقائية للمحادثات». يتم اكتشاف الرسائل الواردة وترجمتها على هاتفك باستخدام Google ML Kit، ولا يغادر هاتفك شيء في الوضع التلقائي. عند استخدام لغة لأول مرة يتم تنزيل حزمة اللغة الخاصة بها. يمكنك أيضًا ضبط الترجمة التلقائية لمحادثة واحدة فقط.",
    },
  },
  {
    id: "translation-better",
    category: "translation",
    question: { en: "What is Better translation?", ar: "ما هي «ترجمة أفضل»؟" },
    answer: {
      en: "Under a translated message, Better translation asks Sophia to polish that translation. It asks you to confirm first, because it uses your AI usage, and it sends only that one message to Sophia. The result is marked Polished by Sophia.",
      ar: "تحت الرسالة المترجمة، تطلب «ترجمة أفضل» من Sophia تحسين تلك الترجمة. تطلب منك التأكيد أولًا لأنها تستخدم من استهلاك الذكاء الاصطناعي، وترسل تلك الرسالة وحدها إلى Sophia. تظهر النتيجة بعلامة «صياغة صوفيا».",
    },
  },
  {
    id: "routines-what",
    category: "routines",
    question: { en: "What are routines?", ar: "ما هو الروتين؟" },
    answer: {
      en: "Routines are scheduled tasks and watches, for example “Every Sunday at 9 AM, plan my week” or a price-drop watch. Results arrive in chat and as push notifications. Open Routines from the tools in your chat with Sophia, describe the routine in your own words, and tap Add routine. You can have up to 10 routines.",
      ar: "الروتين مهام مجدولة وعمليات مراقبة، مثل «كل أحد الساعة 9 صباحًا، خطّط لأسبوعي» أو مراقبة انخفاض سعر. تصلك النتائج في المحادثة وكإشعارات. افتح «الروتين» من الأدوات في محادثتك مع Sophia، وصِف الروتين بكلماتك، ثم اضغط «إضافة روتين». يمكنك إنشاء حتى 10 روتينات.",
    },
  },
  {
    id: "routines-manage",
    category: "routines",
    question: { en: "How do I pause, test or delete a routine?", ar: "كيف أوقف روتينًا مؤقتًا أو أجرّبه أو أحذفه؟" },
    answer: {
      en: "In Routines, each routine can be paused, resumed, edited, run now to test it, or deleted. History shows recent runs and whether each one succeeded, failed, was skipped or needs your approval. When a routine needs your approval before acting, it waits under Needs your approval until you approve or decline.",
      ar: "في «الروتين»، يمكن إيقاف كل روتين مؤقتًا أو استئنافه أو تعديله أو تشغيله الآن لتجربته أو حذفه. يعرض السجل عمليات التشغيل الأخيرة وما إذا نجحت أو فشلت أو تم تخطيها أو تحتاج إلى موافقتك. عندما يحتاج الروتين إلى موافقتك قبل التنفيذ، ينتظر ضمن «بحاجة إلى موافقتك» حتى توافق أو ترفض.",
    },
  },
  {
    id: "daily-you-what",
    category: "daily_you",
    question: { en: "What is Daily You?", ar: "ما هو «يومك اليومي»؟" },
    answer: {
      en: "Daily You is one lesson each day for work, family, faith and life, with a short practice. Open it from You, then Daily You. Earlier lessons gather under past days, and you can save a lesson to My files.",
      ar: "«يومك اليومي» درس واحد كل يوم للعمل والعائلة والإيمان والحياة، مع تدريب قصير. افتحه من «أنت» ثم «يومك اليومي». تتجمع الدروس السابقة ضمن الأيام الماضية، ويمكنك حفظ درس في «ملفاتي».",
    },
  },
  {
    id: "daily-you-missing",
    category: "daily_you",
    question: { en: "Today's lesson isn't showing.", ar: "لا يظهر درس اليوم." },
    answer: {
      en: "If you see that today's lesson isn't ready yet, tap Try again in a moment. Lessons are prepared in the language of the app. If it keeps failing, send us a ticket.",
      ar: "إذا ظهرت رسالة بأن درس اليوم ليس جاهزًا بعد، فاضغط «حاول مرة أخرى» بعد لحظات. تُعدّ الدروس بلغة التطبيق. إذا استمر الفشل، أرسل لنا تذكرة.",
    },
  },
  {
    id: "privacy-e2ee",
    category: "privacy",
    question: { en: "Are my chats private?", ar: "هل محادثاتي خاصة؟" },
    answer: {
      en: "Private conversations are end-to-end encrypted. Messages are encrypted on your device before they leave it, and only you and the people in the conversation can read them. The server routes encrypted envelopes.",
      ar: "المحادثات الخاصة مشفّرة تشفيرًا تامًا بين الطرفين. تُشفَّر الرسائل على جهازك قبل أن تغادره، ولا يمكن قراءتها إلا لك وللأشخاص في المحادثة. يقوم الخادم بتوجيه الرسائل المشفّرة فقط.",
    },
  },
  {
    id: "privacy-memory",
    category: "privacy",
    question: { en: "How do I delete what Sophia remembers about me?", ar: "كيف أحذف ما تتذكره Sophia عني؟" },
    answer: {
      en: "Open You, then What Sophia knows. You can delete individual facts or delete everything Sophia remembers.",
      ar: "افتح «أنت» ثم «ما تعرفه صوفيا». يمكنك حذف حقائق بعينها أو حذف كل ما تتذكره Sophia.",
    },
  },
  {
    id: "privacy-delete",
    category: "privacy",
    question: { en: "How do I export my data or delete my account?", ar: "كيف أصدّر بياناتي أو أحذف حسابي؟" },
    answer: {
      en: "Open You, then Privacy & data. Tap Export my data to download a copy of your account data (including your profile, Sophia chats, memories, and support tickets), or tap Delete my account to permanently erase your account, media, and server data right away. You can also request deletion at sophia.apps.grok.bot/account-deletion or by emailing {email}.",
      ar: "افتح «أنت» ثم «الخصوصية والبيانات». اضغط «تصدير بياناتي» لتنزيل نسخة من بيانات حسابك (بما في ذلك ملفك الشخصي ومحادثات Sophia وذكرياتها وتذاكر الدعم)، أو اضغط «حذف حسابي» لمسح حسابك ووسائطك وبياناتك على الخادم نهائيًا على الفور. يمكنك أيضًا طلب الحذف عبر sophia.apps.grok.bot/account-deletion أو بمراسلة {email}.",
    },
  },
  {
    id: "safety-block",
    category: "safety",
    question: { en: "How do I block someone?", ar: "كيف أحظر شخصًا؟" },
    answer: {
      en: "Open the person's profile card or the chat info and use Block. You can unblock them from the same place.",
      ar: "افتح بطاقة الملف الشخصي للشخص أو معلومات المحادثة واستخدم «حظر». يمكنك إلغاء الحظر من المكان نفسه.",
    },
  },
  {
    id: "safety-report",
    category: "safety",
    question: { en: "How do I report harmful content or behavior?", ar: "كيف أبلّغ عن محتوى أو سلوك مؤذٍ؟" },
    answer: {
      en: "Send a ticket from Help & support and choose Safety & reporting. Tell us what happened and, if you can, attach a screenshot. Please don't include passwords or recovery codes.",
      ar: "أرسل تذكرة من «المساعدة والدعم» واختر «الأمان والإبلاغ». أخبرنا بما حدث، وأرفق لقطة شاشة إن أمكن. يرجى عدم تضمين كلمات المرور أو رموز الاسترداد.",
    },
  },
  {
    id: "safety-crisis",
    category: "safety",
    question: { en: "I or someone I know is in crisis.", ar: "أنا أو شخص أعرفه في أزمة." },
    answer: {
      en: "Sophia support is not an emergency service and replies within 72 hours. If you or someone else is in immediate danger, contact local emergency services now. When Sophia notices a crisis in chat, she shows a support card with ways to get help right away.",
      ar: "دعم Sophia ليس خدمة طوارئ ويرد خلال 72 ساعة. إذا كنت أنت أو غيرك في خطر مباشر، فاتصل بخدمات الطوارئ المحلية الآن. عندما تلاحظ Sophia أزمة في المحادثة، تعرض بطاقة دعم فيها طرق للحصول على المساعدة فورًا.",
    },
  },
  {
    id: "updates-check",
    category: "updates",
    question: { en: "How do I update Sophia?", ar: "كيف أحدّث Sophia؟" },
    answer: {
      en: "Open You, then Check for updates. If a newer version is available, Sophia shows what's new and an Update button. Your current version is shown at the bottom of You.",
      ar: "افتح «أنت» ثم «التحقّق من التحديثات». إذا توفر إصدار أحدث، تعرض Sophia ما الجديد وزر التحديث. يظهر إصدارك الحالي أسفل صفحة «أنت».",
    },
  },
  {
    id: "updates-required",
    category: "updates",
    question: { en: "The app says I must update.", ar: "يقول التطبيق إنه يجب التحديث." },
    answer: {
      en: "Some older versions are no longer supported so chatting stays secure. Tap Update now and install the latest version, then open Sophia again.",
      ar: "بعض الإصدارات القديمة لم تعد مدعومة حتى تبقى المحادثات آمنة. اضغط «حدّث الآن» وثبّت أحدث إصدار، ثم افتح Sophia مرة أخرى.",
    },
  },
];

export function isSupportCategory(value: unknown): value is SupportCategory {
  return typeof value === "string" && (SUPPORT_CATEGORIES as readonly string[]).includes(value);
}

export function faqForLanguage(language: "en" | "ar") {
  const fill = (text: string) => text.replace(/\{email\}/g, SUPPORT_EMAIL);
  return {
    version: FAQ_VERSION,
    supportEmail: SUPPORT_EMAIL,
    categories: FAQ_CATEGORIES.map((category) => ({ id: category.id, icon: category.icon, title: category.title[language] })),
    entries: FAQ_ENTRIES.map((entry) => ({
      id: entry.id,
      category: entry.category,
      question: entry.question[language],
      answer: fill(entry.answer[language]),
    })),
  };
}
