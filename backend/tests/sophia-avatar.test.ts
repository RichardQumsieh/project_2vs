import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { composeAvatarTurn, parseAvatarModelJson, ruleReply, screenAvatarRequest, sentimentActions, avatarSystemPrompt } from "../src/sophia-avatar.js";
import { decryptMemoryText, encryptMemoryText, extractMemory } from "../src/sophia-memory.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("sophia avatar turn", () => {
  it("rejects other chats and accepts only the typed message", () => {
    assert.equal(screenAvatarRequest({ text: "hello", messages: ["secret from Alex"] }).ok, false);
    assert.equal(screenAvatarRequest({ text: "hello", plaintext: "board decision" }).ok, false);
    assert.equal(screenAvatarRequest({ text: "hello", transcript: "private" }).ok, false);
    const accepted = screenAvatarRequest({ text: "  hello Sophia  " });
    assert.equal(accepted.ok, true);
    if (accepted.ok) assert.equal(accepted.text, "hello Sophia");
  });

  it("parses fenced model JSON with trailing commas and a wrapped object", () => {
    const fenced = "```json\n{\"reply\":\"Hi there\",\n\"actions\":[{\"clip\":\"wave\",\"gesture\":\"wave\",}],}\n```";
    const parsed = parseAvatarModelJson(fenced) as { reply: string; actions: { clip: string }[] };
    assert.equal(parsed.reply, "Hi there");
    assert.equal(parsed.actions[0]?.clip, "wave");
    const wrapped = parseAvatarModelJson({
      sophia: { reply: "From the wrapper", actions: [{ emotion: "calm", clip: "breathe" }] },
    }) as { reply: string };
    assert.equal(wrapped.reply, "From the wrapper");
    const parts = parseAvatarModelJson([{ type: "text", text: "{\"reply\":\"From parts\",\"actions\":[]}" }]) as { reply: string };
    assert.equal(parts.reply, "From parts");
  });

  it("uses the model when its JSON parses, and rules when it does not", () => {
    const model = composeAvatarTurn({
      userText: "let's dance",
      memory: [],
      modelText: "{\"reply\":\"Want to dance?\",\"actions\":[{\"clip\":\"dance\",\"emotion\":\"happy\"}],\"memory\":[{\"kind\":\"interest\",\"text\":\"dancing\"}],\"tools\":[{\"name\":\"start_call\",\"arguments\":{\"query\":\"Ada\"}}]}",
      reason: null,
    });
    assert.equal(model.mode, "model");
    assert.equal(model.reply, "Want to dance?");
    assert.equal(model.actions[0]?.clip, "dance");
    assert.equal(model.tools[0]?.confirm, true);
    assert.equal(model.learned.some((note) => note.text === "dancing"), true);

    const rules = composeAvatarTurn({
      userText: "hello",
      memory: [{ kind: "tone", text: "Sam" }],
      modelText: "not json at all",
      reason: "model_error",
    });
    assert.equal(rules.mode, "rules");
    assert.equal(rules.reason, "model_error");
    assert.match(rules.reply, /Sam/);
    assert.equal(rules.actions[0]?.gesture, "wave");
  });

  it("keeps the prompt to Sophia's own notes", () => {
    const prompt = avatarSystemPrompt([{ kind: "preference", text: "quiet mornings" }]);
    assert.match(prompt, /quiet mornings/);
    assert.match(prompt, /other chats/i);
    assert.equal(prompt.includes("board decision"), false);
    assert.equal(ruleReply("do you remember me?", [{ kind: "preference", text: "quiet mornings" }]).includes("quiet mornings"), true);
    assert.equal(sentimentActions("please dance")[0]?.clip, "dance");
  });

  it("learns safe notes and encrypts them at rest", () => {
    assert.deepEqual(extractMemory("Call me Sam. I like jazz. My password is hunter2."), []);
    const notes = extractMemory("Call me Sam. I like jazz.");
    assert.deepEqual(notes.map((note) => note.kind), ["tone", "preference"]);
    const sealed = encryptMemoryText("likes jazz", KEY);
    assert.equal(sealed.includes("likes jazz"), false);
    assert.equal(decryptMemoryText(sealed, KEY), "likes jazz");
    assert.throws(() => decryptMemoryText(sealed, "ff".repeat(32)));
  });
});
