import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { composeAvatarTurn, parseAvatarModelJson, ruleReply, screenAvatarRequest, sentimentActions, avatarSystemPrompt } from "../src/sophia-avatar.js";
import { normalizeCameraCues, normalizeGestureTrack, normalizePerformance } from "../src/sophia-performance.js";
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

  it("passes a validated gesture track and camera cues through to the app", () => {
    const turn = composeAvatarTurn({
      userText: "give me three tips",
      memory: [],
      modelText: JSON.stringify({
        reply: "First, sleep well. Second, drink water. Third, move every day!",
        actions: [{ emotion: "happy" }],
        performance: {
          gestures: [
            { atWord: 0, gesture: "count", count: 1, intensity: 0.7 },
            { atWord: 3, gesture: "count-on-fingers", count: 9 },
            { atWord: 99, gesture: "celebrate" },
            { atMs: 400, gesture: "moonwalk" },
            { gesture: "wave" },
          ],
          camera: [{ atWord: 9, move: "whip", intensity: 2 }, { move: "barrel-roll" }],
        },
      }),
      reason: null,
    });
    assert.deepEqual(turn.performance.gestures.map((cue) => cue.gesture), ["count", "count", "celebrate"]);
    assert.equal(turn.performance.gestures[1]?.count, 5, "count is clamped to five fingers");
    assert.equal(turn.performance.gestures[2]?.atWord, 9, "atWord is clamped to the last word");
    assert.deepEqual(turn.performance.camera, [{ atWord: 9, move: "whip-pan", intensity: 1 }]);
  });

  it("returns an empty performance for rules replies and model replies without one", () => {
    const rules = composeAvatarTurn({ userText: "hi", memory: [], modelText: null, reason: "unconfigured" });
    assert.deepEqual(rules.performance, { gestures: [], camera: [] });
    const bare = composeAvatarTurn({ userText: "hi", memory: [], modelText: "{\"reply\":\"Hello!\"}", reason: null });
    assert.deepEqual(bare.performance, { gestures: [], camera: [] });
    assert.deepEqual(normalizeGestureTrack("nope", "x"), []);
    assert.deepEqual(normalizeCameraCues([{ move: "zoomIn", atMs: 90_000, direction: -3 }], "a b"), [{ atMs: 60_000, move: "push-in", intensity: 0.6, direction: -1 }]);
    const loose = normalizePerformance({ gestures: [{ atWord: 1, gesture: "openPalms" }] }, "well you see");
    assert.equal(loose.gestures[0]?.gesture, "open-palms");
    assert.match(avatarSystemPrompt([]), /whip-pan/);
  });
});
