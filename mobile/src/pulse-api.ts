import { request } from "./api";
import type { DiscussTurn, PulseLanguage, PulseSavedItem, PulseSpark, PulseStreak, PulseToday } from "./pulse-model";

/** Pulse endpoints. The session cookie is the app's active one, so the screen needs no props. */
export const pulseApi = {
  today: (lang: PulseLanguage, day: string) =>
    request<PulseToday>("/pulse/today?lang=" + lang + "&day=" + encodeURIComponent(day)),
  read: (editionDate: string, itemId: string, day: string) =>
    request<{ streak: PulseStreak }>("/pulse/read", { method: "POST", body: JSON.stringify({ editionDate, itemId, day }) }),
  saved: () => request<{ items: PulseSavedItem[] }>("/pulse/saved"),
  save: (editionDate: string, itemId: string, lang: PulseLanguage) =>
    request<{ item: PulseSavedItem }>("/pulse/saved", { method: "PUT", body: JSON.stringify({ editionDate, itemId, lang }) }),
  unsave: (itemId: string) => request<{ ok: true }>("/pulse/saved/" + encodeURIComponent(itemId), { method: "DELETE" }),
  spark: (editionDate: string, itemId: string, lang: PulseLanguage) =>
    request<{ spark: PulseSpark; remaining: number }>("/pulse/spark", { method: "POST", body: JSON.stringify({ editionDate, itemId, lang }) }),
  discuss: (editionDate: string, itemId: string, lang: PulseLanguage, turns: DiscussTurn[]) =>
    request<{ reply: string; remaining: number }>("/pulse/discuss", { method: "POST", body: JSON.stringify({ editionDate, itemId, lang, turns }) }),
};
