import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REPLY_MAX_CHARS,
  cleanReply,
  completeAvatarTurn,
  continueTruncatedReply,
  endOnSentence,
  joinReplyParts,
  salvagePartialReply,
} from "../src/sophia-avatar.js";
import { parseFinal, runAgentLoop, type ModelStep } from "../src/sophia-agent-loop.js";
import { agentSystemPrompt, replyStyleRule } from "../src/sophia-prompt.js";
import {
  AVATAR_REPLY_MAX_TOKENS,
  TEXT_REPLY_MAX_TOKENS,
  VOICE_REPLY_MAX_TOKENS,
  isSpokenReply,
  replyTokenBudget,
} from "../src/sophia-reply-limits.js";
import type { ChatMessage } from "../src/sophia-model.js";

const KEY = "xai-TESTKEY1234567890abcdefghijklmnop";
const quiet = { info: () => undefined, warn: () => undefined };

describe("reply limits", () => {
  it("raises the output budgets above the old 1400 / 900 caps", () => {
    assert.equal(TEXT_REPLY_MAX_TOKENS, 4000);
    assert.equal(VOICE_REPLY_MAX_TOKENS, 2200);
    assert.equal(AVATAR_REPLY_MAX_TOKENS, 4000);
    assert.equal(replyTokenBudget(undefined, false), 4000);
    assert.equal(replyTokenBudget(undefined, true), 2200);
    assert.equal(replyTokenBudget(6000, false), 6000);
    assert.equal(replyTokenBudget(900, true), 2200);
  });

  it("treats the reply as spoken unless the phone muted the voice", () => {
    assert.equal(isSpokenReply({ voiceMuted: true }), false);
    assert.equal(isSpokenReply({ voiceMuted: false }), true);
    assert.equal(isSpokenReply({}), true);
    assert.equal(isSpokenReply(undefined), true);
  });

  it("asks the older avatar route for the larger budget", async () => {
    const seen: number[] = [];
    const turn = await completeAvatarTurn({
      userText: "hi",
      memory: [],
      consent: true,
      log: quiet,
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        fetchImpl: (async (_url: string, init: RequestInit) => {
          seen.push((JSON.parse(String(init.body)) as { max_tokens: number }).max_tokens);
          return new Response(JSON.stringify({ choices: [{ message: { content: '{"reply":"Hello there."}' }, finish_reason: "stop" }] }), { status: 200 });
        }) as typeof fetch,
      },
    });
    assert.equal(turn.reply, "Hello there.");
    assert.deepEqual(seen, [4000]);
  });

  it("continues an avatar answer that hit the output limit", async () => {
    const bodies: string[] = [];
    const answers = [
      { content: '{"reply":"First point is done. Second point is that the trip', finish_reason: "length" },
      { content: '{"reply":"Second point is that the trip starts on Friday."}', finish_reason: "stop" },
    ];
    const turn = await completeAvatarTurn({
      userText: "two things",
      memory: [],
      consent: true,
      log: quiet,
      config: {
        apiKey: KEY,
        baseUrl: "https://api.x.ai/v1",
        fetchImpl: (async (_url: string, init: RequestInit) => {
          bodies.push(String(init.body));
          const next = answers.shift()!;
          return new Response(JSON.stringify({ choices: [{ message: { content: next.content }, finish_reason: next.finish_reason }] }), { status: 200 });
        }) as typeof fetch,
      },
    });
    assert.equal(turn.mode, "model");
    assert.equal(turn.reply, "First point is done. Second point is that the trip starts on Friday.");
    assert.equal(bodies.length, 2);
    assert.match(bodies[1]!, /cut off/);
  });
});

describe("reply style prompt", () => {
  it("no longer tells Sophia to keep replies to one to three sentences", () => {
    const text = agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: true, voice: false });
    const voice = agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: true, voice: true });
    for (const prompt of [text, voice]) {
      assert.doesNotMatch(prompt, /one to three sentences/);
      assert.doesNotMatch(prompt, /keep the spoken reply short/);
    }
  });

  it("asks text chat to answer every point, structured when multi-part", () => {
    const prompt = agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: false, voice: false });
    assert.match(prompt, /REPLY STYLE \(text chat\)/);
    assert.match(prompt, /Answer every point and every question/);
    assert.match(prompt, /structured/);
    assert.doesNotMatch(prompt, /spoken aloud/);
  });

  it("keeps spoken replies concise while still covering every point", () => {
    const prompt = agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: false, voice: true });
    assert.match(prompt, /REPLY STYLE \(spoken aloud\)/);
    assert.match(prompt, /stay concise/);
    assert.match(prompt, /cover every point/);
    // Default (no flag) is the spoken style, matching voice-on by default.
    assert.match(agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: false }), /spoken aloud/);
    assert.match(replyStyleRule(false), /text chat/);
  });
});

describe("cleanReply", () => {
  it("keeps long multi-part replies that the old 800-character cap cut", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Point ${i + 1}: this is a full sentence about the plan.`).join(" ");
    assert.ok(long.length > 800 && long.length < REPLY_MAX_CHARS);
    assert.equal(cleanReply(long), long);
  });

  it("cuts an oversized reply on a sentence boundary", () => {
    const sentence = "This sentence is here to fill the reply. ";
    const huge = sentence.repeat(Math.ceil((REPLY_MAX_CHARS + 500) / sentence.length));
    const cleaned = cleanReply(huge);
    assert.ok(cleaned.length <= REPLY_MAX_CHARS);
    assert.ok(cleaned.endsWith("."));
  });

  it("salvages the reply text from JSON cut off mid-string", () => {
    assert.equal(salvagePartialReply('{"reply":"Hello \\nthere, I was cut'), "Hello \nthere, I was cut");
    assert.equal(salvagePartialReply("plain text"), null);
    const parsed = parseFinal('{"reply":"Partial answer about the plan and');
    assert.equal(parsed.reply, "Partial answer about the plan and");
  });
});

describe("continuing a cut-off reply", () => {
  it("joins a continuation and drops the repeated words", () => {
    assert.equal(
      joinReplyParts("We can meet on Tuesday at the",
        "meet on Tuesday at the cafe near your office."),
      "We can meet on Tuesday at the cafe near your office.",
    );
    assert.equal(joinReplyParts("The plan is rea", "dy for tomorrow."), "The plan is ready for tomorrow.");
    assert.equal(joinReplyParts("Done.", "Next point."), "Done. Next point.");
  });

  it("ends a still-cut reply on its last full sentence", () => {
    assert.equal(endOnSentence("First sentence is complete. Second one is cut ha"), "First sentence is complete.");
    assert.equal(endOnSentence("Already complete."), "Already complete.");
  });

  it("stops after two continuations and salvages gracefully", async () => {
    let calls = 0;
    const out = await continueTruncatedReply('{"reply":"Start of the answer. More text that keeps going and going', async () => {
      calls += 1;
      return { text: `{"reply":"and going part ${calls} that keeps going and going`, finishReason: "length" };
    });
    assert.equal(calls, 2);
    const reply = (JSON.parse(out) as { reply: string }).reply;
    assert.ok(reply.startsWith("Start of the answer."));
    assert.ok(!reply.includes('{"reply"'));
  });

  it("continues a loop answer that finished with length", async () => {
    const steps: ModelStep[] = [
      { text: '{"reply":"One: the meeting is at ten. Two: the budget', toolCalls: [], finishReason: "length" },
      { text: '{"reply":"Two: the budget is approved."}', toolCalls: [], finishReason: "stop" },
    ];
    const seen: ChatMessage[][] = [];
    const result = await runAgentLoop([{ role: "system", content: "s" }, { role: "user", content: "two questions" }], {
      tools: [],
      executeServerTool: async () => ({ ok: true, summary: "ok" }),
      complete: async (messages) => {
        seen.push(messages);
        const next = steps.shift();
        if (!next) throw new Error("exhausted");
        return next;
      },
    });
    assert.equal(result.final?.reply, "One: the meeting is at ten. Two: the budget is approved.");
    assert.equal(seen.length, 2);
    assert.deepEqual(result.appended.at(-1), { role: "assistant", content: "One: the meeting is at ten. Two: the budget is approved." });
  });

  it("does not continue a complete answer", async () => {
    let calls = 0;
    const result = await runAgentLoop([{ role: "user", content: "hi" }], {
      tools: [],
      executeServerTool: async () => ({ ok: true, summary: "ok" }),
      complete: async () => {
        calls += 1;
        return { text: '{"reply":"Hello."}', toolCalls: [], finishReason: "stop" };
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.final?.reply, "Hello.");
  });

  it("keeps the partial reply when the continuation call fails", async () => {
    const steps: ModelStep[] = [
      { text: '{"reply":"Here is the first part of the answer. Then it was cu"', toolCalls: [], finishReason: "length" },
    ];
    const result = await runAgentLoop([{ role: "user", content: "explain" }], {
      tools: [],
      executeServerTool: async () => ({ ok: true, summary: "ok" }),
      complete: async () => {
        const next = steps.shift();
        if (!next) throw new Error("network down");
        return next;
      },
    });
    assert.equal(result.final?.reply, "Here is the first part of the answer.");
  });
});
