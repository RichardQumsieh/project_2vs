import { currencyForCountry } from "./horizon-costs.js";
import type {
  HiddenHorizonPlace,
  HorizonDeps,
  HorizonEditionDocument,
  HorizonItem,
} from "./horizon-service.js";
import { isPlaceHidden } from "./horizon-service.js";
import type { GooglePlaceDetails } from "./places-service.js";

/** Rough static FX rates relative to 1 USD for budget parsing across currencies. */
const USD_PER_UNIT: Record<string, number> = {
  USD: 1.0,
  JOD: 1.41,
  EUR: 1.09,
  GBP: 1.27,
  AED: 0.272,
  SAR: 0.267,
  QAR: 0.275,
  EGP: 0.02,
  TRY: 0.029,
  LBP: 0.000011,
};

export type ParsedBudget = {
  amount: number;
  currency: string;
  localAmount: number;
  localCurrency: string;
};

/**
 * Parses a budget expression from free-form English or Arabic user text
 * (e.g. "2 JD", "2 JDs", "$5", "5 dollars", "under 10 EUR", "5 دنانير")
 * and converts it to the city's local currency.
 */
export function parseBudgetFromText(text: string, localCurrency: string = "JOD"): ParsedBudget | null {
  const clean = text.trim();
  if (!clean) return null;
  const local = (localCurrency || "USD").toUpperCase();

  // Match currency symbol before number: $5, €10, £15
  const prefixMatch = clean.match(/([\$€£])\s*(\d+(?:\.\d+)?)/);
  // Match number followed by currency word/code (EN or AR)
  const suffixMatch = clean.match(
    /(\d+(?:\.\d+)?)\s*(jod|jds?|dinars?|دنانير|دينار|د\.أ|usd|dollars?|bucks?|دولار|دولارات|eur|euros?|يورو|gbp|pounds?|جنيه|aed|dirhams?|درهم|sar|riyals?|ريال|egp|try|lira)(?=$|[\s.,!?،؛])/i,
  );

  let amount: number | null = null;
  let currency: string | null = null;

  if (prefixMatch) {
    amount = Number(prefixMatch[2]);
    currency = prefixMatch[1] === "$" ? "USD" : prefixMatch[1] === "€" ? "EUR" : "GBP";
  } else if (suffixMatch) {
    amount = Number(suffixMatch[1]);
    const unit = suffixMatch[2]!.toLowerCase();
    if (/^(jod|jd|jds|dinar|dinars|دنانير|دينار|د\.أ)$/.test(unit)) currency = "JOD";
    else if (/^(usd|dollar|dollars|buck|bucks|دولار|دولارات)$/.test(unit)) currency = "USD";
    else if (/^(eur|euro|euros|يورو)$/.test(unit)) currency = "EUR";
    else if (/^(gbp|pound|pounds)$/.test(unit)) currency = "GBP";
    else if (/^(aed|dirham|dirhams|درهم)$/.test(unit)) currency = "AED";
    else if (/^(sar|riyal|riyals|ريال)$/.test(unit)) currency = "SAR";
    else if (/^(egp|جنيه)$/.test(unit)) currency = "EGP";
    else if (/^(try|lira)$/.test(unit)) currency = "TRY";
  } else if (/(?:^|\s)(free|no money|0 budget|مجاني|مجاناً|ببلاش)(?=$|[\s.,!?،؛])/i.test(clean)) {
    return { amount: 0, currency: local, localAmount: 0, localCurrency: local };
  }

  if (amount === null || !Number.isFinite(amount) || amount < 0 || !currency) return null;

  const fromRate = USD_PER_UNIT[currency] ?? 1;
  const toRate = USD_PER_UNIT[local] ?? 1;
  const localAmount = currency === local ? amount : Math.round(((amount * fromRate) / toRate) * 10) / 10;

  return {
    amount,
    currency,
    localAmount,
    localCurrency: local,
  };
}

// ---------------------------------------------------------------------------
// Low-cost daily caps & TTL caches (in-memory per process)
// ---------------------------------------------------------------------------

type CacheEntry<T> = { value: T; expiresAt: number };

class SimpleTtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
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

class DailyQuotaTracker {
  private counts = new Map<string, number>();
  constructor(private readonly limit: number) {}
  private key(userId: string, now: Date): string {
    return `${userId}:${now.toISOString().slice(0, 10)}`;
  }
  remaining(userId: string, now: Date): number {
    const used = this.counts.get(this.key(userId, now)) ?? 0;
    return Math.max(0, this.limit - used);
  }
  consume(userId: string, now: Date): { allowed: boolean; remaining: number; limit: number } {
    const k = this.key(userId, now);
    const used = this.counts.get(k) ?? 0;
    if (used >= this.limit) {
      return { allowed: false, remaining: 0, limit: this.limit };
    }
    this.counts.set(k, used + 1);
    // Keep map bounded across days
    if (this.counts.size > 5000) {
      const today = now.toISOString().slice(0, 10);
      for (const existingKey of this.counts.keys()) {
        if (!existingKey.endsWith(today)) this.counts.delete(existingKey);
      }
    }
    return { allowed: true, remaining: Math.max(0, this.limit - (used + 1)), limit: this.limit };
  }
  clear() {
    this.counts.clear();
  }
}

export const PLAN_CHAT_DAILY_LIMIT = 12;
export const PLACE_ASK_DAILY_LIMIT = 25;

const placeAskCache = new SimpleTtlCache<Omit<PlaceAskResponse, "cached" | "remainingToday">>(400);
const planChatCache = new SimpleTtlCache<Omit<SmartPlanChatResponse, "remainingToday" | "dailyLimit" | "limitReached">>(300);
const planChatQuota = new DailyQuotaTracker(PLAN_CHAT_DAILY_LIMIT);
const placeAskQuota = new DailyQuotaTracker(PLACE_ASK_DAILY_LIMIT);

export function resetHorizonAiCachesForTest() {
  placeAskCache.clear();
  planChatCache.clear();
  planChatQuota.clear();
  placeAskQuota.clear();
}

// ---------------------------------------------------------------------------
// 1. Ask Sophia about a Place (grounded, confidence-scored, cached)
// ---------------------------------------------------------------------------

export type PlaceAskSource = {
  title: string;
  url: string | null;
  kind: "google_places" | "reviews" | "website" | "web";
};

export type PlaceAskResponse = {
  answer: string;
  confidence: "high" | "medium" | "low";
  confidenceReason: string;
  sources: PlaceAskSource[];
  cached: boolean;
  remainingToday: number;
  limitReached?: boolean;
};

export type PlaceAskInput = {
  userId: string;
  placeId?: string | null;
  googlePlaceId?: string | null;
  name: string;
  address?: string | null;
  city?: string | null;
  category?: string | null;
  website?: string | null;
  mapsUrl?: string | null;
  rating?: number | null;
  priceLevel?: number | null;
  openingHours?: string | null;
  question: string;
  lang?: "en" | "ar";
};

function buildDeterministicPlaceAnswer(
  input: PlaceAskInput,
  details: GooglePlaceDetails | null,
  webSnippets: Array<{ title: string; url: string; snippet: string }>,
): Omit<PlaceAskResponse, "cached" | "remainingToday"> {
  const q = input.question.toLowerCase();
  const isAr = input.lang === "ar";
  const sources: PlaceAskSource[] = [];
  if (details) {
    sources.push({
      title: isAr ? "بيانات خرائط جوجل" : "Google Places details",
      url: details.mapsUrl ?? input.mapsUrl ?? null,
      kind: "google_places",
    });
  }
  if (input.website || details?.website) {
    sources.push({
      title: isAr ? "الموقع الرسمي" : "Official website",
      url: details?.website ?? input.website ?? null,
      kind: "website",
    });
  }
  for (const s of webSnippets.slice(0, 2)) {
    sources.push({ title: s.title, url: s.url, kind: "web" });
  }

  const attrs = details?.attributes ?? {};
  // Family / kids check
  if (/(family|kid|child|children|عائل|أطفال|اطفال)/i.test(q) && typeof attrs.goodForChildren === "boolean") {
    return {
      answer: attrs.goodForChildren
        ? isAr
          ? `نعم، تشير بيانات جوجل إلى أن ${input.name} مناسب للأطفال والعائلات.`
          : `Yes — Google Places lists ${input.name} as good for children and families.`
        : isAr
          ? `تشير بيانات جوجل إلى أن ${input.name} قد لا يكون مناسباً للأطفال.`
          : `Google Places indicates ${input.name} is not listed as kid-friendly.`,
      confidence: "high",
      confidenceReason: isAr ? "موثّق مباشرة من خصائص جوجل للمكان" : "Directly verified from Google Places attributes",
      sources,
    };
  }

  // Vegetarian check
  if (/(vegetarian|vegan|نباتي|نباتيين)/i.test(q) && typeof attrs.servesVegetarianFood === "boolean") {
    return {
      answer: attrs.servesVegetarianFood
        ? isAr
          ? `نعم، تشير بيانات جوجل إلى أن ${input.name} يقدّم خيارات نباتية.`
          : `Yes — Google Places lists vegetarian food options at ${input.name}.`
        : isAr
          ? `لا تشير بيانات جوجل إلى وجود خيارات نباتية محددة في ${input.name}.`
          : `Google Places does not list vegetarian options for ${input.name}. It's worth calling ahead to confirm.`,
      confidence: "high",
      confidenceReason: isAr ? "موثّق مباشرة من خصائص جوجل للمكان" : "Directly verified from Google Places attributes",
      sources,
    };
  }

  // Price / expensive check
  const priceLevel = details?.priceLevel ?? input.priceLevel ?? null;
  if (/(price|expensive|cheap|cost|budget|سعر|غالي|رخيص|تكلفة)/i.test(q) && priceLevel !== null) {
    const labelEn = priceLevel <= 1 ? "budget-friendly ($)" : priceLevel === 2 ? "moderately priced ($$)" : "upscale / pricey ($$$+)";
    const labelAr = priceLevel <= 1 ? "اقتصادي ($)" : priceLevel === 2 ? "متوسط السعر ($$)" : "مرتفع السعر ($$$+)";
    return {
      answer: isAr
        ? `بحسب تصنيف الأسعار في جوجل، ${input.name} يُعد ${labelAr}.`
        : `According to Google Places price level, ${input.name} is ${labelEn}.`,
      confidence: "medium",
      confidenceReason: isAr ? "استناداً إلى مؤشر السعر في جوجل (قد تختلف أسعار القائمة)" : "Based on Google price tier (actual menu prices vary)",
      sources,
    };
  }

  // Hours check
  const hours = details?.openingHours?.length ? details.openingHours.slice(0, 3).join(" · ") : input.openingHours;
  if (/(hour|open|close|time|ساعات|مفتوح|مغلق|يفتح|يغلق)/i.test(q) && hours) {
    return {
      answer: isAr ? `ساعات العمل المسجّلة: ${hours}` : `Listed hours: ${hours}`,
      confidence: "high",
      confidenceReason: isAr ? "من ساعات العمل المسجّلة للمكان" : "From the venue's listed opening hours",
      sources,
    };
  }

  // Web snippets fallback
  if (webSnippets.length > 0) {
    return {
      answer: isAr
        ? `وجدتُ هذه المعلومة على الويب حول ${input.name}: ${webSnippets[0]!.snippet.slice(0, 180)}`
        : `Here is what I found online about ${input.name}: ${webSnippets[0]!.snippet.slice(0, 180)}`,
      confidence: "medium",
      confidenceReason: isAr ? "من نتائج البحث على الويب — يُنصح بالتأكد مباشرة" : "From web search snippets — worth double-checking with the venue",
      sources,
    };
  }

  return {
    answer: isAr
      ? `لا تتوفر لديّ معلومات موثّقة للإجابة عن هذا السؤال حول ${input.name} حالياً. أنصح بالتواصل مع المكان مباشرة أو زيارة موقعه.`
      : `I couldn't find verified information to answer that about ${input.name}. It's best to check their website or call the venue directly so I don't guess.`,
    confidence: "low",
    confidenceReason: isAr ? "لم تتوفر بيانات موثّقة حول هذا التفصيل" : "No verified listing or review evidence found for this question",
    sources,
  };
}

export async function askAboutPlace(
  deps: Pick<HorizonDeps, "model" | "liveSearch" | "placesService" | "now">,
  input: PlaceAskInput,
): Promise<PlaceAskResponse> {
  const now = deps.now?.() ?? new Date();
  const lang = input.lang === "ar" ? "ar" : "en";
  const normQ = input.question.trim().toLowerCase().replace(/\s+/g, " ");
  const placeKey = (input.googlePlaceId || input.placeId || `${input.name}:${input.address ?? ""}`).trim().toLowerCase();
  const cacheKey = `${lang}:${placeKey}:${normQ}`;

  const cached = placeAskCache.get(cacheKey, now.getTime());
  if (cached) {
    return { ...cached, cached: true, remainingToday: placeAskQuota.remaining(input.userId, now) };
  }

  const quota = placeAskQuota.consume(input.userId, now);
  if (!quota.allowed) {
    return {
      answer:
        lang === "ar"
          ? "وصلتَ إلى الحد اليومي لأسئلة الأماكن اليوم. يمكنك العودة غداً أو التحقق من الموقع والاتصال بالمكان مباشرة."
          : "You've reached today's place-question limit. You can ask again tomorrow, or tap the venue's website or Call button directly.",
      confidence: "low",
      confidenceReason: lang === "ar" ? "تم بلوغ الحد اليومي" : "Daily question limit reached",
      sources: [],
      cached: false,
      remainingToday: 0,
      limitReached: true,
    };
  }

  const [details, webItems] = await Promise.all([
    input.googlePlaceId && deps.placesService?.fetchPlaceDetails
      ? deps.placesService.fetchPlaceDetails(input.googlePlaceId, lang).catch(() => null)
      : Promise.resolve(null),
    deps.liveSearch
      ? deps.liveSearch(`"${input.name}" ${input.city ?? ""} ${input.question}`).catch(() => [])
      : Promise.resolve([]),
  ]);

  const webSnippets = webItems.slice(0, 4).map((w) => ({
    title: w.title,
    url: w.url,
    snippet: w.snippet.slice(0, 220),
  }));

  if (!deps.model) {
    const det = buildDeterministicPlaceAnswer(input, details, webSnippets);
    placeAskCache.set(cacheKey, det, 6 * 60 * 60_000, now.getTime());
    return { ...det, cached: false, remainingToday: quota.remaining };
  }

  try {
    const system = [
      "You are Sophia, a truthful local place assistant.",
      "Answer the user's question about the place ONLY using the provided verified evidence (Google Places attributes, reviews, opening hours, website, and web snippets).",
      "NEVER invent, assume, or guess facts that are not in the evidence. If the evidence does not answer the question, explicitly say you don't know and suggest calling or checking their website.",
      'Return ONLY valid JSON: { "answer": string (1-3 concise sentences in the requested language), "confidence": "high"|"medium"|"low", "confidenceReason": string (short reason in the requested language) }.',
      "Use 'high' ONLY when official listing attributes or multiple clear reviews confirm it; 'medium' when inferred from one review or a web snippet; 'low' when unverified or unknown.",
    ].join(" ");

    const userPayload = JSON.stringify({
      language: lang === "ar" ? "Arabic" : "English",
      question: input.question.trim(),
      place: {
        name: input.name,
        address: details?.address ?? input.address ?? null,
        category: input.category ?? null,
        rating: details?.rating ?? input.rating ?? null,
        ratingCount: details?.ratingCount ?? null,
        priceLevel: details?.priceLevel ?? input.priceLevel ?? null,
        openingHours: details?.openingHours?.length ? details.openingHours : input.openingHours ? [input.openingHours] : [],
        editorialSummary: details?.editorialSummary ?? null,
        attributes: details?.attributes ?? {},
        reviews: (details?.reviews ?? []).slice(0, 4).map((r) => ({ rating: r.rating, text: r.text.slice(0, 240) })),
      },
      webSnippets,
    });

    const raw = await deps.model({
      purpose: "horizon_place_ask",
      system,
      user: userPayload,
      maxTokens: 320,
    });

    const parsed = JSON.parse(raw) as {
      answer?: string;
      confidence?: string;
      confidenceReason?: string;
    };
    const answer = typeof parsed.answer === "string" && parsed.answer.trim() ? parsed.answer.trim() : null;
    if (!answer) throw new Error("Empty model answer");

    const confidence: "high" | "medium" | "low" =
      parsed.confidence === "high" || parsed.confidence === "medium" || parsed.confidence === "low"
        ? parsed.confidence
        : "low";
    const confidenceReason =
      typeof parsed.confidenceReason === "string" && parsed.confidenceReason.trim()
        ? parsed.confidenceReason.trim()
        : lang === "ar"
          ? "استناداً إلى البيانات المتاحة"
          : "Based on available listing data";

    const sources: PlaceAskSource[] = [];
    if (details) {
      sources.push({
        title: lang === "ar" ? "تفاصيل خرائط جوجل" : "Google Places",
        url: details.mapsUrl ?? input.mapsUrl ?? null,
        kind: "google_places",
      });
      if (details.reviews.length > 0) {
        sources.push({
          title: lang === "ar" ? `مراجعات الزوار (${details.reviews.length})` : `Visitor reviews (${details.reviews.length})`,
          url: details.mapsUrl ?? input.mapsUrl ?? null,
          kind: "reviews",
        });
      }
    }
    if (details?.website || input.website) {
      sources.push({
        title: lang === "ar" ? "الموقع الرسمي" : "Official website",
        url: details?.website ?? input.website ?? null,
        kind: "website",
      });
    }
    for (const s of webSnippets.slice(0, 2)) {
      sources.push({ title: s.title, url: s.url, kind: "web" });
    }

    const resObj: Omit<PlaceAskResponse, "cached" | "remainingToday"> = {
      answer,
      confidence,
      confidenceReason,
      sources,
    };
    placeAskCache.set(cacheKey, resObj, 6 * 60 * 60_000, now.getTime());
    return { ...resObj, cached: false, remainingToday: quota.remaining };
  } catch {
    const det = buildDeterministicPlaceAnswer(input, details, webSnippets);
    placeAskCache.set(cacheKey, det, 6 * 60 * 60_000, now.getTime());
    return { ...det, cached: false, remainingToday: quota.remaining };
  }
}

// ---------------------------------------------------------------------------
// 2. Conversational, Budget-Aware Smart Day Plan (LOW COST)
// ---------------------------------------------------------------------------

export type SmartPlanChatStop = {
  itemId: string;
  title: string;
  category: string;
  neighborhood: string;
  costLabel: string;
  why: string;
};

export type SmartPlanChatResponse = {
  reply: string;
  stops: SmartPlanChatStop[];
  parsedBudget: ParsedBudget | null;
  followUpSuggestions: string[];
  remainingToday: number;
  dailyLimit: number;
  limitReached?: boolean;
};

export type SmartPlanChatInput = {
  userId: string;
  document: HorizonEditionDocument;
  hiddenPlaces?: HiddenHorizonPlace[];
  message: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  lang?: "en" | "ar";
};

function selectGroundedCandidates(
  items: HorizonItem[],
  message: string,
  parsedBudget: ParsedBudget | null,
): HorizonItem[] {
  const q = message.toLowerCase();
  const wantsFood = /(food|eat|hungry|lunch|dinner|breakfast|snack|shawarma|falafel|coffee|cafe|مطعم|أكل|اكل|طعام|قهوة|فطور|غداء|عشاء)/i.test(q);
  const wantsCalm = /(calm|quiet|chill|relax|read|work|solo|هادئ|هدوء|راحة|قراءة|دراسة)/i.test(q);
  const wantsOutdoor = /(outdoor|park|walk|fresh air|nature|حديقة|مشي|خارجي|طبيعة)/i.test(q);
  const wantsFree = parsedBudget?.localAmount === 0 || /(free|مجاني|مجاناً)/i.test(q);

  const scored = items.map((item) => {
    let score = 0;
    if (parsedBudget) {
      if (item.costs.isFree) score += 3;
      else if (item.costs.totalMin <= parsedBudget.localAmount) score += 4;
      else if (item.costs.totalMin <= parsedBudget.localAmount * 1.35) score += 1.5;
      else score -= 3;
    }
    if (wantsFood && (item.category === "food" || item.tags.includes("cafe") || item.tags.includes("restaurant"))) score += 4;
    if (wantsCalm && (item.category === "culture" || item.tags.includes("cafe") || item.tags.includes("calm"))) score += 3;
    if (wantsOutdoor && (!item.indoor || item.category === "outdoors")) score += 3;
    if (wantsFree && item.costs.isFree) score += 5;
    if (item.openNow === true) score += 1;
    if (typeof item.rating === "number" && item.rating >= 4.2) score += 1;
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score || a.item.costs.totalMin - b.item.costs.totalMin);
  return scored.slice(0, 8).map((s) => s.item);
}

function buildDeterministicPlanReply(
  candidates: HorizonItem[],
  parsedBudget: ParsedBudget | null,
  lang: "en" | "ar",
  cityName: string,
  currency: string,
): Omit<SmartPlanChatResponse, "remainingToday" | "dailyLimit" | "limitReached"> {
  const picks = candidates.slice(0, 3);
  const stops: SmartPlanChatStop[] = picks.map((item) => {
    const c = lang === "ar" ? item.ar : item.en;
    return {
      itemId: item.id,
      title: c.title,
      category: item.category,
      neighborhood: c.neighborhood,
      costLabel: lang === "ar" ? item.costs.labelAr : item.costs.labelEn,
      why: c.whyToday || c.summary,
    };
  });

  if (stops.length === 0) {
    return {
      reply:
        lang === "ar"
          ? `لم أجد أماكن قريبة مسجّلة في ${cityName} تطابق هذه الميزانية حالياً. هل ترغب أن أوسّع الخيارات قليلاً أو أبحث عن أماكن مجانية؟`
          : `I couldn't find nearby spots in ${cityName} that fit that exact budget right now. Want me to check free spots or widen the budget slightly?`,
      stops: [],
      parsedBudget,
      followUpSuggestions:
        lang === "ar"
          ? ["أماكن مجانية قريبة", "ميزانية تحت 5 دنانير", "مقهى هادئ"]
          : ["Free spots nearby", `Under 5 ${currency}`, "Quiet cafe"],
    };
  }

  const budgetNoteEn = parsedBudget
    ? `Keeping it around ${parsedBudget.amount} ${parsedBudget.currency}${parsedBudget.currency !== parsedBudget.localCurrency ? ` (≈ ${parsedBudget.localAmount} ${parsedBudget.localCurrency})` : ""}: `
    : "";
  const budgetNoteAr = parsedBudget
    ? `ضمن ميزانية ${parsedBudget.amount} ${parsedBudget.currency}${parsedBudget.currency !== parsedBudget.localCurrency ? ` (≈ ${parsedBudget.localAmount} ${parsedBudget.localCurrency})` : ""}: `
    : "";

  const reply =
    lang === "ar"
      ? `${budgetNoteAr}هذه أفضل الخيارات الحقيقية القريبة في ${cityName} الآن. هل تفضل مكاناً داخلياً هادئاً أم جولة سريعة بالخارج؟`
      : `${budgetNoteEn}Here are the best real nearby spots in ${cityName} that fit right now. Would you prefer something quiet indoors, or a quick bite on the go?`;

  return {
    reply,
    stops,
    parsedBudget,
    followUpSuggestions:
      lang === "ar"
        ? ["خيار أرخص أو مجاني", "أريد مكاناً هادئاً للجلوس", "أضف محطة قهوة"]
        : ["Something cheaper or free", "Prefer a quiet sit-down spot", "Add a coffee stop"],
  };
}

export async function chatSmartPlan(
  deps: Pick<HorizonDeps, "model" | "now">,
  input: SmartPlanChatInput,
): Promise<SmartPlanChatResponse> {
  const now = deps.now?.() ?? new Date();
  const lang = input.lang === "ar" ? "ar" : "en";
  const currency = input.document.city.currency || currencyForCountry(input.document.city.countryCode);
  const cityName = lang === "ar" ? input.document.city.nameAr : input.document.city.nameEn;

  const visibleItems = input.hiddenPlaces?.length
    ? input.document.items.filter((it) => !isPlaceHidden(it, input.hiddenPlaces!))
    : input.document.items;

  const parsedBudget = parseBudgetFromText(input.message, currency);
  const normMsg = input.message.trim().toLowerCase().replace(/\s+/g, " ");
  const historyLen = input.history?.length ?? 0;
  const cacheKey = historyLen === 0 ? `${lang}:${input.document.city.key}:${normMsg}` : null;

  if (cacheKey) {
    const cached = planChatCache.get(cacheKey, now.getTime());
    if (cached) {
      // Filter out any newly hidden places from cached stops
      const visibleIds = new Set(visibleItems.map((i) => i.id));
      return {
        ...cached,
        stops: cached.stops.filter((s) => visibleIds.has(s.itemId)),
        remainingToday: planChatQuota.remaining(input.userId, now),
        dailyLimit: PLAN_CHAT_DAILY_LIMIT,
      };
    }
  }

  const quota = planChatQuota.consume(input.userId, now);
  if (!quota.allowed) {
    return {
      reply:
        lang === "ar"
          ? "وصلتَ إلى الحد اليومي لمحادثة مخطّط اليوم (12 رسالة يومياً) للحفاظ على سرعة الخدمة. يمكنك العودة غداً أو تصفّح الأماكن القريبة مباشرة!"
          : "You've reached today's Day Plan chat limit (12 messages/day) to keep the service fast and affordable. Come back tomorrow, or browse the nearby places directly!",
      stops: [],
      parsedBudget,
      followUpSuggestions: [],
      remainingToday: 0,
      dailyLimit: PLAN_CHAT_DAILY_LIMIT,
      limitReached: true,
    };
  }

  const candidates = selectGroundedCandidates(visibleItems, input.message, parsedBudget);

  if (!deps.model || candidates.length === 0) {
    const det = buildDeterministicPlanReply(candidates, parsedBudget, lang, cityName, currency);
    if (cacheKey) planChatCache.set(cacheKey, det, 30 * 60_000, now.getTime());
    return { ...det, remainingToday: quota.remaining, dailyLimit: PLAN_CHAT_DAILY_LIMIT };
  }

  try {
    const system = [
      "You are Sophia, a warm, budget-savvy local day planner.",
      "ONLY recommend places from the provided 'places' list using their exact 'id' — NEVER invent venues.",
      "If the user has a tight budget (e.g. 2 JD or $5), pick the cheapest real places that fit, be honest about estimated costs (≈ … estimated), and suggest practical tips (like street food, free parks, or sharing).",
      "Keep replies short (2-3 sentences), friendly, and end with 1 helpful follow-up question.",
      "Never mention religious holidays or fasting.",
      'Return ONLY valid JSON: { "reply": string, "stopIds": string[] (1 to 3 exact ids from places), "stopReasons": Record<string, string>, "followUpSuggestions": string[] (2-3 short chips) }.',
    ].join(" ");

    const compactPlaces = candidates.map((p) => ({
      id: p.id,
      title: lang === "ar" ? p.ar.title : p.en.title,
      category: p.category,
      neighborhood: lang === "ar" ? p.ar.neighborhood : p.en.neighborhood,
      cost: lang === "ar" ? p.costs.labelAr : p.costs.labelEn,
      minCost: p.costs.totalMin,
      isFree: p.costs.isFree,
      indoor: p.indoor,
      openNow: p.openNow ?? null,
    }));

    const trimmedHistory = (input.history ?? []).slice(-4).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 240),
    }));

    const raw = await deps.model({
      purpose: "horizon_plan_chat",
      system,
      user: JSON.stringify({
        language: lang === "ar" ? "Arabic" : "English",
        city: cityName,
        currency,
        weather: {
          tempC: input.document.weather.tempC,
          recommendation: input.document.weather.recommendation,
        },
        parsedBudget,
        history: trimmedHistory,
        userMessage: input.message.trim().slice(0, 320),
        places: compactPlaces,
      }),
      maxTokens: 380,
    });

    const parsed = JSON.parse(raw) as {
      reply?: string;
      stopIds?: string[];
      stopReasons?: Record<string, string>;
      followUpSuggestions?: string[];
    };
    const reply = typeof parsed.reply === "string" && parsed.reply.trim() ? parsed.reply.trim() : null;
    if (!reply) throw new Error("Empty plan chat reply");

    const byId = new Map(candidates.map((c) => [c.id, c]));
    const stops: SmartPlanChatStop[] = [];
    for (const id of Array.isArray(parsed.stopIds) ? parsed.stopIds.slice(0, 3) : []) {
      const item = byId.get(id);
      if (!item) continue;
      const c = lang === "ar" ? item.ar : item.en;
      stops.push({
        itemId: item.id,
        title: c.title,
        category: item.category,
        neighborhood: c.neighborhood,
        costLabel: lang === "ar" ? item.costs.labelAr : item.costs.labelEn,
        why: (parsed.stopReasons?.[id] || c.whyToday || c.summary).slice(0, 140),
      });
    }

    const followUpSuggestions = Array.isArray(parsed.followUpSuggestions)
      ? parsed.followUpSuggestions
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .slice(0, 3)
      : [];

    const out: Omit<SmartPlanChatResponse, "remainingToday" | "dailyLimit" | "limitReached"> = {
      reply,
      stops,
      parsedBudget,
      followUpSuggestions,
    };
    if (cacheKey) planChatCache.set(cacheKey, out, 30 * 60_000, now.getTime());
    return { ...out, remainingToday: quota.remaining, dailyLimit: PLAN_CHAT_DAILY_LIMIT };
  } catch {
    const det = buildDeterministicPlanReply(candidates, parsedBudget, lang, cityName, currency);
    if (cacheKey) planChatCache.set(cacheKey, det, 30 * 60_000, now.getTime());
    return { ...det, remainingToday: quota.remaining, dailyLimit: PLAN_CHAT_DAILY_LIMIT };
  }
}
