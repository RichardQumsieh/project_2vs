export type DailyYouLanguage = "en" | "ar";

export type DailyCategoryId =
  | "work"
  | "family"
  | "faith"
  | "character"
  | "health"
  | "money"
  | "friendships"
  | "mind";

export type DailyCategoryPill = {
  id: DailyCategoryId;
  label: string;
  icon: string;
  active: boolean;
};

export type DailyLesson = {
  id: string;
  dayKey: string;
  language: DailyYouLanguage;
  category: DailyCategoryId;
  categoryLabel: string;
  categorySubtitle: string;
  categoryIcon: string;
  title: string;
  hook: string;
  paragraphs: string[];
  actions: string[];
  quote: { text: string; source: string } | null;
  imageUrl: string | null;
  imagePath: string | null;
  bookmarked: boolean;
  artifactId: string | null;
  createdAt: string;
};

export type DailyTodayResponse = {
  todayKey: string;
  lesson: DailyLesson;
  categories: DailyCategoryPill[];
};

export type DailyHistoryResponse = {
  items: DailyLesson[];
  nextCursor: string | null;
};

/** Resolves an Expo Image source (adds auth headers for relative API paths; leaves signed S3 URLs clean). */
export function resolveDailyImageUrl(
  lesson: Pick<DailyLesson, "imageUrl" | "imagePath">,
  baseUrl: string,
  headers?: Record<string, string>,
): { uri: string; headers?: Record<string, string> } | null {
  const raw = lesson.imageUrl || lesson.imagePath;
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    return { uri: raw };
  }
  const root = baseUrl.replace(/\/+$/, "");
  const normalized = raw.startsWith("/") ? raw : `/${raw}`;
  return {
    uri: `${root}${normalized}`,
    ...(headers ? { headers } : {}),
  };
}

/** Merges paginated history pages without duplicates, preserving newest-first order. */
export function mergeDailyHistory(existing: readonly DailyLesson[], incoming: readonly DailyLesson[]): DailyLesson[] {
  const seen = new Set(existing.map((i) => i.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

/** Formats a YYYY-MM-DD key into a refined human date for EN or AR. */
export function formatDailyDayLabel(dayKey: string, language: DailyYouLanguage): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!m) return dayKey;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  try {
    return new Intl.DateTimeFormat(language === "ar" ? "ar-EG" : "en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(date);
  } catch {
    return dayKey;
  }
}

/** Clean plain-text export for Share and Copy. */
export function formatDailyShareText(lesson: DailyLesson): string {
  const lines: string[] = [
    `${lesson.categoryLabel} · ${lesson.dayKey}`,
    lesson.title,
    "",
    lesson.hook,
    "",
    ...lesson.paragraphs.flatMap((p) => [p, ""]),
  ];
  if (lesson.actions.length > 0) {
    lines.push(lesson.language === "ar" ? "تطبيق اليوم:" : "Today's practice:");
    lesson.actions.forEach((a, idx) => lines.push(`${idx + 1}. ${a}`));
    lines.push("");
  }
  if (lesson.quote) {
    lines.push(`"${lesson.quote.text}" — ${lesson.quote.source}`);
  }
  return lines.join("\n").trim();
}
