import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { avatarSystemPrompt, screenAvatarRequest } from "../src/sophia-avatar.js";
import { agentSystemPrompt, languageRule } from "../src/sophia-prompt.js";

describe("Sophia reply language", () => {
  it("asks for Modern Standard Arabic when the app is in Arabic", () => {
    assert.match(languageRule("ar"), /Modern Standard Arabic/);
    assert.match(languageRule("en"), /English/);
    assert.equal(languageRule(null), "");
  });

  it("puts the rule in the agent and avatar prompts", () => {
    const agent = agentSystemPrompt({ memory: [], summary: null, appState: { language: "ar" }, mediaEnabled: false });
    assert.match(agent, /app language to Arabic/);
    assert.doesNotMatch(agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: false }), /LANGUAGE:/);
    assert.match(avatarSystemPrompt([], "", "ar"), /Modern Standard Arabic/);
  });

  it("accepts only en or ar as the avatar turn language", () => {
    assert.deepEqual(screenAvatarRequest({ text: "مرحبا", language: "ar" }), { ok: true, text: "مرحبا", language: "ar" });
    assert.deepEqual(screenAvatarRequest({ text: "hi" }), { ok: true, text: "hi" });
    assert.equal(screenAvatarRequest({ text: "hi", language: "fr" }).ok, false);
  });
});
