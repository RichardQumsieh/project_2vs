/**
 * Glows on the web: a minimal viewer for the 24-hour daily status that is composed on the phone.
 * Pure helpers shared by the strip component and its tests.
 */

export type WebGlow = {
  id: string;
  authorUserId: string;
  kind: "text" | "photo" | "video" | "sketch";
  design: { text: string; caption: string; font: string; textColor: string; captionColor: string; background: string; palette: string[]; link: string | null };
  media: { mime: string; durationSec: number | null } | null;
  createdAt: string;
  expiresAt: string;
  seen?: boolean;
};
export type WebGlowRow = { person: { id: string; username: string; displayName: string | null; avatarUrl: string | null }; glows: WebGlow[]; allSeen: boolean };
export type WebGlowFeed = { mine: WebGlow[]; people: WebGlowRow[] };

const BACKGROUNDS: Record<string, string[]> = {
  "vice-city": ["#12002B", "#3B0A6B", "#B4167E", "#FF6B6B"],
  aurora: ["#020617", "#052E3A", "#064E3B", "#0B1026"],
  sunset: ["#2A0845", "#C2185B", "#FF7043", "#FFC371"],
  ocean: ["#00111F", "#003B5C", "#0077B6", "#48CAE4"],
  midnight: ["#03001C", "#0B0B3B", "#1B1464", "#301E67"],
  pastel: ["#FBC2EB", "#E0C3FC", "#A6C1EE", "#C2E9FB"],
  lava: ["#1A0000", "#5C0A0A", "#C1121F", "#FF7B00"],
  forest: ["#03140C", "#0B3D2E", "#1B5E20", "#7CB342"],
  galaxy: ["#000000", "#1A0B2E", "#3A0CA3", "#7209B7"],
  candy: ["#FF5F9E", "#FF8FAB", "#FFC6FF", "#BDB2FF"],
  "mono-noir": ["#000000", "#111111", "#2B2B2B", "#4A4A4A"],
  citrus: ["#FF9A00", "#FFC300", "#C6FF00", "#00E5A8"],
};

export function glowGradient(background: string) {
  const colors = BACKGROUNDS[background] ?? BACKGROUNDS["vice-city"]!;
  return "linear-gradient(160deg, " + colors.join(", ") + ")";
}

export function glowBubbles(glow: Pick<WebGlow, "design">) {
  const base = glow.design.palette.length ? glow.design.palette : (BACKGROUNDS[glow.design.background] ?? BACKGROUNDS["vice-city"]!).slice(1);
  return [0, 1, 2, 3].map((i) => base[i % base.length]!);
}

export function glowSeconds(glow: Pick<WebGlow, "kind" | "media">) {
  if (glow.kind === "video" && glow.media?.durationSec) return glow.media.durationSec;
  return 6;
}

const COPY = {
  en: { title: "Glows", empty: "No Glows from your contacts right now.", close: "Close", next: "Next", previous: "Previous", openLink: "Open link", phone: "Share a Glow from the Sophia app." },
  ar: { title: "ومضات", empty: "لا توجد ومضات من جهات اتصالك الآن.", close: "إغلاق", next: "التالي", previous: "السابق", openLink: "افتح الرابط", phone: "شارك ومضة من تطبيق صوفيا." },
} as const;

export function glowCopy(locale: string) {
  return locale === "ar" ? COPY.ar : COPY.en;
}

export function webGlowAvatarUrl(value: string | null | undefined, base: string): string | null {
  const url = typeof value === "string" ? value.trim() : "";
  if (!url) return null;
  if (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)) return url;
  try {
    const parsed = url.startsWith("/") && !url.startsWith("//") && !url.includes("\\")
      ? new URL(base.replace(/\/$/, "") + url)
      : new URL(url);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return null;
    const stored = /^\/profile-images\/([0-9a-f-]{36})\/?$/i.exec(parsed.pathname);
    if (stored) {
      // Ask the API for the bytes themselves, so B2 redirects don't leave the allowed image origin.
      return base.replace(/\/$/, "") + "/profile-images/" + stored[1] + "?inline=1";
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSafeHttpsLink(link: string | null | undefined) {
  if (!link) return false;
  try {
    return new URL(link).protocol === "https:";
  } catch {
    return false;
  }
}
