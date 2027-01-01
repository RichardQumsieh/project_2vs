
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { missingCallSignalAction, parseCallState } from "../src/call-state.js";

const conversationId = "cc1bebdc-bf72-47fd-a15b-4c357d01b220";
const caller = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const cara = "33333333-3333-4333-8333-333333333333";

test("call state validation", async (t) => {
  await t.test("accepts valid direct calls", () => {
    assert.ok(parseCallState({
      conversationId,
      callerId: caller,
      calleeId: bob,
      status: "ringing",
    }));
  });

  await t.test("accepts valid group calls", () => {
    assert.ok(parseCallState({
      kind: "group",
      conversationId,
      callerId: caller,
      mode: "video",
      participantIds: [caller, bob, cara],
      joinedIds: [caller, bob],
      status: "active",
    }));
  });

  await t.test("rejects unknown call types", () => {
    assert.equal(parseCallState({
      kind: "unknown",
      conversationId,
      callerId: caller,
      calleeId: bob,
      status: "ringing",
    }), null);
  });

  await t.test("rejects malformed UUIDs", () => {
    assert.equal(parseCallState({
      conversationId: "invalid",
      callerId: caller,
      calleeId: bob,
      status: "ringing",
    }), null);
  });

  await t.test("rejects unexpected direct-call properties", () => {
    assert.equal(parseCallState({
      conversationId,
      callerId: caller,
      calleeId: bob,
      status: "ringing",
      unexpected: true,
    }), null);
  });

  await t.test("rejects duplicate group participants", () => {
    assert.equal(parseCallState({
      kind: "group",
      conversationId,
      callerId: caller,
      mode: "video",
      participantIds: [caller, bob, bob],
      joinedIds: [caller],
      status: "ringing",
    }), null);
  });
});

test("missing call signal policy only errors on active answer/join attempts", async (t) => {
  await t.test("errors when answering or joining an ended call", () => {
    assert.equal(missingCallSignalAction("call:answer"), "error");
    assert.equal(missingCallSignalAction("call:group-join"), "error");
  });

  await t.test("ignores teardown, heartbeat, ICE, media, and negotiation signals for missing calls", () => {
    for (const type of [
      "call:end",
      "call:reject",
      "call:group-leave",
      "call:group-heartbeat",
      "call:ice",
      "call:group-ice",
      "call:group-media",
      "call:group-restart",
      "call:group-offer",
      "call:group-answer",
    ]) {
      assert.equal(missingCallSignalAction(type), "ignore", `expected ${type} to be ignored`);
    }
  });

  await t.test("call-signaling consults missingCallSignalAction before throwing expired error", () => {
    const src = readFileSync(new URL("../src/call-signaling.ts", import.meta.url), "utf8");
    assert.ok(src.includes('missingCallSignalAction(signal.type) === "ignore"'));
  });
});
