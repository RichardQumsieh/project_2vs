import { API_URL, authHeaders } from "./api";
import {
  resolveDailyImageUrl,
  type DailyHistoryResponse,
  type DailyLesson,
  type DailyTodayResponse,
  type DailyYouLanguage,
} from "./daily-you-model";

export * from "./daily-you-model";

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body?.error === "string" && body.error.trim()) return body.error.trim();
  } catch {
    // ignore malformed error body
  }
  return fallback;
}

export const dailyYouApi = {
  async getToday(cookie: string, language: DailyYouLanguage): Promise<DailyTodayResponse> {
    const res = await fetch(`${API_URL}/daily-you/today?lang=${encodeURIComponent(language)}`, {
      method: "GET",
      headers: { Accept: "application/json", ...authHeaders(cookie) },
    });
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, "Could not load today's lesson right now."));
    }
    return (await res.json()) as DailyTodayResponse;
  },

  async getHistory(
    cookie: string,
    language: DailyYouLanguage,
    opts: { limit?: number; cursor?: string | null } = {},
  ): Promise<DailyHistoryResponse> {
    const params = new URLSearchParams({ lang: language });
    if (opts.limit) params.set("limit", String(opts.limit));
    if (opts.cursor) params.set("cursor", opts.cursor);
    const res = await fetch(`${API_URL}/daily-you/history?${params.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json", ...authHeaders(cookie) },
    });
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, "Could not load past lessons right now."));
    }
    return (await res.json()) as DailyHistoryResponse;
  },

  async toggleBookmark(cookie: string, lessonId: string, bookmarked?: boolean): Promise<{ bookmarked: boolean; artifactId: string }> {
    const res = await fetch(`${API_URL}/daily-you/${encodeURIComponent(lessonId)}/bookmark`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...authHeaders(cookie) },
      body: JSON.stringify(typeof bookmarked === "boolean" ? { bookmarked } : {}),
    });
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, "Could not update bookmark."));
    }
    return (await res.json()) as { bookmarked: boolean; artifactId: string };
  },
};

export function resolveDailyImageSource(
  lesson: Pick<DailyLesson, "imageUrl" | "imagePath">,
  cookie: string,
): { uri: string; headers?: Record<string, string> } | null {
  return resolveDailyImageUrl(lesson, API_URL, authHeaders(cookie));
}
