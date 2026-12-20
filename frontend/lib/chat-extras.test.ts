import { describe, expect, it } from "vitest";
import {
  actorKey,
  canEdit,
  cleanEmoji,
  encodeEdit,
  encodePoll,
  encodeReaction,
  encodeVote,
  extrasAssistantText,
  extrasPreviewText,
  foldThread,
  isOverlayPlaintext,
  nextReaction,
  nextVote,
  parsePoll,
  parseReaction,
  parseVote,
} from "./chat-extras";
import { assistantVisibleText, encodeReplyPayload, messagePreviewText, parseChatPayload } from "./chat-payload";
import { encodeActivityMarker } from "./chat-activity";

type Msg = { id: string; logicalMessageId?: string; senderUserId?: string; senderDeviceId: string; fromMe: boolean; plaintext: string; createdAt: string };
let clock = Date.parse("2026-12-15T10:00:00.000Z");
function msg(id: string, plaintext: string, who: "me" | "ann" | "bob", offsetMs = 1000): Msg {
  clock += offsetMs;
  return {
    id,
    logicalMessageId: id,
    senderUserId: who === "me" ? "user-me" : who,
    senderDeviceId: who + "-device",
    fromMe: who === "me",
    plaintext,
    createdAt: new Date(clock).toISOString(),
  };
}

describe("chat extras payloads", () => {
  it("round-trips reactions and rejects text posing as an emoji", () => {
    const encoded = encodeReaction({ target: "m1", emoji: "❤️" });
    expect(encoded.startsWith("PM1RXN:")).toBe(true);
    expect(parseReaction(encoded)).toEqual({ target: "m1", emoji: "❤️" });
    expect(parseReaction(encodeReaction({ target: "m1", emoji: "" }))).toEqual({ target: "m1", emoji: "" });
    expect(cleanEmoji("hello")).toBeNull();
    expect(cleanEmoji("<script>")).toBeNull();
    expect(cleanEmoji("👍🏽")).toBe("👍🏽");
    expect(parseReaction('PM1RXN:{"target":"m1","emoji":"lol"}')).toBeNull();
    expect(parseReaction("PM1RXN:not json")).toBeNull();
  });

  it("cleans polls: trims, de-duplicates and enforces 2 to 10 options", () => {
    const poll = parsePoll(encodePoll({ question: " Dinner? ", options: ["Pizza", " pizza ", "Sushi", ""], multi: true }));
    expect(poll).toEqual({ question: "Dinner?", options: ["Pizza", "Sushi"], multi: true });
    expect(() => encodePoll({ question: "Only one", options: ["A"] })).toThrow();
    expect(() => encodePoll({ question: "", options: ["A", "B"] })).toThrow();
    expect(() => encodePoll({ question: "Many", options: Array.from({ length: 11 }, (_, i) => "o" + i) })).toThrow();
    expect(parseVote(encodeVote({ poll: "p", choices: [2, 0, 2, -1, 1.5] }))).toEqual({ poll: "p", choices: [0, 2] });
  });

  it("previews and assistant text never leak raw JSON", () => {
    expect(messagePreviewText(encodeReaction({ target: "m1", emoji: "😂" }))).toBe("Reacted 😂");
    expect(messagePreviewText(encodePoll({ question: "Where?", options: ["Here", "There"] }))).toBe("📊 Where?");
    expect(messagePreviewText(encodeEdit({ target: "m1", body: "fixed typo" }))).toBe("fixed typo");
    expect(messagePreviewText(encodeVote({ poll: "p", choices: [0] }))).toBe("Voted in a poll");
    expect(messagePreviewText(encodeActivityMarker({ id: "a1", kind: "place_vote", title: "Where should we go?" }))).toBe("📍 Where should we go?");
    expect(assistantVisibleText(encodeReaction({ target: "m1", emoji: "😂" }))).toBe("");
    expect(assistantVisibleText(encodePoll({ question: "Where?", options: ["Here", "There"] }))).toBe("Poll: Where? (Here / There)");
    expect(extrasPreviewText("plain words")).toBeNull();
    expect(extrasAssistantText("plain words")).toBeNull();
    expect(parseChatPayload("PM1RXN:{}").type).toBe("text");
  });
});

describe("foldThread", () => {
  it("hides overlays and keeps one reaction per person, latest wins", () => {
    const thread = [
      msg("m1", "hello", "ann"),
      msg("r1", encodeReaction({ target: "m1", emoji: "👍" }), "me"),
      msg("r2", encodeReaction({ target: "m1", emoji: "❤️" }), "me"),
      msg("r3", encodeReaction({ target: "m1", emoji: "❤️" }), "bob"),
      msg("r4", encodeReaction({ target: "m1", emoji: "😂" }), "ann"),
      msg("r5", encodeReaction({ target: "m1", emoji: "" }), "ann"),
      msg("r6", encodeReaction({ target: "missing", emoji: "👍" }), "ann"),
    ];
    const folded = foldThread(thread);
    expect(folded.visible.map((m) => m.id)).toEqual(["m1"]);
    expect(folded.reactions.m1).toEqual([{ emoji: "❤️", count: 2, mine: true, actors: ["me", "u:bob"] }]);
    expect(folded.myReaction.m1).toBe("❤️");
    expect(folded.reactions.missing).toBeUndefined();
  });

  it("applies edits only from the author, inside the window, keeping reply quotes", () => {
    const reply = encodeReplyPayload({ refs: [{ id: "m0", preview: "q", fromMe: false }], body: "teh answer" });
    const thread = [
      msg("m1", "helo", "me"),
      msg("m2", reply, "me"),
      msg("m3", "ann's words", "ann"),
      msg("e1", encodeEdit({ target: "m1", body: "hello" }), "me"),
      msg("e2", encodeEdit({ target: "m2", body: "the answer" }), "me"),
      msg("e3", encodeEdit({ target: "m3", body: "hijacked" }), "bob"),
    ];
    const folded = foldThread(thread);
    expect(folded.visible.map((m) => m.plaintext)[0]).toBe("hello");
    const editedReply = parseChatPayload(folded.visible[1]!.plaintext);
    expect(editedReply.type === "reply" && editedReply.body).toBe("the answer");
    expect(editedReply.type === "reply" && editedReply.refs[0]?.id).toBe("m0");
    expect(folded.visible[2]!.plaintext).toBe("ann's words");
    expect(Object.keys(folded.edited).sort()).toEqual(["m1", "m2"]);
  });

  it("ignores edits sent after the 15 minute window and edits of media", () => {
    const thread = [
      msg("m1", "old", "me"),
      msg("m2", 'PM1IMG:{"id":"x"}', "me"),
      msg("e1", encodeEdit({ target: "m1", body: "late" }), "me", 20 * 60 * 1000),
      msg("e2", encodeEdit({ target: "m2", body: "caption?" }), "me"),
    ];
    const folded = foldThread(thread);
    expect(folded.visible[0]!.plaintext).toBe("old");
    expect(folded.visible[1]!.plaintext).toBe('PM1IMG:{"id":"x"}');
    expect(folded.edited).toEqual({});
  });

  it("tallies polls with one live vote per person", () => {
    const thread = [
      msg("p1", encodePoll({ question: "Day?", options: ["Fri", "Sat", "Sun"] }), "ann"),
      msg("v1", encodeVote({ poll: "p1", choices: [0] }), "me"),
      msg("v2", encodeVote({ poll: "p1", choices: [1] }), "me"),
      msg("v3", encodeVote({ poll: "p1", choices: [1, 2] }), "bob"),
      msg("v4", encodeVote({ poll: "p1", choices: [2] }), "ann"),
      msg("v5", encodeVote({ poll: "p1", choices: [] }), "ann"),
    ];
    const folded = foldThread(thread);
    expect(folded.visible.map((m) => m.id)).toEqual(["p1"]);
    expect(folded.polls.p1).toMatchObject({ counts: [0, 2, 0], mine: [1], voters: 2 });
  });

  it("works on group messages that only have an id", () => {
    const base = msg("g1", "hi", "ann");
    const group = { ...base, logicalMessageId: undefined };
    const reaction = { ...msg("g2", encodeReaction({ target: "g1", emoji: "🙏" }), "bob"), logicalMessageId: undefined };
    expect(foldThread([group, reaction]).reactions.g1?.[0]?.emoji).toBe("🙏");
    expect(actorKey(reaction)).toBe("u:bob");
  });
});

describe("helpers", () => {
  it("toggles reactions and votes", () => {
    expect(nextReaction("❤️", "❤️")).toBe("");
    expect(nextReaction("👍", "❤️")).toBe("❤️");
    expect(nextVote({ multi: false, options: ["a", "b"] }, [0], 1)).toEqual([1]);
    expect(nextVote({ multi: false, options: ["a", "b"] }, [1], 1)).toEqual([]);
    expect(nextVote({ multi: true, options: ["a", "b", "c"] }, [2], 0)).toEqual([0, 2]);
    expect(nextVote({ multi: true, options: ["a", "b", "c"] }, [0, 2], 2)).toEqual([0]);
  });

  it("only lets me edit my own recent text", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const recent = new Date(now.getTime() - 60_000).toISOString();
    const old = new Date(now.getTime() - 16 * 60_000).toISOString();
    expect(canEdit({ fromMe: true, plaintext: "hi", createdAt: recent }, now)).toBe(true);
    expect(canEdit({ fromMe: true, plaintext: "hi", createdAt: old }, now)).toBe(false);
    expect(canEdit({ fromMe: false, plaintext: "hi", createdAt: recent }, now)).toBe(false);
    expect(canEdit({ fromMe: true, plaintext: 'PM1AUD:{"a":1}', createdAt: recent }, now)).toBe(false);
    expect(canEdit({ fromMe: true, plaintext: "hi", createdAt: recent }, now, true)).toBe(false);
    expect(isOverlayPlaintext(encodeVote({ poll: "p", choices: [0] }))).toBe(true);
  });
});
