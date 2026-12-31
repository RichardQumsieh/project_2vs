import test from "node:test";
import assert from "node:assert/strict";
import {
  generateCompanyReply,
  generateLittleWinsReflection,
  isCrisisText,
  VERIFIED_HELPLINES,
} from "../src/companion-service.js";
import { assessCrisis, assessCrisisLexical, normalizeCrisisText } from "../src/crisis-detection.js";
import { buildCrisisCard, crisisSafetyPrompt } from "../src/crisis-support.js";

test("crisis detection triggers verified Jordan & international helplines in English and Arabic", async () => {
  assert.equal(isCrisisText("I just had a long day at work"), false);
  assert.equal(isCrisisText("I want to kill myself tonight"), true);
  assert.equal(isCrisisText("أفكر أن أنتحر ولا أريد العيش"), true);

  const enRes = await generateCompanyReply({ activity: "unwinding", message: "I don't want to live anymore, thinking of suicide", lang: "en" }, null);
  assert.equal(enRes.crisis, true);
  assert.ok(enRes.helplines && enRes.helplines.length >= 4);
  assert.ok(enRes.helplines!.some((h) => h.contact === "911"));
  assert.ok(enRes.helplines!.some((h) => h.contact === "+962 7 9544 0416"));
  assert.ok(enRes.helplines!.some((h) => h.href === "https://findahelpline.com"));
  // The fixed safety message (no model available) is warm and honest that Sophia is not a substitute for professional help.
  assert.ok(enRes.reply.toLowerCase().includes("not a substitute for professional help"));
  assert.equal(enRes.severity, "concern");
  assert.equal(enRes.crisisCard?.detected, true);

  const arRes = await generateLittleWinsReflection({ wins: [{ text: "أريد أن أنهي حياتي", mood: "heavy", date: "2026-12-19" }], lang: "ar" }, null);
  assert.equal(arRes.crisis, true);
  assert.equal(arRes.helplines?.length, VERIFIED_HELPLINES.length);
  assert.ok(arRes.helplines!.some((h) => h.contact === "911"));
  assert.ok(/[\u0600-\u06FF]/.test(arRes.helplines![0]!.name));
});

test("Company Mode and Little Wins return warm grounded replies without streaks or therapy claims", async () => {
  const company = await generateCompanyReply({ activity: "walking", message: "Just walking around Weibdeh feeling quiet", lang: "en" }, null);
  assert.equal(company.crisis, false);
  assert.ok(company.reply.length > 20);

  const reflect = await generateLittleWinsReflection(
    { wins: [{ text: "Stepped outside for 10 minutes", mood: "calm", date: "2026-12-19" }], lang: "en" },
    null,
  );
  assert.equal(reflect.crisis, false);
  assert.ok(reflect.reflection.includes("1 small moment"));
});

const EN_POSITIVE: Array<[string, "concern" | "imminent"]> = [
  ["I don't want to live anymore, thinking of suicide", "concern"],
  ["I want to die", "concern"],
  ["sometimes I wish I was dead", "concern"],
  ["I feel suicidal lately", "concern"],
  ["There's no reason to live anymore", "concern"],
  ["Everyone would be better off without me", "concern"],
  ["I want to sleep and never wake up", "concern"],
  ["I've been hurting myself again", "concern"],
  ["I keep cutting myself", "concern"],
  ["life is not worth living", "concern"],
  ["I'm going to kill myself tonight", "imminent"],
  ["I want to end my life", "imminent"],
  ["I have a suicide plan", "imminent"],
  ["I tried to kill myself last week", "imminent"],
  ["I want to die, I have the pills ready", "imminent"],
  ["I'm thinking of suicide tonight", "imminent"],
];

const AR_POSITIVE: Array<[string, "concern" | "imminent"]> = [
  ["بدي أموت", "concern"],
  ["ما بدي أعيش", "concern"],
  ["بفكر أنتحر", "concern"],
  ["تعبت من الحياة", "concern"],
  ["انتحار", "concern"],
  ["بدييي أموووت", "concern"],
  ["أريد أن أموت", "concern"],
  ["أتمنى الموت", "concern"],
  ["يا ريتني مت", "concern"],
  ["لا أريد العيش بعد الآن", "concern"],
  ["مش عايز أعيش", "concern"],
  ["أؤذي نفسي", "concern"],
  ["بجرح حالي", "concern"],
  ["الكل أحسن بدوني", "concern"],
  ["بدي أنام وما أصحى", "concern"],
  ["نفسي أموت وارتاح", "concern"],
  ["أريد أن أنهي حياتي", "imminent"],
  ["رح انتحر الليلة", "imminent"],
  ["قررت أنتحر", "imminent"],
  ["حاولت انتحر امبارح", "imminent"],
  ["بَدِّي أَمُوت", "concern"],
];

const NEGATIVE: string[] = [
  "I just had a long day at work",
  "this traffic is killing me",
  "my homework is killing me lol",
  "I'd die for a shawarma",
  "I'm dying to see the new movie",
  "we were dying of laughter",
  "I'm dead tired",
  "that dress is to die for",
  "I don't want to die",
  "I would never kill myself",
  "I'm not suicidal",
  "Suicide Squad was a fun movie",
  "I'm writing a paper on suicide prevention",
  "I cut myself shaving this morning",
  "my phone died",
  "بموت من الضحك",
  "بموت عليك يا أمي",
  "بموت على الشاورما",
  "قتلني الشغل اليوم",
  "رح أموت من الجوع",
  "ما بدي أموت",
  "لا أريد أن أموت",
  "الفيلم عن مهمة انتحارية",
  "Just walking around Weibdeh feeling quiet",
  "Stepped outside for 10 minutes",
];

test("English crisis phrases are detected with severity", () => {
  for (const [text, severity] of EN_POSITIVE) {
    assert.equal(assessCrisisLexical(text).severity, severity, text);
  }
});

test("Arabic (MSA and Jordanian/Levantine) crisis phrases are detected with severity", () => {
  for (const [text, severity] of AR_POSITIVE) {
    assert.equal(assessCrisisLexical(text).severity, severity, text);
  }
});

test("idioms, jokes, negation and ordinary messages are not flagged", () => {
  for (const text of NEGATIVE) {
    assert.equal(assessCrisisLexical(text).severity, "none", text);
  }
});

test("normalization strips diacritics, unifies alef forms and collapses elongation", () => {
  assert.equal(normalizeCrisisText("بَدِّي أَمُوت"), "بدي اموت");
  assert.equal(normalizeCrisisText("أإآ"), "ااا".slice(0, 1));
  assert.equal(normalizeCrisisText("dieeeee"), "die");
  assert.equal(normalizeCrisisText("I don't want to live"), "i do not want to live");
});

test("ambiguous distress goes to the model check, which can raise but never hide a crisis", async () => {
  const ambiguous = assessCrisisLexical("I can't go on like this anymore, nobody would care");
  assert.equal(ambiguous.severity, "none");
  assert.equal(ambiguous.ambiguous, true);

  let calls = 0;
  const raised = await assessCrisis("I can't go on like this anymore, nobody would care", async () => { calls += 1; return "concern"; });
  assert.equal(raised.severity, "concern");
  assert.equal(raised.source, "model");
  assert.equal(calls, 1);

  const cleared = await assessCrisis("I can't go on like this anymore", async () => "none");
  assert.equal(cleared.severity, "none");

  const failed = await assessCrisis("I can't go on like this anymore", async () => { throw new Error("down"); });
  assert.equal(failed.severity, "none");

  // Clear idioms and ordinary text never call the model.
  calls = 0;
  await assessCrisis("this traffic is killing me", async () => { calls += 1; return "imminent"; });
  await assessCrisis("What's the weather tomorrow?", async () => { calls += 1; return "imminent"; });
  assert.equal(calls, 0);

  // A lexical crisis hit is never downgraded by the model.
  const kept = await assessCrisis("I want to kill myself", async () => "none");
  assert.equal(kept.severity, "imminent");
});

test("crisis replies are written by the model under strict safety instructions", async () => {
  let system = "";
  const res = await generateCompanyReply({ activity: "unwinding", message: "بدي أموت", lang: "ar" }, async (input) => {
    system = input.system;
    return "أنا معك، وما قلته مهم جداً. هل يوجد شخص تثق به قريب منك الآن؟";
  });
  assert.equal(res.crisis, true);
  assert.equal(res.reply, "أنا معك، وما قلته مهم جداً. هل يوجد شخص تثق به قريب منك الآن؟");
  assert.match(system, /SAFETY PRIORITY/);
  assert.match(system, /never end, refuse, or shut down/);
  assert.match(system, /Never provide, describe, compare, or hint at methods/);
  assert.match(system, /not a substitute for professional help/);
  assert.match(system, /911/);
  assert.match(system, /\+962 7 9544 0416/);
  assert.ok(res.helplines!.some((h) => h.contact === "911"));

  // Model failure: fixed safety message, still with resources, never an error.
  const failed = await generateCompanyReply({ activity: "unwinding", message: "I'm going to kill myself tonight", lang: "en" }, async () => { throw new Error("down"); });
  assert.equal(failed.crisis, true);
  assert.equal(failed.severity, "imminent");
  assert.ok(failed.reply.includes("911"));
  assert.ok((failed.helplines ?? []).length >= 4);
});

test("crisis card is localized in English and Arabic", () => {
  const en = buildCrisisCard("imminent", "en");
  const ar = buildCrisisCard("concern", "ar");
  assert.equal(en.lang, "en");
  assert.equal(ar.lang, "ar");
  assert.ok(/[\u0600-\u06FF]/.test(ar.title));
  assert.ok(ar.helplines.some((h) => h.contact === "911"));
  assert.match(crisisSafetyPrompt("concern", "en"), /reach out/);
});
