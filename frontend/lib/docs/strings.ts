/** Copy for the document viewer, shared by mobile and web. English and Arabic, like the rest of the app. */
const en = {
  preview: "Preview",
  previewFile: "Preview file",
  loading: "Opening securely on this device…",
  decrypting: "Decrypting…",
  close: "Close",
  retry: "Try again",
  share: "Open in another app",
  shareTitle: "Open in another app?",
  shareBody: "This leaves Sophia: a decrypted copy of “{name}” will be handed to the app you choose, and Sophia can no longer protect it. Continue only if you trust that app.",
  shareConfirm: "Open",
  cancel: "Cancel",
  copy: "Copy text",
  copied: "Copied",
  search: "Search",
  searchPlaceholder: "Find in file",
  noMatches: "No matches",
  matchOf: "{n} of {total}",
  next: "Next",
  previous: "Previous",
  page: "Page",
  of: "of",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  slide: "Slide",
  notes: "Speaker notes",
  untitledSlide: "Untitled slide",
  sheet: "Sheet",
  rows: "{n} rows",
  secureBadge: "Opened on this device only · nothing is uploaded",
  linkTitle: "Open this link?",
  linkBody: "{url}\n\nThis link leaves Sophia and opens in your browser or another app.",
  linkConfirm: "Open link",
  cantPreview: "Can’t preview this file",
  tooLarge: "This file is too large to preview safely (limit 50 MB). You can still open it in another app.",
  zipBomb: "This file unpacks to an unsafe size, so Sophia won’t open it.",
  encrypted: "This file is password-protected, so it can’t be previewed.",
  corrupt: "This file looks damaged or isn’t what its name says.",
  unsupported: "Sophia can’t preview this kind of file yet.",
  legacyOffice: "This is an old binary Office file (.doc, .xls, .ppt). Save it as .docx, .xlsx or .pptx to preview it here.",
  tooComplex: "This file is too complex to preview on this device.",
  empty: "This file is empty.",
  failed: "The file couldn’t be opened.",
  truncatedText: "Showing the first part of a long file.",
  truncatedSheet: "Showing the first rows and columns only.",
  truncatedSlides: "Showing the first slides only.",
  truncatedPages: "Showing the first pages only.",
  type: "Type",
  size: "Size",
  name: "Name",
  encoding: "Encoding",
  tooManyPages: "Only the first 1000 pages are shown.",
};

export type DocStringKey = keyof typeof en;

const ar: Record<DocStringKey, string> = {
  preview: "معاينة",
  previewFile: "معاينة الملف",
  loading: "جارٍ الفتح بأمان على هذا الجهاز…",
  decrypting: "جارٍ فك التشفير…",
  close: "إغلاق",
  retry: "إعادة المحاولة",
  share: "فتح في تطبيق آخر",
  shareTitle: "الفتح في تطبيق آخر؟",
  shareBody: "سيخرج هذا من سوفيا: ستُسلَّم نسخة مفكوكة التشفير من «{name}» إلى التطبيق الذي تختاره ولن تستطيع سوفيا حمايتها. تابع فقط إذا كنت تثق بذلك التطبيق.",
  shareConfirm: "فتح",
  cancel: "إلغاء",
  copy: "نسخ النص",
  copied: "تم النسخ",
  search: "بحث",
  searchPlaceholder: "ابحث في الملف",
  noMatches: "لا نتائج",
  matchOf: "{n} من {total}",
  next: "التالي",
  previous: "السابق",
  page: "صفحة",
  of: "من",
  zoomIn: "تكبير",
  zoomOut: "تصغير",
  slide: "شريحة",
  notes: "ملاحظات المتحدث",
  untitledSlide: "شريحة بلا عنوان",
  sheet: "ورقة",
  rows: "{n} صف",
  secureBadge: "يُفتح على هذا الجهاز فقط · لا يُرفع شيء",
  linkTitle: "فتح هذا الرابط؟",
  linkBody: "{url}\n\nيخرج هذا الرابط من سوفيا ويُفتح في المتصفح أو تطبيق آخر.",
  linkConfirm: "فتح الرابط",
  cantPreview: "تعذرت معاينة هذا الملف",
  tooLarge: "هذا الملف كبير جدًا للمعاينة الآمنة (الحد 50 ميغابايت). لا يزال بإمكانك فتحه في تطبيق آخر.",
  zipBomb: "يتحول هذا الملف عند فكه إلى حجم غير آمن، لذلك لن تفتحه سوفيا.",
  encrypted: "هذا الملف محمي بكلمة مرور، لذلك لا يمكن معاينته.",
  corrupt: "يبدو أن هذا الملف تالف أو ليس كما يدّعي اسمه.",
  unsupported: "لا تستطيع سوفيا معاينة هذا النوع من الملفات بعد.",
  legacyOffice: "هذا ملف Office ثنائي قديم (‎.doc أو ‎.xls أو ‎.ppt). احفظه بصيغة ‎.docx أو ‎.xlsx أو ‎.pptx لمعاينته هنا.",
  tooComplex: "هذا الملف معقد جدًا للمعاينة على هذا الجهاز.",
  empty: "هذا الملف فارغ.",
  failed: "تعذر فتح الملف.",
  truncatedText: "يُعرض الجزء الأول من ملف طويل.",
  truncatedSheet: "تُعرض الصفوف والأعمدة الأولى فقط.",
  truncatedSlides: "تُعرض الشرائح الأولى فقط.",
  truncatedPages: "تُعرض الصفحات الأولى فقط.",
  type: "النوع",
  size: "الحجم",
  name: "الاسم",
  encoding: "الترميز",
  tooManyPages: "تُعرض أول 1000 صفحة فقط.",
};

export type DocLocale = "en" | "ar";

export function docText(locale: DocLocale, key: DocStringKey, vars?: Record<string, string | number>): string {
  const template = (locale === "ar" ? ar : en)[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : "{" + name + "}"));
}

/** Maps a DocError code to the string key shown to the user. */
export function docErrorKey(code: string): DocStringKey {
  switch (code) {
    case "too_large": return "tooLarge";
    case "zip_bomb": return "zipBomb";
    case "encrypted": return "encrypted";
    case "corrupt": return "corrupt";
    case "too_complex": return "tooComplex";
    case "empty": return "empty";
    default: return "failed";
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}
