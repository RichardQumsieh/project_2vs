import { request } from "./api";
import type { JourneyPerson } from "./journey-model";

export type BirthdayVisibility = "contacts" | "chosen" | "nobody";
export type MyBirthday = { month: number; day: number; year: number | null; showYear: boolean; visibility: BirthdayVisibility; viewerIds: string[] };
export type UpcomingBirthday = {
  userId: string; month: number; day: number; date: string; inDays: number; turning: number | null;
  whereabouts: { journeyId: string; title: string; lastPlace: string | null; live: boolean } | null;
};

export const birthdaysApi = {
  me: () => request<{ birthday: MyBirthday | null }>("/birthdays/me"),
  save: (input: { month: number; day: number; year?: number | null; showYear?: boolean; visibility: BirthdayVisibility; viewerIds?: string[] }) =>
    request<{ birthday: MyBirthday }>("/birthdays/me", { method: "PUT", body: JSON.stringify(input) }),
  remove: () => request<{ ok: true }>("/birthdays/me", { method: "DELETE" }),
  upcoming: (date: string, days = 30) => request<{ birthdays: UpcomingBirthday[]; people: Record<string, JourneyPerson> }>("/birthdays/upcoming?date=" + encodeURIComponent(date) + "&days=" + days),
};
