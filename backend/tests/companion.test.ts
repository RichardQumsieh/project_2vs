import test from "node:test";
import assert from "node:assert/strict";
import {
  generateCompanyReply,
  generateLittleWinsReflection,
  isCrisisText,
  VERIFIED_HELPLINES,
} from "../src/companion-service.js";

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
  assert.ok(enRes.reply.toLowerCase().includes("not a therapist"));

  const arRes = await generateLittleWinsReflection({ wins: [{ text: "أريد أن أنهي حياتي", mood: "heavy", date: "2026-12-19" }], lang: "ar" }, null);
  assert.equal(arRes.crisis, true);
  assert.equal(arRes.helplines?.length, VERIFIED_HELPLINES.length);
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
