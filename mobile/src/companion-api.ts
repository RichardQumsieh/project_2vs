import { request } from "./api";

export type CrisisHelpline = {
  id: string;
  region: string;
  name: string;
  contact: string;
  href: string;
  note: string;
};

export type WelcomeBackNudge = {
  id: string;
  title: string;
  neighborhood: string;
  costLabel: string;
  firstStep: string;
  photoUrl: string | null;
  lat: number | null;
  lng: number | null;
  googlePlaceId: string | null;
  mapsUrl: string | null;
};

export type WelcomeBackResponse = {
  greeting: string;
  note: string;
  remembered: string | null;
  nudge: WelcomeBackNudge | null;
};

export type CompanyActivity = "walking" | "eating" | "working" | "unwinding";

export type CompanyReplyResponse = {
  crisis: boolean;
  reply: string;
  helplines?: CrisisHelpline[];
  severity?: "concern" | "imminent";
};

export type LittleWinEntry = {
  id: string;
  text: string;
  mood: "calm" | "quiet" | "heavy" | "hopeful" | "tired";
  date: string;
};

export type LittleWinsReflectResponse = {
  crisis: boolean;
  reflection: string;
  helplines?: CrisisHelpline[];
  severity?: "concern" | "imminent";
};

export const companionApi = {
  welcomeBack: (params: { city?: string; lat?: number; lng?: number; lang?: "en" | "ar" }) => {
    const qs = new URLSearchParams();
    if (params.city) qs.set("city", params.city);
    if (typeof params.lat === "number" && typeof params.lng === "number") {
      qs.set("lat", String(params.lat));
      qs.set("lng", String(params.lng));
    }
    qs.set("lang", params.lang ?? "en");
    return request<WelcomeBackResponse>("/companion/welcome-back?" + qs.toString());
  },

  companyReply: (body: { activity: CompanyActivity; message: string; lang: "en" | "ar" }) =>
    request<CompanyReplyResponse>("/companion/company-reply", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  reflectLittleWins: (body: { wins: Array<{ text: string; mood: string; date: string }>; lang: "en" | "ar" }) =>
    request<LittleWinsReflectResponse>("/companion/reflect", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
