/**
 * Low-cost companion presence: voice turns, ambient catalog, relief-kit intent,
 * memory check-ins, shared chat activities, and time-capsule lock rules.
 *
 * Places always come from Horizon items passed in by the caller — this module
 * never invents venues. AI is optional; every path has a grounded fallback.
 */

import { composeCrisisReply, type CompanionModelFn, type CrisisHelpline } from "./companion-service.js";
import { assessCrisisWithModel } from "./crisis-support.js";
import type { CrisisCard, CrisisLevel } from "./crisis-support.js";

export const VOICE_TURN_DAILY_LIMIT = 20;
export const CHECK_IN_DAILY_LIMIT = 3;
export const RELIEF_KIT_DAILY_LIMIT = 8;
export const ACTIVITY_CREATE_DAILY_LIMIT = 20;

/** Room ambience beds are retired. The catalog stays empty so clients cannot start rain or fireplace audio. */
export const AMBIENT_SOUNDSCAPES = [] as const;

export type AmbientId = "rain" | "cafe" | "fireplace" | "wind";
export type ReliefIntent = "lonely" | "stress" | "overwhelm" | "bored" | "none";
export type ActivityKind = "place_vote" | "day_plan" | "studio";
export type StudioWidget = "breathing" | "journal" | "tictactoe" | "checkin";

export type RealPlace = {
  id: string;
  title: string;
  neighborhood: string;
  costLabel: string;
  photoUrl: string | null;
  lat: number | null;
  lng: number | null;
  mapsUrl: string | null;
  googlePlaceId: string | null;
  category: string;
  indoor: boolean;
};

export type HorizonPlaceSource = {
  id: string;
  category: string;
  indoor: boolean;
  en: { title: string; neighborhood: string };
  ar: { title: string; neighborhood: string };
  costs: { labelEn: string; labelAr: string };
  photoUrl?: string | null;
  lat: number | null;
  lng: number | null;
  mapsUrl: string | null;
  googlePlaceId?: string | null;
};

export class DailyQuota {
  private counts = new Map<string, number>();
  constructor(private readonly limit: number) {}
  private key(userId: string, now: Date) {
    return `${userId}:${now.toISOString().slice(0, 10)}`;
  }
  remaining(userId: string, now: Date) {
    return Math.max(0, this.limit - (this.counts.get(this.key(userId, now)) ?? 0));
  }
  consume(userId: string, now: Date) {
    const k = this.key(userId, now);
    const used = this.counts.get(k) ?? 0;
    if (used >= this.limit) return { allowed: false, remaining: 0, limit: this.limit };
    this.counts.set(k, used + 1);
    if (this.counts.size > 5000) {
      const today = now.toISOString().slice(0, 10);
      for (const existing of this.counts.keys()) {
        if (!existing.endsWith(today)) this.counts.delete(existing);
      }
    }
    return { allowed: true, remaining: Math.max(0, this.limit - (used + 1)), limit: this.limit };
  }
  clear() {
    this.counts.clear();
  }
}

export class TtlCache<T> {
  private map = new Map<string, { value: T; expiresAt: number }>();
  constructor(private readonly max = 400) {}
  get(key: string, nowMs: number): T | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= nowMs) {
      this.map.delete(key);
      return null;
    }
    return hit.value;
  }
  set(key: string, value: T, ttlMs: number, nowMs: number) {
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest) this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt: nowMs + ttlMs });
  }
  clear() {
    this.map.clear();
  }
}

const RELIEF_PATTERNS: Array<{ intent: Exclude<ReliefIntent, "none">; re: RegExp }> = [
  { intent: "lonely", re: /\b(lonely|alone|nobody|no one|isolated|miss (you|them|people)|i feel empty)\b/i },
  { intent: "lonely", re: /(وحيد|وحيدة|أشعر بالوحدة|اشعر بالوحده|لا أحد معي|ما حدا معي)/u },
  { intent: "stress", re: /\b(stress|stressed|anxious|anxiety|panic|can't relax|cannot relax|on edge)\b/i },
  { intent: "stress", re: /(متوتر|متوترة|قلق|قلقة|مضغوط|مضغوطة|توتر)/u },
  { intent: "overwhelm", re: /\b(overwhelm|overwhelmed|too much|can't cope|cannot cope|burn(?:ed|t)? out|exhausted)\b/i },
  { intent: "overwhelm", re: /(مرهق|مرهقة|لا أحتمل|كثير علي|فوق طاقتي|منهك)/u },
  { intent: "bored", re: /\b(bored|boredom|nothing to do|so dull|restless)\b/i },
  { intent: "bored", re: /(مللت|أشعر بالملل|اشعر بالملل|ما في شي|زهقان)/u },
];

export function detectReliefIntent(text: string): ReliefIntent {
  const clean = text.trim();
  if (!clean) return "none";
  for (const row of RELIEF_PATTERNS) {
    if (row.re.test(clean)) return row.intent;
  }
  return "none";
}

export function snapshotHorizonPlaces(items: HorizonPlaceSource[], lang: "en" | "ar", limit = 6): RealPlace[] {
  const seen = new Set<string>();
  const out: RealPlace[] = [];
  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue;
    const copy = lang === "ar" ? item.ar : item.en;
    if (!copy.title.trim()) continue;
    seen.add(item.id);
    out.push({
      id: item.id,
      title: copy.title.trim().slice(0, 120),
      neighborhood: (copy.neighborhood || "").trim().slice(0, 80),
      costLabel: lang === "ar" ? item.costs.labelAr : item.costs.labelEn,
      photoUrl: item.photoUrl ?? null,
      lat: item.lat,
      lng: item.lng,
      mapsUrl: item.mapsUrl,
      googlePlaceId: item.googlePlaceId ?? null,
      category: item.category,
      indoor: item.indoor,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function pickQuietPlace(places: RealPlace[], intent: ReliefIntent): RealPlace | null {
  if (places.length === 0) return null;
  const quiet = places.filter((place) =>
    place.indoor === false
    || /park|garden|culture|wellness|cafe|hidden/i.test(place.category)
    || /park|حديقة|cafe|مقهى/i.test(place.title),
  );
  if (intent === "bored") return places[0] ?? null;
  return quiet[0] ?? places[0] ?? null;
}

export function reliefSoundscape(_intent: ReliefIntent): null {
  return null;
}

export function reliefStudioWidget(intent: ReliefIntent): StudioWidget {
  if (intent === "stress") return "breathing";
  if (intent === "overwhelm") return "journal";
  if (intent === "bored") return "tictactoe";
  return "checkin";
}

export function tallyVotes(votes: Array<{ userId: string; choice: string }>, placeIds: string[]) {
  const counts: Record<string, number> = {};
  for (const id of placeIds) counts[id] = 0;
  const mine: Record<string, string> = {};
  for (const vote of votes) {
    if (!(vote.choice in counts)) continue;
    counts[vote.choice] += 1;
    mine[vote.userId] = vote.choice;
  }
  let leader: string | null = null;
  let best = 0;
  for (const id of placeIds) {
    if ((counts[id] ?? 0) > best) {
      best = counts[id] ?? 0;
      leader = id;
    }
  }
  return { counts, leader: best > 0 ? leader : null, total: votes.filter((v) => placeIds.includes(v.choice)).length };
}

export function capsuleLocked(unlockAt: Date, now: Date) {
  return unlockAt.getTime() > now.getTime();
}

export function capsuleCountdownMs(unlockAt: Date, now: Date) {
  return Math.max(0, unlockAt.getTime() - now.getTime());
}

const VOICE_FALLBACK = {
  en: "I'm right here. Tell me a little more, in whatever words feel easy.",
  ar: "أنا هنا معك. أخبرني أكثر قليلاً، بأي كلمات تشعر أنها مريحة.",
};

export async function generateVoiceTurn(
  input: { message: string; lang: "en" | "ar"; userName?: string | null; history?: Array<{ role: "user" | "sophia"; text: string }> },
  model?: CompanionModelFn | null,
): Promise<{ crisis: boolean; reply: string; helplines?: CrisisHelpline[]; severity?: CrisisLevel; crisisCard?: CrisisCard; confidence: "grounded" | "low" }> {
  const crisis = await assessCrisisWithModel(input.message, model);
  if (crisis.severity !== "none") {
    const support = await composeCrisisReply({ message: input.message, lang: input.lang, severity: crisis.severity, userName: input.userName }, model);
    return { crisis: true, reply: support.reply, helplines: support.helplines, severity: support.severity, crisisCard: support.crisisCard, confidence: "grounded" };
  }
  if (model) {
    try {
      const system = [
        "You are Sophia, a warm AI companion in a short voice conversation.",
        "Reply in 1 to 3 short spoken sentences. Never claim to be a therapist.",
        "If you do not know something, say you don't know. Do not invent facts, places, or memories.",
        input.lang === "ar" ? "Reply in warm Modern Standard Arabic." : "Reply in warm natural English.",
      ].join(" ");
      const user = JSON.stringify({
        userName: input.userName || undefined,
        message: input.message.slice(0, 500),
        recent: (input.history ?? []).slice(-6),
      });
      const text = (await model({ purpose: "companion:voice-turn", system, user, maxTokens: 140 })).trim();
      if (text) return { crisis: false, reply: text.slice(0, 500), confidence: "grounded" };
    } catch {
      // fallback below
    }
  }
  return { crisis: false, reply: VOICE_FALLBACK[input.lang], confidence: "low" };
}

export function buildCheckIn(input: {
  lang: "en" | "ar";
  remembered: string | null;
  displayName?: string | null;
}): { title: string; body: string; remembered: string | null; knows: boolean } {
  const first = input.displayName?.split(/\s+/)[0] || "";
  if (input.remembered) {
    return {
      title: input.lang === "ar" ? (first ? `كيف حالك اليوم، ${first}؟` : "كيف حالك اليوم؟") : (first ? `How are you today, ${first}?` : "How are you today?"),
      body: input.lang === "ar"
        ? `تذكّرت هذا عنك: ${input.remembered}. إن لم يعد هذا صحيحاً يمكنك حذفه من «ما تتذكره صوفيا».`
        : `I remembered this about you: ${input.remembered}. If that is no longer right, you can delete it from What Sophia Remembers.`,
      remembered: input.remembered,
      knows: true,
    };
  }
  return {
    title: input.lang === "ar" ? "أنا هنا إن أحببت الجلوس قليلاً" : "I'm here if you want a quiet check-in",
    body: input.lang === "ar"
      ? "لا أعرف بعد تفاصيل كثيرة عن يومك. يمكنك أن تخبرني بما تشاء، أو تفتح عدة الراحة إن احتجت خطوة لطيفة."
      : "I don't know much about your day yet. You can tell me whatever you like, or open a Relief Kit if you want one gentle next step.",
    remembered: null,
    knows: false,
  };
}

export function buildReliefKit(input: {
  intent: ReliefIntent;
  lang: "en" | "ar";
  places: RealPlace[];
  needsLocation: boolean;
}) {
  const intent = input.intent === "none" ? "stress" : input.intent;
  const place = pickQuietPlace(input.places, intent);
  const soundscape = reliefSoundscape(intent);
  const widget = reliefStudioWidget(intent);
  const titles = {
    lonely: { en: "A little company", ar: "قليل من الرفقة" },
    stress: { en: "A softer minute", ar: "دقيقة ألطف" },
    overwhelm: { en: "One small unload", ar: "تفريغ صغير" },
    bored: { en: "A light change of scene", ar: "تغيير خفيف للجو" },
    none: { en: "A Relief Kit", ar: "عدة راحة" },
  } as const;
  return {
    intent,
    title: titles[intent][input.lang],
    soundscape,
    studioWidget: widget,
    place,
    needsLocation: input.needsLocation && !place,
    honestPlaceNote: place
      ? null
      : input.needsLocation
        ? (input.lang === "ar" ? "أحتاج موافقتك على الموقع لأقترح مكاناً حقيقياً قريباً." : "I need your location consent to suggest a real nearby place.")
        : (input.lang === "ar" ? "لا أملك مكاناً حقيقياً قريباً الآن، لذلك لن أخترع واحداً." : "I don't have a real nearby place right now, so I won't invent one."),
  };
}

export const STUDIO_WIDGETS: readonly StudioWidget[] = ["breathing", "journal", "tictactoe", "checkin"];

export function isActivityKind(value: string): value is ActivityKind {
  return value === "place_vote" || value === "day_plan" || value === "studio";
}

export function isStudioWidget(value: string): value is StudioWidget {
  return (STUDIO_WIDGETS as readonly string[]).includes(value);
}

export function isAmbientId(value: string): value is AmbientId {
  return value === "rain" || value === "cafe" || value === "fireplace" || value === "wind";
}
