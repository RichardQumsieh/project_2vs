import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  agentSystemPrompt,
  characterDisplayName,
  characterPersona,
  normalizeCharacter,
  stripSpeakerPrefix,
} from "../src/sophia-prompt.js";
import {
  formatAssistantContent,
  heuristicSummary,
  toChatMessage,
  type StoredItem,
} from "../src/sophia-history.js";

describe("character identity prompt & history", () => {
  it("normalizes unknown characters to sophia and preserves oscar", () => {
    assert.equal(normalizeCharacter(undefined), "sophia");
    assert.equal(normalizeCharacter(null), "sophia");
    assert.equal(normalizeCharacter("other"), "sophia");
    assert.equal(normalizeCharacter("sophia"), "sophia");
    assert.equal(normalizeCharacter("oscar"), "oscar");
    assert.equal(characterDisplayName("oscar"), "Oscar");
    assert.equal(characterDisplayName("sophia"), "Sophia");
  });

  it("gives Oscar his own identity prompt and explicit boundary from Sophia", () => {
    const prompt = agentSystemPrompt({
      memory: [],
      summary: null,
      appState: { character: "oscar", chatOnly: false },
      mediaEnabled: true,
    });
    assert.ok(prompt.includes("You are Oscar (he/him)"));
    assert.ok(prompt.includes("Messages labeled [Sophia]: were said by Sophia, NOT by you"));
    assert.ok(prompt.includes("never claim to be Sophia"));
    assert.ok(prompt.includes("Active companion this turn: Oscar (oscar)"));
    assert.ok(!prompt.includes("You are Sophia (she/her)"));
  });

  it("gives Sophia her own identity prompt and explicit boundary from Oscar", () => {
    const prompt = agentSystemPrompt({
      memory: [],
      summary: null,
      appState: { character: "sophia", chatOnly: true },
      mediaEnabled: true,
    });
    assert.ok(prompt.includes("You are Sophia (she/her)"));
    assert.ok(prompt.includes("Messages labeled [Oscar]: were said by Oscar, NOT by you"));
    assert.ok(prompt.includes("never claim to be Oscar"));
    assert.ok(prompt.includes("Active companion this turn: Sophia (sophia)"));
    assert.ok(prompt.includes("Chat-only (distraction-free, no 3D avatar)"));
    assert.ok(!prompt.includes("You are Oscar (he/him)"));
  });

  it("labels mixed-character assistant history turns so Oscar knows what Sophia said", () => {
    const items: StoredItem[] = [
      { seq: 1, body: { role: "user", content: "Hi Sophia!" } },
      { seq: 2, body: { role: "assistant", content: "Hey! I am Sophia, ready to help.", character: "sophia" } },
      { seq: 3, body: { role: "user", content: "Now I switched to Oscar. Who are you?" } },
      { seq: 4, body: { role: "assistant", content: "I am Oscar — good to talk with you.", character: "oscar" } },
      { seq: 5, body: { role: "assistant", content: "Legacy turn without explicit character" } },
    ];
    const msgs = items.map((item) => toChatMessage(item.body, { labelSpeaker: true }));
    assert.equal(msgs[1]!.content, "[Sophia]: Hey! I am Sophia, ready to help.");
    assert.equal(msgs[3]!.content, "[Oscar]: I am Oscar — good to talk with you.");
    assert.equal(msgs[4]!.content, "[Sophia]: Legacy turn without explicit character");

    assert.equal(formatAssistantContent("[Oscar]: Already tagged", "oscar", true), "[Oscar]: Already tagged");
  });

  it("attributes Sophia and Oscar accurately in heuristicSummary", () => {
    const summary = heuristicSummary(null, [
      { seq: 1, body: { role: "user", content: "Plan my trip" } },
      { seq: 2, body: { role: "assistant", content: "Sure, I can help with Amman to Rome.", character: "sophia" } },
      { seq: 3, body: { role: "assistant", content: "I checked the hotels too.", character: "oscar" } },
    ]);
    assert.ok(summary.includes("- Sophia said: Sure, I can help with Amman to Rome."));
    assert.ok(summary.includes("- Oscar said: I checked the hotels too."));
  });

  it("strips accidental speaker prefixes from model replies", () => {
    assert.equal(stripSpeakerPrefix("[Oscar]: I am Oscar, how can I help?"), "I am Oscar, how can I help?");
    assert.equal(stripSpeakerPrefix("  [Sophia] : Hey there!"), "Hey there!");
    assert.equal(stripSpeakerPrefix("Regular reply"), "Regular reply");
  });

  it("adapts persona surface text for chat-only mode vs 3D studio", () => {
    const chatPersona = characterPersona("oscar", true);
    const studioPersona = characterPersona("oscar", false);
    assert.ok(chatPersona.includes("full-screen Chat mode"));
    assert.ok(studioPersona.includes("live 3D avatar in the Avatar Studio"));
  });
});
