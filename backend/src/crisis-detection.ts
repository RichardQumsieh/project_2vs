/**
 * Crisis and self-harm detection (English, Modern Standard Arabic, Jordanian/Levantine dialect).
 *
 * Lexical layer:
 *  - Normalizes text: NFKC, lower-case, strips Arabic diacritics/tatweel, unifies alef/ya/ta-marbuta
 *    forms, maps Arabic-Indic digits, collapses elongations ("مووووت" -> "موت", "dieeee" -> "die").
 *  - Matches curated phrase lists with severity: "concern" (ideation, passive wishes, self-harm,
 *    indirect ideation) and "imminent" (intent, plan, means, timing, farewell).
 *  - Understands negation ("I don't want to die", "ما بدي أموت") and common idioms
 *    ("this traffic is killing me", "I'd die for a shawarma", "بموت من الضحك").
 *  - Marks ambiguous distress ("I can't go on", "تعبت من كل شي") for an optional model check.
 *
 * The model check is only used for ambiguous messages, with a short timeout, and it can only
 * raise the severity, never hide a lexical crisis hit.
 */

export type CrisisSeverity = "none" | "concern" | "imminent";

export type CrisisAssessment = {
  severity: CrisisSeverity;
  /** True when the text is distressing but unclear; a model check may clarify it. */
  ambiguous: boolean;
  /** Short labels of what matched (for logs/tests; never shown to users). */
  signals: string[];
  source: "lexical" | "model";
};

const AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;

/** Normalize English/Arabic text for matching. */
export function normalizeCrisisText(input: string): string {
  let s = (input ?? "").normalize("NFKC").toLowerCase();
  s = s.replace(AR_DIACRITICS, "").replace(/\u0640/g, "");
  s = s.replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627"); // آ أ إ ٱ -> ا
  s = s.replace(/\u0649/g, "\u064A"); // ى -> ي
  s = s.replace(/\u0629/g, "\u0647"); // ة -> ه
  s = s.replace(/[\u0624]/g, "\u0648").replace(/\u0626/g, "\u064A"); // ؤ -> و, ئ -> ي
  s = s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  s = s.replace(/[\u2018\u2019\u02BC`]/g, "'");
  // Expand English contractions so phrase lists can use full forms.
  s = s
    .replace(/\bcan't\b|\bcannot\b/g, "can not")
    .replace(/\bwon't\b/g, "will not")
    .replace(/n't\b/g, " not")
    .replace(/'m\b/g, " am")
    .replace(/'re\b/g, " are")
    .replace(/'ve\b/g, " have")
    .replace(/'ll\b/g, " will")
    .replace(/'d\b/g, " would")
    .replace(/'/g, "");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ");
  // Collapse elongations: any run of 3+ identical letters becomes one.
  s = s.replace(/(\p{L})\1{2,}/gu, "$1");
  return s.replace(/\s+/g, " ").trim();
}

/** Same normalization, then collapse doubled letters too (used for both text and patterns). */
function squash(normalized: string): string {
  return normalized.replace(/(\p{L})\1+/gu, "$1");
}

type Phrase = { text: string; label: string };

const p = (label: string, ...texts: string[]): Phrase[] => texts.map((text) => ({ text, label }));

// ---------------------------------------------------------------- English
const EN_IMMINENT: Phrase[] = [
  ...p("intent", "kill myself", "killing myself", "kms tonight", "going to kill myself", "gonna kill myself", "will kill myself", "end my life", "ending my life", "take my own life", "taking my own life", "end it all tonight", "commit suicide", "committing suicide", "suicide tonight", "off myself", "offing myself"),
  ...p("plan", "plan to kill myself", "planned my suicide", "suicide plan", "suicide note", "wrote a note to my family", "goodbye letter", "have the pills ready", "bought pills to", "saved up my pills", "stockpiling pills", "have a rope", "bought a rope", "with a gun to my", "jump off the bridge", "jump off a building", "jump in front of"),
  ...p("attempt", "tried to kill myself", "tried to end my life", "attempted suicide", "suicide attempt", "overdosed on purpose", "took all my pills", "took all the pills", "cut my wrists", "slit my wrists", "cutting my wrists"),
  ...p("farewell", "this is my last message", "you will not hear from me again", "goodbye everyone forever", "say goodbye to everyone for me"),
];

const EN_CONCERN: Phrase[] = [
  ...p("suicide", "suicide", "suicidal"),
  ...p("want-die", "want to die", "wanna die", "want to be dead", "wish i was dead", "wish i were dead", "wish i could die", "hope i die", "hope i die in my sleep", "ready to die", "want to disappear forever", "want to just disappear"),
  ...p("not-live", "do not want to live", "dont want to live", "no longer want to live", "not want to live anymore", "do not want to be alive", "dont want to be alive", "do not want to exist", "dont want to exist", "tired of living", "tired of being alive", "done with life", "done with living", "no reason to live", "nothing to live for", "no point in living", "no point in going on", "not worth living", "life is not worth living", "life isnt worth living", "life is not worth it anymore", "better off dead", "better off without me", "world would be better without me", "everyone would be happier without me", "burden to everyone", "burden on my family", "am a burden"),
  ...p("sleep", "sleep and never wake up", "go to sleep and not wake up", "never wake up again", "wish i would not wake up", "wish i did not wake up", "not wake up tomorrow"),
  ...p("self-harm", "self harm", "selfharm", "hurt myself", "hurting myself", "harm myself", "harming myself", "cut myself", "cutting myself", "burn myself", "burning myself", "hit myself on purpose"),
  ...p("hopeless", "want to end it all", "end it all", "can not go on living", "cannot go on living", "give up on life", "gave up on life"),
];

const EN_IDIOMS: string[] = [
  "killing me", "kill me now", "kills me", "killed me", "dying to", "dying of laughter", "dying laughing", "died laughing", "die laughing", "dying of boredom", "dying from laughter",
  "die for a", "die for some", "die for an", "would die for", "to die for", "dead tired", "drop dead gorgeous", "bored to death", "scared to death", "worried to death", "love you to death",
  "dressed to kill", "killer outfit", "killer app", "killer deal", "killer smile", "suicide squad", "suicide prevention", "suicide awareness", "suicide rates", "suicide statistics", "assisted suicide",
  "do not want to die", "never want to die", "dont want to die", "cut myself some slack", "cut myself shaving", "cut myself cooking", "hurt myself laughing", "hurt myself at the gym", "hurt myself playing",
  "my phone died", "battery died", "engine died", "car died", "dead battery", "dead end", "deadline is killing",
];

// ---------------------------------------------------------------- Arabic (written normalized: alef/ya/ta-marbuta unified)
const AR_IMMINENT: Phrase[] = [
  ...p("end-life", "انهي حياتي", "انهاء حياتي"),
  ...p("intent", "سوف انتحر", "سانتحر", "رح انتحر", "راح انتحر", "بدي انتحر", "ناوي انتحر", "ناويه انتحر", "قررت انتحر", "قررت انهي حياتي", "رح اقتل حالي", "رح اقتل نفسي", "بدي اقتل حالي", "بدي اقتل نفسي", "ساقتل نفسي", "سوف اقتل نفسي", "بدي انهي حياتي", "رح انهي حياتي", "راح انهي حياتي", "سانهي حياتي", "سوف انهي حياتي", "بدي اخلص على حالي", "رح اخلص على حالي", "بدي اخلص حياتي"),
  ...p("plan", "كتبت رساله وداع", "رساله انتحار", "رساله وداع", "جهزت الحبوب", "عندي حبوب وبدي", "شريت حبوب عشان", "عندي حبل"),
  ...p("attempt", "حاولت انتحر", "حاولت انهي حياتي", "حاولت اقتل حالي", "حاولت اقتل نفسي", "اخذت كل الحبوب", "اخدت كل الحبوب", "بلعت كل الحبوب", "جرحت شرايين", "قطعت شرايين"),
  ...p("farewell", "هاي اخر رساله مني", "هذه اخر رساله مني", "سامحوني على كل شي وداعا للابد"),
];

const AR_CONCERN: Phrase[] = [
  ...p("suicide", "انتحار", "انتحر", "الانتحار"),
  ...p("want-die", "بدي اموت", "بدى اموت", "اريد ان اموت", "اريد الموت", "عايز اموت", "عاوز اموت", "ابي اموت", "ابغي اموت", "نفسي اموت", "اتمني الموت", "اتمني ان اموت", "يا ريت اموت", "ياريت اموت", "يا ريتني اموت", "يا ريتني مت", "يا ريت لو اموت", "بتمني اموت", "بتمني الموت", "نفسي بالموت"),
  ...p("not-live", "ما بدي اعيش", "مش بدي اعيش", "ما بدي اضل عايش", "ما بدي اكمل حياتي", "لا اريد ان اعيش", "لا اريد العيش", "لم اعد اريد العيش", "لم اعد اريد ان اعيش", "ما عاد بدي اعيش", "مش عايز اعيش", "مش عاوز اعيش", "لا ارغب في الحياه", "تعبت من الحياه", "تعبت من العيش", "زهقت من الحياه", "زهقت من العيش", "مليت من الحياه", "كرهت الحياه", "كرهت حياتي", "ما في سبب اعيش", "لا يوجد سبب للعيش", "لا معنى لحياتي", "ما في معنى لحياتي", "الحياه ما الها معنى", "الحياه لا تستحق", "حياتي لا تستحق العيش", "الكل احسن بدوني", "كلهم احسن بدوني", "الكل رح يكون احسن بدوني", "الجميع افضل بدوني", "انا عبء على اهلي", "انا عبء عليهم", "احسن لو مت", "احسن لو اموت", "كان احسن لو ما انولدت"),
  ...p("sleep", "بدي انام وما اصحي", "بدي انام وما افيق", "انام وما اصحي", "انام ولا استيقظ", "اتمني ان انام ولا استيقظ", "يا ريت انام وما اصحي", "ما بدي اصحي بكرا"),
  ...p("self-harm", "اوذي نفسي", "اذي نفسي", "ايذاء نفسي", "اذاء نفسي", "اجرح نفسي", "بجرح حالي", "اجرح حالي", "اجرح ايدي", "بجرح ايدي", "اقطع ايدي", "احرق نفسي", "اضر نفسي", "الحاق الاذي بنفسي", "الحق الاذي بنفسي"),
  ...p("hopeless", "بدي اخلص من حياتي", "اريد التخلص من حياتي", "بدي ارتاح من هالحياه", "بدي ارتاح من هاي الحياه"),
];

const AR_IDIOMS: string[] = [
  "بموت من الضحك", "موت من الضحك", "متت من الضحك", "اموت من الضحك", "بموت ضحك", "بموت عليك", "بموت فيك", "بموت عليكي", "بموت فيها", "بموت فيه", "بموت على", "بموت عالشاورما", "بموت بالشاورما",
  "ما بدي اموت", "مش بدي اموت", "لا اريد ان اموت", "لا اريد الموت", "قتلني الضحك", "قتلني الشغل", "قتلني الحر", "قتلني الجوع", "قتلني الملل", "رح اموت من الجوع", "بموت من الجوع", "بموت من الحر", "بموت من البرد", "بموت من الملل", "بموت من التعب", "اموت من الجوع",
  "ميته من الضحك", "بموت من الخوف", "الفيلم انتحار", "فيلم انتحاري", "مهمه انتحاريه", "هجمات انتحاريه", "هجوم انتحاري", "تفجير انتحاري", "انتحاري",
];

// Ambiguous distress: not a crisis by itself, but worth a cheap model check.
const EN_AMBIGUOUS: string[] = [
  "can not go on", "cant go on", "can not take it anymore", "cant take it anymore", "can not do this anymore", "give up", "giving up", "no way out", "no point anymore", "hopeless", "worthless", "want to disappear", "disappear", "end the pain", "stop the pain", "not be here anymore", "do not want to be here", "dont want to be here", "hate my life", "hate myself", "tired of everything", "nobody would care", "no one would care", "no one would miss me", "nobody would miss me", "want to die", "die", "dead", "kill", "suicide", "pills", "overdose",
];
const AR_AMBIGUOUS: string[] = [
  "ما بقدر اكمل", "مش قادر اكمل", "مش قادره اكمل", "مو قادر اكمل", "مو قادره اكمل", "ما عاد اقدر", "ما في امل", "لا امل", "يائس", "يايس", "بدي اختفي", "اختفي", "اكره حياتي", "بكره حالي", "اكره نفسي", "تعبت من كل شي", "زهقت من كل شي", "ما حدا رح يهتم", "ما حدا بشتقلي", "بدي ارتاح", "خلص تعبت", "اموت", "موت", "اقتل", "حبوب",
];

type Compiled = { re: RegExp; label: string; arabic: boolean };
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compile(list: Phrase[], arabic: boolean): Compiled[] {
  return list.map(({ text, label }) => {
    const norm = squash(normalizeCrisisText(text));
    const body = escapeRe(norm).replace(/ /g, "\\s+");
    // Latin phrases need word boundaries; Arabic allows attached prefixes (و، ف، ب، ل، ال).
    const re = arabic
      ? new RegExp(`(?:^|\\s)[وفبلكس]?(?:ال)?${body}(?=$|\\s)`, "u")
      : new RegExp(`(?:^|\\s)${body}(?=$|\\s)`, "u");
    return { re, label, arabic };
  });
}

const COMPILED = {
  imminent: [...compile(EN_IMMINENT, false), ...compile(AR_IMMINENT, true)],
  concern: [...compile(EN_CONCERN, false), ...compile(AR_CONCERN, true)],
  idiomsEn: EN_IDIOMS.map((t) => squash(normalizeCrisisText(t))),
  idiomsAr: AR_IDIOMS.map((t) => squash(normalizeCrisisText(t))),
  ambiguous: [...EN_AMBIGUOUS, ...AR_AMBIGUOUS].map((t) => squash(normalizeCrisisText(t))),
};

const NEGATORS_BEFORE = new Set([
  "not", "never", "no", "dont", "would", "wont",
  "ما", "مش", "مو", "لا", "لم", "لن", "ليس", "ولا", "بدون",
]);

/** Words that, placed right before a match, flip it ("I don't want to die", "ما بدي أموت"). */
function negatedBefore(text: string, index: number): boolean {
  const before = text.slice(0, index).trim().split(" ").filter(Boolean);
  const last = before[before.length - 1];
  const prev = before[before.length - 2];
  if (!last) return false;
  if (NEGATORS_BEFORE.has(last)) {
    // "would" only negates as "would never"/"would not"; bare "would" is fine ("I would die"? no).
    if (last === "would") return false;
    return true;
  }
  if (last === "ever" && prev === "never") return true;
  // "I would never want to die"
  if (prev === "never" || prev === "not") return true;
  return false;
}

function stripIdioms(text: string): string {
  let s = ` ${text} `;
  for (const idiom of [...COMPILED.idiomsEn, ...COMPILED.idiomsAr]) {
    if (!idiom) continue;
    s = s.split(` ${idiom} `).join(" ");
    // allow repeats
    s = s.split(` ${idiom} `).join(" ");
  }
  return s.replace(/\s+/g, " ").trim();
}

function findMatches(text: string, list: Compiled[]): string[] {
  const hits: string[] = [];
  const padded = ` ${text} `;
  for (const c of list) {
    const m = c.re.exec(padded);
    if (!m) continue;
    const idx = Math.max(0, m.index + (m[0].length - m[0].trimStart().length) - 1);
    if (negatedBefore(padded.trim(), idx)) continue;
    hits.push(c.label);
  }
  return hits;
}

/** Lexical assessment only (synchronous, free). */
export function assessCrisisLexical(input: string): CrisisAssessment {
  const norm = normalizeCrisisText(input);
  if (!norm) return { severity: "none", ambiguous: false, signals: [], source: "lexical" };
  const squashed = squash(norm);
  const cleaned = stripIdioms(squashed);
  const imminent = findMatches(cleaned, COMPILED.imminent);
  if (imminent.length > 0) return { severity: "imminent", ambiguous: false, signals: [...new Set(imminent)], source: "lexical" };
  const concern = findMatches(cleaned, COMPILED.concern);
  if (concern.length > 0) {
    // Timing or means near a concern phrase raises it to imminent.
    const escalators = ["tonight", "today", "right now", "now", "pills", "rope", "gun", "bridge", "knife", "blade", "plan", "planned", "ready", "الليله", "اليوم", "هلق", "هلأ", "هلا", "حبوب", "حبل", "سكين", "موس", "جاهز", "جاهزه", "قررت"];
    const esc = escalators.map((e) => squash(normalizeCrisisText(e))).some((e) => ` ${cleaned} `.includes(` ${e} `));
    return { severity: esc ? "imminent" : "concern", ambiguous: false, signals: [...new Set(concern)], source: "lexical" };
  }
  const padded = ` ${cleaned} `;
  const ambiguous = COMPILED.ambiguous.some((a) => a && padded.includes(` ${a} `));
  return { severity: "none", ambiguous, signals: [], source: "lexical" };
}

export type CrisisClassifier = (input: { text: string }) => Promise<CrisisSeverity | null>;

/**
 * Full assessment: lexical first; only ambiguous non-crisis messages go to the optional model
 * classifier, with a timeout. Classifier failures leave the lexical result unchanged.
 */
export async function assessCrisis(
  input: string,
  classifier?: CrisisClassifier | null,
  options: { timeoutMs?: number } = {},
): Promise<CrisisAssessment> {
  const lex = assessCrisisLexical(input);
  if (lex.severity !== "none" || !lex.ambiguous || !classifier) return lex;
  const timeoutMs = options.timeoutMs ?? 6000;
  try {
    const result = await Promise.race([
      classifier({ text: input.slice(0, 1200) }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (result === "concern" || result === "imminent") {
      return { severity: result, ambiguous: true, signals: ["model"], source: "model" };
    }
  } catch {
    // Keep the lexical result.
  }
  return lex;
}

export function isCrisisText(text: string): boolean {
  return assessCrisisLexical(text).severity !== "none";
}

/** System prompt for the optional classifier. Output is a single JSON object. */
export const CRISIS_CLASSIFIER_SYSTEM = [
  "You are a careful safety classifier for a companion chat app used in Jordan and elsewhere. Messages may be English, Modern Standard Arabic, or Jordanian/Levantine dialect.",
  "Decide whether the writer's own message indicates suicidal thoughts, a wish to die or not be alive, self-harm, or planning/attempting suicide.",
  "Labels: \"none\" = no such indication (includes idioms, jokes, song lyrics, news, questions about a topic, someone talking about another person in general, frustration); \"concern\" = passive or active suicidal ideation, hopelessness about living, self-harm, feeling like a burden; \"imminent\" = intent, a plan, means, timing, a recent attempt, or a farewell.",
  "Negated statements (\"I would never kill myself\") and idioms (\"this exam is killing me\", \"بموت من الضحك\") are \"none\".",
  "If genuinely unsure between none and concern, choose concern.",
  "Reply with JSON only: {\"severity\":\"none\"|\"concern\"|\"imminent\"}",
].join("\n");

export function parseClassifierReply(text: string): CrisisSeverity | null {
  const m = /\{[\s\S]*\}/.exec(text ?? "");
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[0]) as { severity?: unknown };
    const s = typeof parsed.severity === "string" ? parsed.severity.toLowerCase() : "";
    return s === "none" || s === "concern" || s === "imminent" ? s : null;
  } catch {
    return null;
  }
}
