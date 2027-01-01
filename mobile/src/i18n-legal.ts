import { appLocale } from "./i18n";

const EN = {
  // Entry & Screen
  entryTitle: "Privacy & data",
  entryMeta: "Policies, data export, AI consent & delete account",
  screenTitle: "Privacy & data",
  policiesHeading: "Policies & standards",
  openOnWeb: "Open on web",
  close: "Close",
  versionLabel: "Version",
  effectiveLabel: "Effective",

  // Cloud AI Consent
  aiConsentHeading: "Cloud AI processing",
  aiConsentTitle: "Allow Cloud Sophia & Oscar",
  aiConsentBody:
    "Send your prompts to cloud AI only when you chat with Sophia/Oscar, run a routine, or request a brief or better translation. P2P chats stay end-to-end encrypted on your phone.",
  aiConsentOn: "Enabled",
  aiConsentOff: "Paused",
  aiConsentUpdated: "Cloud AI preference updated.",
  memoryTitle: "Let Sophia remember things about me",
  memoryBody: "When on, Sophia saves short notes from your chats to personalize replies. Turn off to stop saving and using them. Notes already saved stay until you delete them.",
  memoryUpdated: "Memory preference updated.",

  // Data Export
  exportHeading: "Your data (GDPR)",
  exportServerTitle: "Download my server data",
  exportServerBody:
    "Export your profile, consents, AI chats, routines, saved file metadata, and activity as JSON.",
  exportLocalTitle: "Export local encrypted chats",
  exportLocalBody:
    "P2P chats are end-to-end encrypted in SQLCipher on this phone, so the server cannot export them. Export your decrypted local messages here.",
  exportDone: "Export ready to save or share.",
  exportEmptyLocal: "No local encrypted messages found (or vault is locked).",
  exportFailed: "Could not export data right now.",

  // Delete Account
  dangerHeading: "Account deletion",
  deleteTitle: "Delete my account",
  deleteBody:
    "Permanently deletes your account, AI history, S3/B2 media, routines, push tokens, and connected apps. This cannot be undone.",
  deletePromptTitle: "Permanently delete your account?",
  deletePromptBody:
    "Type DELETE below to confirm. All server-side data, media, routines, and connected OAuth tokens will be erased immediately.",
  deletePlaceholder: "Type DELETE",
  deleteConfirmBtn: "Delete permanently",
  deleteCancelBtn: "Cancel",
  deleteFailed: "Could not delete account. Please try again.",

  // Sign-up & Re-consent
  ageHeading: "Age & legal agreements (18+)",
  dobLabel: "Date of birth (optional, YYYY-MM-DD)",
  dobPlaceholder: "e.g. 1998-05-14",
  ageCheckLabel: "I confirm that I am at least 18 years old.",
  legalCheckPrefix: "I agree to the ",
  termsLink: "Terms of Service",
  andWord: " and ",
  privacyLink: "Privacy Policy",
  cloudAiCheckLabel:
    "Allow Cloud AI processing for Sophia & Oscar (optional; you can change this anytime in Privacy & data).",
  errUnderage: "You must be at least 18 years old to use Sophia.",
  errInvalidDob: "Enter a valid date of birth in YYYY-MM-DD format.",
  errAgeRequired: "Please confirm you are at least 18 years old.",
  errLegalRequired: "Please agree to the Terms of Service and Privacy Policy.",
  reconsentTitle: "Updated agreements",
  reconsentBody:
    "Please confirm you are 18+ and review our current Terms of Service and Privacy Policy to continue using Sophia.",
  reconsentCta: "Agree & continue",

  // Reporting & Blocking
  reportAiLabel: "Report",
  reportModalTitleAi: "Report AI content",
  reportModalTitleUser: "Report user",
  reportSubtitle: "Select a reason. Reports are stored for safety review.",
  reportDetailsPlaceholder: "Optional details (what happened?)",
  reportAlsoBlock: "Also block this user",
  reportSubmit: "Submit report",
  reportSubmitted: "Report submitted. Thank you for helping keep Sophia safe.",
  reportFailed: "Could not send report. Please try again.",
  menuReportUser: "Report user",
  menuBlockUser: "Block user",
  blockConfirmTitle: "Block this user?",
  blockConfirmBody: "They will no longer be able to message you or see your status.",
  blockSuccess: "User blocked.",
  reason_csae: "Child safety (CSAE)",
  reason_harassment: "Harassment or bullying",
  reason_hate: "Hate speech",
  reason_violence: "Violence or threats",
  reason_self_harm: "Self-harm or suicide",
  reason_sexual: "Unwanted sexual content",
  reason_spam: "Spam or scam",
  reason_inaccurate: "Harmful or inaccurate AI output",
  reason_other: "Other",
} as const;

const AR: Record<keyof typeof EN, string> = {
  entryTitle: "الخصوصية والبيانات",
  entryMeta: "السياسات، تنزيل بياناتك، موافقة الذكاء الاصطناعي وحذف الحساب",
  screenTitle: "الخصوصية والبيانات",
  policiesHeading: "السياسات والمعايير",
  openOnWeb: "فتح على الويب",
  close: "إغلاق",
  versionLabel: "الإصدار",
  effectiveLabel: "تاريخ السريان",

  aiConsentHeading: "المعالجة السحابية للذكاء الاصطناعي",
  aiConsentTitle: "السماح بصوفيا وأوسكار السحابية",
  aiConsentBody:
    "تُرسل طلباتك للذكاء الاصطناعي السحابي فقط عند التحدث مع صوفيا/أوسكار أو تشغيل مهمة روتينية أو طلب تلخيص أو ترجمة أفضل. تبقى محادثات الأشخاص مشفّرة من طرف إلى طرف على هاتفك.",
  aiConsentOn: "مفعّل",
  aiConsentOff: "متوقف",
  aiConsentUpdated: "تم تحديث تفضيل الذكاء الاصطناعي السحابي.",
  memoryTitle: "السماح لصوفيا بتذكّر أشياء عني",
  memoryBody: "عند التفعيل تحفظ صوفيا ملاحظات قصيرة من محادثاتك لتخصيص ردودها. أوقفه لتتوقف عن حفظها واستخدامها. تبقى الملاحظات المحفوظة سابقًا حتى تحذفها.",
  memoryUpdated: "تم تحديث تفضيل الذاكرة.",

  exportHeading: "بياناتك (GDPR)",
  exportServerTitle: "تنزيل بياناتي من الخادم",
  exportServerBody:
    "تصدير ملفك الشخصي وموافقاتك ومحادثات الذكاء الاصطناعي والمهام الروتينية وسجل النشاط بصيغة JSON.",
  exportLocalTitle: "تصدير المحادثات المشفّرة محليًا",
  exportLocalBody:
    "محادثات الأشخاص مشفّرة داخل SQLCipher على هاتفك فقط، لذا لا يستطيع الخادم تصديرها. يمكنك تصدير رسائلك المحلية هنا.",
  exportDone: "ملف التصدير جاهز للحفظ أو المشاركة.",
  exportEmptyLocal: "لا توجد رسائل محلية مشفّرة (أو الخزنة مقفلة).",
  exportFailed: "تعذّر تصدير البيانات حاليًا.",

  dangerHeading: "حذف الحساب",
  deleteTitle: "حذف حسابي",
  deleteBody:
    "يحذف حسابك وجميع محادثات الذكاء الاصطناعي والوسائط والمهام الروتينية ورموز الإشعارات والتطبيقات المربوطة نهائيًا.",
  deletePromptTitle: "حذف حسابك نهائيًا؟",
  deletePromptBody:
    "اكتب DELETE أدناه للتأكيد. سيتم محو جميع بيانات الخادم والملفات والموصلات فورًا ولا يمكن التراجع.",
  deletePlaceholder: "اكتب DELETE",
  deleteConfirmBtn: "حذف نهائي",
  deleteCancelBtn: "إلغاء",
  deleteFailed: "تعذّر حذف الحساب. حاول مجددًا.",

  ageHeading: "العمر والاتفاقيات القانونية (18+)",
  dobLabel: "تاريخ الميلاد (اختياري، YYYY-MM-DD)",
  dobPlaceholder: "مثال: 1998-05-14",
  ageCheckLabel: "أؤكد أن عمري لا يقل عن 18 عامًا.",
  legalCheckPrefix: "أوافق على ",
  termsLink: "شروط الخدمة",
  andWord: " و",
  privacyLink: "سياسة الخصوصية",
  cloudAiCheckLabel:
    "السماح بالمعالجة السحابية لصوفيا وأوسكار (اختياري؛ يمكنك تغييره في أي وقت).",
  errUnderage: "يجب أن يكون عمرك 18 عامًا على الأقل لاستخدام صوفيا.",
  errInvalidDob: "أدخل تاريخ ميلاد صحيحًا بصيغة YYYY-MM-DD.",
  errAgeRequired: "يرجى تأكيد أن عمرك 18 عامًا على الأقل.",
  errLegalRequired: "يرجى الموافقة على شروط الخدمة وسياسة الخصوصية.",
  reconsentTitle: "تحديث الاتفاقيات",
  reconsentBody:
    "يرجى تأكيد بلوغك 18 عامًا ومراجعة أحدث إصدار من شروط الخدمة وسياسة الخصوصية للمتابعة.",
  reconsentCta: "أوافق والمتابعة",

  reportAiLabel: "إبلاغ",
  reportModalTitleAi: "الإبلاغ عن محتوى الذكاء الاصطناعي",
  reportModalTitleUser: "الإبلاغ عن مستخدم",
  reportSubtitle: "اختر السبب. تُحفظ البلاغات لمراجعة السلامة.",
  reportDetailsPlaceholder: "تفاصيل إضافية (اختياري)",
  reportAlsoBlock: "حظر هذا المستخدم أيضًا",
  reportSubmit: "إرسال البلاغ",
  reportSubmitted: "تم إرسال البلاغ. شكرًا لمساهمتك في أمان صوفيا.",
  reportFailed: "تعذّر إرسال البلاغ. حاول مجددًا.",
  menuReportUser: "إبلاغ عن المستخدم",
  menuBlockUser: "حظر المستخدم",
  blockConfirmTitle: "حظر هذا المستخدم؟",
  blockConfirmBody: "لن يتمكن بعد الآن من مراسلتك أو رؤية حالتك.",
  blockSuccess: "تم حظر المستخدم.",
  reason_csae: "سلامة الأطفال (CSAE)",
  reason_harassment: "تحرش أو مضايقة",
  reason_hate: "خطاب كراهية",
  reason_violence: "عنف أو تهديد",
  reason_self_harm: "إيذاء النفس أو الانتحار",
  reason_sexual: "محتوى جنسي غير مرغوب",
  reason_spam: "رسائل مزعجة أو احتيال",
  reason_inaccurate: "رد ذكاء اصطناعي ضار أو غير دقيق",
  reason_other: "سبب آخر",
};

export type LegalTextKey = keyof typeof EN;

export function tLegal(key: LegalTextKey): string {
  return appLocale().startsWith("ar") ? AR[key] : EN[key];
}
